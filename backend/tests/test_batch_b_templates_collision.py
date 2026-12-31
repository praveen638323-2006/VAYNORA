import os
import sys
import time
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["MESSAGE_ENCRYPTION_KEYS"] = '{"v1":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}'
os.environ["MESSAGE_ACTIVE_KEY_VERSION"] = "v1"
os.environ["REDIS_URL"] = "disabled"

from flask_jwt_extended import create_access_token

from app import create_app
from extensions import db
from models import User, Workspace, WorkspaceMember
from services.collision_service import (
    cleanup_agent_viewing_for_user,
    clear_all_viewers,
    get_active_viewers,
    remove_agent_viewing,
    set_agent_viewing,
)


class TestBatchBTemplatesAndCollision(unittest.TestCase):
    def setUp(self):
        clear_all_viewers()
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-batch-b-secret-key-at-least-32-chars!!",
            "SECRET_KEY": "test-batch-b-flask-secret",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.owner = User(full_name="Owner B", email="owner@bb.test", password_hash="x", is_active=True)
        self.agent = User(full_name="Agent B", email="agent@bb.test", password_hash="x", is_active=True)
        self.outsider = User(full_name="Out B", email="out@bb.test", password_hash="x", is_active=True)
        db.session.add_all([self.owner, self.agent, self.outsider])
        db.session.flush()

        self.ws = Workspace(name="Beta Support", slug="beta-support", owner_id=self.owner.id, is_active=True)
        db.session.add(self.ws)
        db.session.flush()
        db.session.add_all([
            WorkspaceMember(workspace_id=self.ws.id, user_id=self.owner.id, role="owner", status="active"),
            WorkspaceMember(workspace_id=self.ws.id, user_id=self.agent.id, role="agent", status="active"),
        ])
        db.session.commit()

        self.h = {
            "owner": {"Authorization": f"Bearer {create_access_token(identity=str(self.owner.id))}"},
            "agent": {"Authorization": f"Bearer {create_access_token(identity=str(self.agent.id))}"},
            "outsider": {"Authorization": f"Bearer {create_access_token(identity=str(self.outsider.id))}"},
        }

    def tearDown(self):
        clear_all_viewers()
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def test_templates_crud_search_category_and_rbac(self):
        # Outsider blocked
        self.assertEqual(self.client.get(f"/api/workspaces/{self.ws.id}/templates", headers=self.h["outsider"]).status_code, 403)

        # Agent cannot create/delete templates
        self.assertEqual(
            self.client.post(f"/api/workspaces/{self.ws.id}/templates", headers=self.h["agent"], json={"title": "Hi", "body": "Hello"}).status_code,
            403,
        )

        # Owner creates template
        r = self.client.post(
            f"/api/workspaces/{self.ws.id}/templates",
            headers=self.h["owner"],
            json={"title": "Refund Approved", "category": "Billing", "shortcut": "/refund", "body": "Your refund is approved."},
        )
        self.assertEqual(r.status_code, 201)
        tid = r.get_json()["template"]["id"]

        # Agent can list & search by shortcut/category
        res = self.client.get(f"/api/workspaces/{self.ws.id}/templates?q=/refund&category=Billing", headers=self.h["agent"]).get_json()
        self.assertEqual(len(res["templates"]), 1)
        self.assertIn("Billing", res["categories"])

        # Owner updates & deletes
        self.assertEqual(
            self.client.patch(f"/api/workspaces/{self.ws.id}/templates/{tid}", headers=self.h["owner"], json={"title": "Refund Processed"}).status_code,
            200,
        )
        self.assertEqual(self.client.delete(f"/api/workspaces/{self.ws.id}/templates/{tid}", headers=self.h["owner"]).status_code, 200)

    def test_collision_presence_ttl_and_disconnect_cleanup(self):
        # Register viewing + drafting
        viewers = set_agent_viewing(1, 10, 101, "Alice", "sid-a", mode="viewing", ttl_seconds=1.0)
        self.assertEqual(len(viewers), 1)
        viewers = set_agent_viewing(1, 10, 102, "Bob", "sid-b", mode="drafting", ttl_seconds=5.0)
        self.assertEqual(len(viewers), 2)

        # Disconnect cleanup removes only Bob's session
        affected = cleanup_agent_viewing_for_user(102, sid="sid-b")
        self.assertEqual(len(affected), 1)
        self.assertEqual(affected[0][0], 1)
        self.assertEqual(affected[0][1], 10)
        self.assertEqual(len(affected[0][2]), 1)

        # Explicit stop_viewing removes Alice
        rem = remove_agent_viewing(1, 10, 101)
        self.assertEqual(rem, [])

        # Stale TTL auto-pruning
        set_agent_viewing(1, 11, 101, "Alice", "sid-a", mode="viewing", ttl_seconds=0.05)
        time.sleep(0.08)
        self.assertEqual(get_active_viewers(1, 11), [])


if __name__ == "__main__":
    unittest.main()
