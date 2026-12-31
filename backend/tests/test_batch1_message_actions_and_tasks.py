import unittest
from datetime import datetime, timedelta, timezone

from app import create_app
from extensions import db
from models import User
from tests.test_helpers import ephemeral_encryption_config


def _auth_headers(token):
    return {"Authorization": f"Bearer {token}"}


def _register_user(client, full_name, email, password="TestPassword!123"):
    client.post(
        "/api/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    return client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )


def _test_config():
    return {
        "TESTING": True,
        "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
        "SECRET_KEY": "test-secret-key-at-least-32-characters-long",
        "JWT_SECRET_KEY": "test-jwt-secret-key-at-least-32-characters-long",
        "AUTH_RATE_LIMIT_ENABLED": False,
        **ephemeral_encryption_config(),
    }


class Batch1MessageActionsAndTasksTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app(_test_config())
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()
        self.client = self.app.test_client()

        reg_a = _register_user(self.client, "Alice Batch", "alice.b1@vaynora.test")
        reg_b = _register_user(self.client, "Bob Batch", "bob.b1@vaynora.test")
        reg_c = _register_user(self.client, "Charlie Batch", "charlie.b1@vaynora.test")

        self.token_a = reg_a.get_json()["access_token"]
        self.token_b = reg_b.get_json()["access_token"]
        self.token_c = reg_c.get_json()["access_token"]
        self.user_a = User.query.filter_by(email="alice.b1@vaynora.test").first()
        self.user_b = User.query.filter_by(email="bob.b1@vaynora.test").first()
        self.user_c = User.query.filter_by(email="charlie.b1@vaynora.test").first()

        # Personal chat between Alice and Bob
        dm_res = self.client.post(
            "/api/conversations/personal",
            json={"receiver_id": self.user_b.id},
            headers=_auth_headers(self.token_a),
        )
        self.dm_id = dm_res.get_json()["conversation_id"]

        # Group chat with Alice and Bob (Charlie is excluded)
        grp_res = self.client.post(
            "/api/conversations/groups",
            json={"name": "Batch 1 Team", "member_ids": [self.user_b.id]},
            headers=_auth_headers(self.token_a),
        )
        self.group_id = grp_res.get_json()["conversation_id"]

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.ctx.pop()

    def _send(self, token, conv_id, content):
        res = self.client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": content},
            headers=_auth_headers(token),
        )
        self.assertEqual(res.status_code, 201)
        return res.get_json()["data"]

    def test_delete_for_me_isolates_per_user_and_preserves_delete_for_everyone(self):
        msg1 = self._send(self.token_a, self.dm_id, "Only Alice should hide this")
        msg2 = self._send(self.token_a, self.dm_id, "Delete for everyone target")

        # Alice saves msg1, then deletes it for herself only
        self.client.post(
            f"/api/conversations/{self.dm_id}/messages/{msg1['id']}/save",
            headers=_auth_headers(self.token_a),
        )
        hide_res = self.client.delete(
            f"/api/conversations/{self.dm_id}/messages/{msg1['id']}/for-me",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(hide_res.status_code, 200)

        # Charlie cannot hide Alice/Bob message
        unauth_hide = self.client.delete(
            f"/api/conversations/{self.dm_id}/messages/{msg1['id']}/for-me",
            headers=_auth_headers(self.token_c),
        )
        self.assertEqual(unauth_hide.status_code, 403)

        # Alice does NOT see msg1 in history or saved messages
        alice_msgs = self.client.get(
            f"/api/conversations/{self.dm_id}/messages",
            headers=_auth_headers(self.token_a),
        ).get_json()["messages"]
        self.assertNotIn(msg1["id"], [m["id"] for m in alice_msgs])

        alice_saved = self.client.get(
            "/api/conversations/saved",
            headers=_auth_headers(self.token_a),
        ).get_json()["saved_messages"]
        self.assertEqual(len(alice_saved), 0)

        # Bob STILL sees msg1
        bob_msgs = self.client.get(
            f"/api/conversations/{self.dm_id}/messages",
            headers=_auth_headers(self.token_b),
        ).get_json()["messages"]
        self.assertIn(msg1["id"], [m["id"] for m in bob_msgs])

        # Delete for everyone: Bob cannot delete Alice's message; Alice can
        bob_del = self.client.delete(
            f"/api/conversations/{self.dm_id}/messages/{msg2['id']}",
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(bob_del.status_code, 403)

        alice_del = self.client.delete(
            f"/api/conversations/{self.dm_id}/messages/{msg2['id']}",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(alice_del.status_code, 200)

        bob_after = self.client.get(
            f"/api/conversations/{self.dm_id}/messages",
            headers=_auth_headers(self.token_b),
        ).get_json()["messages"]
        self.assertNotIn(msg2["id"], [m["id"] for m in bob_after])

    def test_reminders_are_strictly_private(self):
        msg = self._send(self.token_a, self.dm_id, "Follow up tomorrow")
        due = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()

        create_res = self.client.post(
            f"/api/conversations/{self.dm_id}/messages/{msg['id']}/reminders",
            json={"remind_at": due, "note": "Alice private note"},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(create_res.status_code, 201)
        reminder_id = create_res.get_json()["reminder"]["id"]

        # Bob cannot see, update, or delete Alice's reminder
        bob_list = self.client.get(
            "/api/conversations/reminders",
            headers=_auth_headers(self.token_b),
        ).get_json()["reminders"]
        self.assertEqual(len(bob_list), 0)

        bob_patch = self.client.patch(
            f"/api/conversations/reminders/{reminder_id}",
            json={"status": "done"},
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(bob_patch.status_code, 403)

        bob_del = self.client.delete(
            f"/api/conversations/reminders/{reminder_id}",
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(bob_del.status_code, 403)

        # Alice can mark done and delete
        alice_patch = self.client.patch(
            f"/api/conversations/reminders/{reminder_id}",
            json={"status": "done"},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(alice_patch.status_code, 200)
        self.assertEqual(alice_patch.get_json()["reminder"]["status"], "done")

        alice_del = self.client.delete(
            f"/api/conversations/reminders/{reminder_id}",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(alice_del.status_code, 200)

    def test_private_reply_and_message_activity_authorization(self):
        msg = self._send(self.token_b, self.group_id, "Group question from Bob")

        # Self private reply rejected
        self_pr = self.client.post(
            f"/api/conversations/{self.group_id}/messages/{msg['id']}/private-reply",
            headers=_auth_headers(self.token_b),
        )
        self.assertEqual(self_pr.status_code, 400)

        # Charlie (non-member) rejected
        unauth_pr = self.client.post(
            f"/api/conversations/{self.group_id}/messages/{msg['id']}/private-reply",
            headers=_auth_headers(self.token_c),
        )
        self.assertEqual(unauth_pr.status_code, 403)

        # Alice opens private reply -> reuses existing DM with Bob
        pr_res = self.client.post(
            f"/api/conversations/{self.group_id}/messages/{msg['id']}/private-reply",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(pr_res.status_code, 200)
        self.assertEqual(pr_res.get_json()["conversation_id"], self.dm_id)

        # Alice saves and adds a private reminder; Bob's activity view must NOT leak them
        self.client.post(
            f"/api/conversations/{self.group_id}/messages/{msg['id']}/save",
            headers=_auth_headers(self.token_a),
        )
        due = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
        self.client.post(
            f"/api/conversations/{self.group_id}/messages/{msg['id']}/reminders",
            json={"remind_at": due},
            headers=_auth_headers(self.token_a),
        )

        # Charlie cannot read activity
        unauth_act = self.client.get(
            f"/api/conversations/{self.group_id}/messages/{msg['id']}/activity",
            headers=_auth_headers(self.token_c),
        )
        self.assertEqual(unauth_act.status_code, 403)

        bob_act = self.client.get(
            f"/api/conversations/{self.group_id}/messages/{msg['id']}/activity",
            headers=_auth_headers(self.token_b),
        ).get_json()["activity"]
        self.assertFalse(bob_act["is_saved_by_me"])
        self.assertEqual(bob_act["my_reminders"], [])

    def test_shared_task_core_crud_and_isolation(self):
        msg = self._send(self.token_a, self.dm_id, "Send deployment checklist")

        # Personal task cannot be assigned to another user
        bad_assign = self.client.post(
            "/api/tasks/",
            json={"title": "Invalid assign", "assigned_to_user_id": self.user_b.id},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(bad_assign.status_code, 403)

        create_res = self.client.post(
            "/api/tasks/",
            json={
                "title": "Send checklist",
                "priority": "high",
                "conversation_id": self.dm_id,
                "message_id": msg["id"],
            },
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(create_res.status_code, 201)
        task_id = create_res.get_json()["task"]["id"]
        self.assertEqual(create_res.get_json()["task"]["source_type"], "message")

        # Bob cannot view or delete Alice's personal task
        self.assertEqual(
            self.client.get(f"/api/tasks/{task_id}", headers=_auth_headers(self.token_b)).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(f"/api/tasks/{task_id}", headers=_auth_headers(self.token_b)).status_code,
            403,
        )

        # Alice marks done -> completed_at populated
        patch_res = self.client.patch(
            f"/api/tasks/{task_id}",
            json={"status": "done"},
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(patch_res.status_code, 200)
        self.assertIsNotNone(patch_res.get_json()["task"]["completed_at"])

        # Alice deletes
        del_res = self.client.delete(
            f"/api/tasks/{task_id}",
            headers=_auth_headers(self.token_a),
        )
        self.assertEqual(del_res.status_code, 200)


if __name__ == "__main__":
    unittest.main()
