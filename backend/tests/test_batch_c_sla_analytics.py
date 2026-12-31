from datetime import datetime, timezone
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
from services.sla_service import compute_business_minutes, evaluate_conversation_sla


class TestBatchCSlaAndAnalytics(unittest.TestCase):
    def setUp(self):
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "JWT_SECRET_KEY": "test-batch-c-secret-key-at-least-32-chars!!",
            "SECRET_KEY": "test-batch-c-flask-secret",
            "REDIS_URL": "",
        })
        self.client = self.app.test_client()
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()

        self.owner = User(full_name="Owner C", email="owner@bc.test", password_hash="x", is_active=True)
        self.agent = User(full_name="Agent C", email="agent@bc.test", password_hash="x", is_active=True)
        self.outsider = User(full_name="Out C", email="out@bc.test", password_hash="x", is_active=True)
        db.session.add_all([self.owner, self.agent, self.outsider])
        db.session.flush()

        self.ws = Workspace(name="Gamma Support", slug="gamma-support", owner_id=self.owner.id, is_active=True)
        db.session.add(self.ws)
        db.session.flush()
        db.session.add_all([
            WorkspaceMember(workspace_id=self.ws.id, user_id=self.owner.id, role="owner", status="active"),
            WorkspaceMember(workspace_id=self.ws.id, user_id=self.agent.id, role="agent", status="active"),
        ])
        self.conv = Conversation(name="ticket-1", conversation_type="group", created_by=self.owner.id, workspace_id=self.ws.id)
        db.session.add(self.conv)
        db.session.flush()
        for u in (self.owner, self.agent):
            db.session.add(ConversationMember(conversation_id=self.conv.id, user_id=u.id))
        db.session.commit()

        self.h = {
            "owner": {"Authorization": f"Bearer {create_access_token(identity=str(self.owner.id))}"},
            "agent": {"Authorization": f"Bearer {create_access_token(identity=str(self.agent.id))}"},
            "outsider": {"Authorization": f"Bearer {create_access_token(identity=str(self.outsider.id))}"},
        }

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def test_business_hours_weekends_and_holidays(self):
        # Fri 2026-12-24 (Thu) 17:00 UTC -> Mon 2026-12-28 10:00 UTC
        # With 2026-12-25 (Fri) as holiday and Sat/Sun excluded:
        # Thu 17:00-18:00 (60m) + Mon 09:00-10:00 (60m) = 120m
        start = datetime(2026, 12, 24, 17, 0, tzinfo=timezone.utc)
        end = datetime(2026, 12, 28, 10, 0, tzinfo=timezone.utc)
        mins = compute_business_minutes(
            start, end,
            business_hours_enabled=True,
            business_start_hour=9,
            business_end_hour=18,
            business_days="0,1,2,3,4",
            holidays_csv="2026-12-25",
            tz_name="UTC",
        )
        self.assertEqual(mins, 120.0)

        # Disabled business hours returns full elapsed minutes
        raw_mins = compute_business_minutes(start, end, business_hours_enabled=False)
        self.assertEqual(raw_mins, (end - start).total_seconds() / 60.0)

    def test_sla_warning_overdue_and_met(self):
        created = datetime(2026, 12, 21, 9, 0, tzinfo=timezone.utc)  # Mon
        policy = {"first_response_minutes": 60, "resolution_minutes": 180, "business_hours_enabled": True, "business_start_hour": 9, "business_end_hour": 18, "timezone": "UTC"}

        # 50 min elapsed (83% of 60m) -> warning
        res_warn = evaluate_conversation_sla(created, None, None, policy, now=datetime(2026, 12, 21, 9, 50, tzinfo=timezone.utc))
        self.assertTrue(res_warn["is_warning"])
        self.assertFalse(res_warn["is_overdue"])

        # 75 min elapsed without first response -> overdue
        res_over = evaluate_conversation_sla(created, None, None, policy, now=datetime(2026, 12, 21, 10, 15, tzinfo=timezone.utc))
        self.assertTrue(res_over["is_overdue"])

        # Responded in 30m, resolved in 120m -> met
        res_met = evaluate_conversation_sla(
            created,
            datetime(2026, 12, 21, 9, 30, tzinfo=timezone.utc),
            datetime(2026, 12, 21, 11, 0, tzinfo=timezone.utc),
            policy,
        )
        self.assertFalse(res_met["is_overdue"])
        self.assertEqual(res_met["frt_status"], "met")
        self.assertEqual(res_met["resolution_status"], "met")

    def test_sla_policy_analytics_reopen_and_isolation(self):
        # Outsider blocked
        self.assertEqual(self.client.get(f"/api/workspaces/{self.ws.id}/analytics", headers=self.h["outsider"]).status_code, 403)
        # Agent cannot update SLA policy
        self.assertEqual(
            self.client.put(f"/api/workspaces/{self.ws.id}/sla-policy", headers=self.h["agent"], json={"first_response_minutes": 30}).status_code,
            403,
        )

        # Owner updates SLA policy
        r = self.client.put(
            f"/api/workspaces/{self.ws.id}/sla-policy",
            headers=self.h["owner"],
            json={"first_response_minutes": 45, "resolution_minutes": 240, "timezone": "UTC"},
        )
        self.assertEqual(r.status_code, 200)

        # Assign to agent & resolve -> resolved_at populated
        r = self.client.patch(
            f"/api/workspaces/{self.ws.id}/conversations/{self.conv.id}/state",
            headers=self.h["owner"],
            json={"assigned_to_user_id": self.agent.id, "status": "resolved"},
        )
        self.assertIsNotNone(r.get_json()["state"]["resolved_at"])

        # Analytics reflects resolved count & agent workload
        data = self.client.get(f"/api/workspaces/{self.ws.id}/analytics", headers=self.h["owner"]).get_json()["analytics"]
        self.assertEqual(data["total_conversations"], 1)
        self.assertEqual(data["resolved_conversations"], 1)
        agent_row = next(a for a in data["agent_workload"] if a["user_id"] == self.agent.id)
        self.assertEqual(agent_row["resolved_count"], 1)

        # Reopen -> resolved_at cleared
        r = self.client.patch(
            f"/api/workspaces/{self.ws.id}/conversations/{self.conv.id}/state",
            headers=self.h["owner"],
            json={"status": "open"},
        )
        self.assertIsNone(r.get_json()["state"]["resolved_at"])


if __name__ == "__main__":
    unittest.main()
