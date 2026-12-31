import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["MESSAGE_ENCRYPTION_KEYS"] = '{"v1":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}'
os.environ["MESSAGE_ACTIVE_KEY_VERSION"] = "v1"
os.environ["REDIS_URL"] = "disabled"

from flask_jwt_extended import create_access_token

from app import create_app
from extensions import db
from models import Conversation, ConversationMember, User, Workspace, WorkspaceMember


class TestBatchACrmTagsAvailability(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-batch-a-secret-key-at-least-32-chars!!",
            "SECRET_KEY": "test-batch-a-flask-secret",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.owner = User(full_name="Owner A", email="owner@ba.test", password_hash="x", is_active=True)
        self.agent = User(full_name="Agent A", email="agent@ba.test", password_hash="x", is_active=True)
        self.member = User(full_name="Member A", email="member@ba.test", password_hash="x", is_active=True)
        self.outsider = User(full_name="Outsider A", email="out@ba.test", password_hash="x", is_active=True)
        db.session.add_all([self.owner, self.agent, self.member, self.outsider])
        db.session.flush()

        self.ws1 = Workspace(name="WS One", slug="ws-one", owner_id=self.owner.id, is_active=True)
        self.ws2 = Workspace(name="WS Two", slug="ws-two", owner_id=self.outsider.id, is_active=True)
        db.session.add_all([self.ws1, self.ws2])
        db.session.flush()

        for u, role in [(self.owner, "owner"), (self.agent, "agent"), (self.member, "member")]:
            db.session.add(WorkspaceMember(workspace_id=self.ws1.id, user_id=u.id, role=role, status="active"))
        db.session.add(WorkspaceMember(workspace_id=self.ws2.id, user_id=self.outsider.id, role="owner", status="active"))

        self.conv = Conversation(name="billing-desk", conversation_type="group", created_by=self.owner.id, workspace_id=self.ws1.id)
        db.session.add(self.conv)
        db.session.flush()
        for u in (self.owner, self.agent, self.member):
            db.session.add(ConversationMember(conversation_id=self.conv.id, user_id=u.id))
        db.session.commit()

        self.h = {
            "owner": {"Authorization": f"Bearer {create_access_token(identity=str(self.owner.id))}"},
            "agent": {"Authorization": f"Bearer {create_access_token(identity=str(self.agent.id))}"},
            "member": {"Authorization": f"Bearer {create_access_token(identity=str(self.member.id))}"},
            "outsider": {"Authorization": f"Bearer {create_access_token(identity=str(self.outsider.id))}"},
        }

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def test_customer_crm_crud_linking_history_and_isolation(self):
        # Outsider blocked
        r = self.client.get(f"/api/workspaces/{self.ws1.id}/customers", headers=self.h["outsider"])
        self.assertEqual(r.status_code, 403)

        # Standard member cannot create customer
        r = self.client.post(f"/api/workspaces/{self.ws1.id}/customers", headers=self.h["member"], json={"full_name": "Blocked"})
        self.assertEqual(r.status_code, 403)

        # Agent creates customer profile
        r = self.client.post(
            f"/api/workspaces/{self.ws1.id}/customers",
            headers=self.h["agent"],
            json={"full_name": "Priya Nair", "email": "priya@acme.test", "company": "Acme", "notes": "VIP renewal", "status": "vip", "priority": "high"},
        )
        self.assertEqual(r.status_code, 201)
        cid = r.get_json()["customer"]["id"]

        # Link customer to conversation
        r = self.client.patch(
            f"/api/workspaces/{self.ws1.id}/conversations/{self.conv.id}/customer",
            headers=self.h["agent"],
            json={"customer_id": cid},
        )
        self.assertEqual(r.status_code, 200)

        # Cross-workspace customer link rejected
        r_ws2 = self.client.post(
            f"/api/workspaces/{self.ws2.id}/customers",
            headers=self.h["outsider"],
            json={"full_name": "Other WS Client"},
        )
        ws2_cid = r_ws2.get_json()["customer"]["id"]
        r_cross = self.client.patch(
            f"/api/workspaces/{self.ws1.id}/conversations/{self.conv.id}/customer",
            headers=self.h["owner"],
            json={"customer_id": ws2_cid},
        )
        self.assertEqual(r_cross.status_code, 404)

        # Customer detail includes linked conversation history
        detail = self.client.get(f"/api/workspaces/{self.ws1.id}/customers/{cid}", headers=self.h["member"]).get_json()
        self.assertEqual(len(detail["conversations"]), 1)
        self.assertEqual(detail["conversations"][0]["conversation_id"], self.conv.id)

        # Delete customer safely unlinks conversation (owner/admin/manager only)
        self.assertEqual(self.client.delete(f"/api/workspaces/{self.ws1.id}/customers/{cid}", headers=self.h["agent"]).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/workspaces/{self.ws1.id}/customers/{cid}", headers=self.h["owner"]).status_code, 200)

    def test_tags_conversation_tagging_and_inbox_filter(self):
        # Agent cannot create/delete global tags
        self.assertEqual(self.client.post(f"/api/workspaces/{self.ws1.id}/tags", headers=self.h["agent"], json={"name": "Billing"}).status_code, 403)

        # Owner creates tag; duplicate rejected
        r = self.client.post(f"/api/workspaces/{self.ws1.id}/tags", headers=self.h["owner"], json={"name": "Billing", "color": "#22d3ee"})
        self.assertEqual(r.status_code, 201)
        tid = r.get_json()["tag"]["id"]
        self.assertEqual(self.client.post(f"/api/workspaces/{self.ws1.id}/tags", headers=self.h["owner"], json={"name": "billing"}).status_code, 409)

        # Agent assigns tag to conversation
        r = self.client.put(
            f"/api/workspaces/{self.ws1.id}/conversations/{self.conv.id}/tags",
            headers=self.h["agent"],
            json={"tag_ids": [tid]},
        )
        self.assertEqual(r.status_code, 200)

        # Smart Inbox filters by tag_id
        inbox = self.client.get(f"/api/workspaces/{self.ws1.id}/inbox?tag_id={tid}", headers=self.h["agent"]).get_json()
        self.assertEqual(inbox["total"], 1)
        self.assertEqual(inbox["conversations"][0]["tags"][0]["name"], "Billing")

    def test_agent_availability_statuses(self):
        r = self.client.patch(f"/api/workspaces/{self.ws1.id}/availability", headers=self.h["agent"], json={"availability_status": "invalid"})
        self.assertEqual(r.status_code, 400)

        r = self.client.patch(f"/api/workspaces/{self.ws1.id}/availability", headers=self.h["agent"], json={"availability_status": "busy"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["availability_status"], "busy")

        lst = self.client.get(f"/api/workspaces/{self.ws1.id}/availability", headers=self.h["owner"]).get_json()["agents"]
        agent_row = next(a for a in lst if a["user_id"] == self.agent.id)
        self.assertEqual(agent_row["availability_status"], "busy")


if __name__ == "__main__":
    unittest.main()
