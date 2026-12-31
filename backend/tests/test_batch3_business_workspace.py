import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

os.environ["MESSAGE_ENCRYPTION_KEYS"] = '{"v1":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}'
os.environ["MESSAGE_ACTIVE_KEY_VERSION"] = "v1"

from app import create_app
from extensions import db
from models import (
    Conversation,
    ConversationMember,
    Message,
    User,
    Workspace,
    WorkspaceMember,
)
from flask_jwt_extended import create_access_token


class TestBatch3BusinessWorkspace(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-batch3-secret-key-at-least-32-chars!!",
            "SECRET_KEY": "test-batch3-flask-secret",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        # Users
        self.owner = User(full_name="Owner User", email="owner@b3.test", password_hash="x", is_active=True)
        self.manager = User(full_name="Manager User", email="manager@b3.test", password_hash="x", is_active=True)
        self.agent = User(full_name="Agent User", email="agent@b3.test", password_hash="x", is_active=True)
        self.member = User(full_name="Member User", email="member@b3.test", password_hash="x", is_active=True)
        self.outsider = User(full_name="Outsider User", email="outsider@b3.test", password_hash="x", is_active=True)
        db.session.add_all([self.owner, self.manager, self.agent, self.member, self.outsider])
        db.session.flush()

        # Workspace
        self.ws = Workspace(name="Acme Corp", slug="acme-corp", owner_id=self.owner.id, is_active=True)
        db.session.add(self.ws)
        db.session.flush()

        for u, role in [
            (self.owner, "owner"),
            (self.manager, "manager"),
            (self.agent, "agent"),
            (self.member, "member"),
        ]:
            db.session.add(WorkspaceMember(workspace_id=self.ws.id, user_id=u.id, role=role, status="active"))

        # Business channel
        self.channel = Conversation(
            name="support-desk",
            conversation_type="group",
            created_by=self.owner.id,
            workspace_id=self.ws.id,
        )
        db.session.add(self.channel)
        db.session.flush()
        for u in (self.owner, self.manager, self.agent, self.member):
            db.session.add(ConversationMember(conversation_id=self.channel.id, user_id=u.id))
        db.session.commit()

        self.tokens = {
            "owner": create_access_token(identity=str(self.owner.id)),
            "manager": create_access_token(identity=str(self.manager.id)),
            "agent": create_access_token(identity=str(self.agent.id)),
            "member": create_access_token(identity=str(self.member.id)),
            "outsider": create_access_token(identity=str(self.outsider.id)),
        }

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def _headers(self, role):
        return {"Authorization": f"Bearer {self.tokens[role]}"}

    def test_smart_inbox_assignment_and_rbac(self):
        # Outsider blocked
        r = self.client.get(f"/api/workspaces/{self.ws.id}/inbox", headers=self._headers("outsider"))
        self.assertEqual(r.status_code, 403)

        # Member can read inbox but cannot assign/manage state
        r = self.client.get(f"/api/workspaces/{self.ws.id}/inbox", headers=self._headers("member"))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.get_json()["conversations"]), 1)

        r = self.client.patch(
            f"/api/workspaces/{self.ws.id}/conversations/{self.channel.id}/state",
            headers=self._headers("member"),
            json={"assigned_to_user_id": self.agent.id},
        )
        self.assertEqual(r.status_code, 403)

        # Agent can assign conversation to another workspace member & update priority/status
        r = self.client.patch(
            f"/api/workspaces/{self.ws.id}/conversations/{self.channel.id}/state",
            headers=self._headers("agent"),
            json={"assigned_to_user_id": self.agent.id, "priority": "urgent", "status": "pending"},
        )
        self.assertEqual(r.status_code, 200)
        state = r.get_json()["state"]
        self.assertEqual(state["assigned_to_user_id"], self.agent.id)
        self.assertEqual(state["priority"], "urgent")
        self.assertEqual(state["status"], "pending")

        # Cannot assign to outsider
        r = self.client.patch(
            f"/api/workspaces/{self.ws.id}/conversations/{self.channel.id}/state",
            headers=self._headers("owner"),
            json={"assigned_to_user_id": self.outsider.id},
        )
        self.assertEqual(r.status_code, 403)

        # Filtering works
        r = self.client.get(
            f"/api/workspaces/{self.ws.id}/inbox?assigned=assigned&priority=urgent&status=pending",
            headers=self._headers("owner"),
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["total"], 1)

        r = self.client.get(
            f"/api/workspaces/{self.ws.id}/inbox?assigned=unassigned",
            headers=self._headers("owner"),
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["total"], 0)

    def test_internal_notes_are_isolated_from_messages_and_enforce_ownership(self):
        # Create note as agent
        r = self.client.post(
            f"/api/workspaces/{self.ws.id}/conversations/{self.channel.id}/notes",
            headers=self._headers("agent"),
            json={"content": "Private escalation note"},
        )
        self.assertEqual(r.status_code, 201)
        note_id = r.get_json()["note"]["id"]

        # Must NEVER appear in normal messages table
        self.assertEqual(Message.query.count(), 0)

        # Outsider cannot read or write notes
        r = self.client.get(
            f"/api/workspaces/{self.ws.id}/conversations/{self.channel.id}/notes",
            headers=self._headers("outsider"),
        )
        self.assertEqual(r.status_code, 403)

        # Member cannot edit/delete agent's note
        r = self.client.patch(
            f"/api/workspaces/{self.ws.id}/notes/{note_id}",
            headers=self._headers("member"),
            json={"content": "Tampered"},
        )
        self.assertEqual(r.status_code, 403)

        # Manager CAN edit note
        r = self.client.patch(
            f"/api/workspaces/{self.ws.id}/notes/{note_id}",
            headers=self._headers("manager"),
            json={"content": "Updated by manager"},
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["note"]["content"], "Updated by manager")

        # Author can delete note
        r = self.client.delete(
            f"/api/workspaces/{self.ws.id}/notes/{note_id}",
            headers=self._headers("agent"),
        )
        self.assertEqual(r.status_code, 200)

    def test_workspace_tasks_search_filter_and_activity(self):
        r = self.client.post(
            "/api/tasks/",
            headers=self._headers("owner"),
            json={
                "title": "Follow up VIP refund",
                "description": "Coordinate with billing",
                "priority": "high",
                "workspace_id": self.ws.id,
                "conversation_id": self.channel.id,
                "assigned_to_user_id": self.agent.id,
            },
        )
        self.assertEqual(r.status_code, 201)
        task_id = r.get_json()["task"]["id"]

        # Search + assignee filter
        r = self.client.get(
            f"/api/tasks/?workspace_id={self.ws.id}&q=refund&assigned_to_user_id={self.agent.id}",
            headers=self._headers("agent"),
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["total"], 1)

        # Update status
        r = self.client.patch(
            f"/api/tasks/{task_id}",
            headers=self._headers("agent"),
            json={"status": "in_progress"},
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["task"]["status"], "in_progress")

        # Activity recorded
        act = self.client.get(f"/api/workspaces/{self.ws.id}/activity", headers=self._headers("owner"))
        actions = [a["action"] for a in act.get_json()["activities"]]
        self.assertIn("task.created", actions)
        self.assertIn("task.updated", actions)

    def test_approval_workflow_and_history(self):
        r = self.client.post(
            f"/api/workspaces/{self.ws.id}/approvals",
            headers=self._headers("agent"),
            json={
                "title": "Approve credit memo",
                "description": "Customer waited 3 days",
                "approver_id": self.manager.id,
                "conversation_id": self.channel.id,
            },
        )
        self.assertEqual(r.status_code, 201)
        approval_id = r.get_json()["approval"]["id"]

        # Standard member cannot decide someone else's approval
        r = self.client.post(
            f"/api/workspaces/{self.ws.id}/approvals/{approval_id}/decision",
            headers=self._headers("member"),
            json={"decision": "approved"},
        )
        self.assertEqual(r.status_code, 403)

        # Assigned manager approves with comment
        r = self.client.post(
            f"/api/workspaces/{self.ws.id}/approvals/{approval_id}/decision",
            headers=self._headers("manager"),
            json={"decision": "approved", "comment": "Looks good"},
        )
        self.assertEqual(r.status_code, 200)
        data = r.get_json()["approval"]
        self.assertEqual(data["status"], "approved")
        self.assertEqual(data["decision_comment"], "Looks good")
        self.assertEqual(len(data["history"]), 2)
        self.assertEqual(data["history"][1]["action"], "approved")

        # Cannot decide again once finalized
        r = self.client.post(
            f"/api/workspaces/{self.ws.id}/approvals/{approval_id}/decision",
            headers=self._headers("owner"),
            json={"decision": "rejected"},
        )
        self.assertEqual(r.status_code, 409)

        # Activity history contains approval actions
        act = self.client.get(f"/api/workspaces/{self.ws.id}/activity", headers=self._headers("owner"))
        actions = [a["action"] for a in act.get_json()["activities"]]
        self.assertIn("approval.created", actions)
        self.assertIn("approval.approved", actions)


if __name__ == "__main__":
    unittest.main()
