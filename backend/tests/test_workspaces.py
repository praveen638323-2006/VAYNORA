import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db, socketio  # noqa: E402
from models import ConversationMember, Workspace, WorkspaceMember  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class BusinessWorkspacesTestCase(unittest.TestCase):
    def setUp(self):
        clear_all_presence()
        self.app = create_app({
            "TESTING": True,
            "IS_PRODUCTION": False,
            "DEBUG": False,
            "SECRET_KEY": "test-secret-key-at-least-32-characters-long",
            "JWT_SECRET_KEY": "test-jwt-secret-key-at-least-32-chars-long",
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SQLALCHEMY_ENGINE_OPTIONS": {
                "connect_args": {"check_same_thread": False},
                "poolclass": StaticPool,
            },
            **ephemeral_encryption_config(),
        })
        self.client = self.app.test_client()

        with self.app.app_context():
            db.create_all()

    def tearDown(self):
        clear_all_presence()
        with self.app.app_context():
            db.session.remove()
            db.drop_all()

    def _register_and_login(
        self,
        full_name,
        email,
        password="Password123!",
        account_type="personal",
        workspace_name=None,
    ):
        payload = {
            "full_name": full_name,
            "email": email,
            "password": password,
            "account_type": account_type,
        }
        if workspace_name:
            payload["workspace_name"] = workspace_name

        reg_res = self.client.post("/api/auth/register", json=payload)
        self.assertEqual(reg_res.status_code, 201, reg_res.get_json())

        login_res = self.client.post("/api/auth/login", json={
            "email": email,
            "password": password,
        })
        self.assertEqual(login_res.status_code, 200, login_res.get_json())
        data = login_res.get_json()
        return data["access_token"], data["user"], reg_res.get_json()

    def _auth_header(self, token):
        return {"Authorization": f"Bearer {token}"}

    def test_business_account_registration_and_upgrade_preserve_personal(self):
        # 1. Direct business account signup with initial workspace
        token_biz, user_biz, reg_data = self._register_and_login(
            "Founder Alice",
            "alice@biz.test",
            account_type="business",
            workspace_name="Acme Studio",
        )
        self.assertEqual(user_biz["account_type"], "business")
        self.assertIsNotNone(reg_data.get("workspace"))
        self.assertEqual(reg_data["workspace"]["name"], "Acme Studio")
        self.assertEqual(reg_data["workspace"]["role"], "owner")

        # 2. Personal signup followed by upgrade to business account
        token_pers, user_pers, _ = self._register_and_login(
            "Bob Personal",
            "bob@pers.test",
        )
        self.assertEqual(user_pers["account_type"], "personal")

        # Create personal chat first
        chat_res = self.client.post(
            "/api/conversations/personal",
            headers=self._auth_header(token_pers),
            json={"receiver_id": user_biz["id"]},
        )
        self.assertEqual(chat_res.status_code, 201)

        # Upgrade Bob to business account
        upgrade_res = self.client.post(
            "/api/workspaces/account",
            headers=self._auth_header(token_pers),
            json={"workspace_name": "Bob Consulting", "industry": "Consulting & Services"},
        )
        self.assertEqual(upgrade_res.status_code, 200, upgrade_res.get_json())
        self.assertEqual(upgrade_res.get_json()["user"]["account_type"], "business")
        self.assertEqual(upgrade_res.get_json()["workspace"]["name"], "Bob Consulting")

        # Personal chat remains intact and isolated
        pers_list = self.client.get(
            "/api/conversations/",
            headers=self._auth_header(token_pers),
        )
        self.assertEqual(pers_list.status_code, 200)
        self.assertEqual(pers_list.get_json()["total_conversations"], 1)
        self.assertEqual(
            pers_list.get_json()["conversations"][0]["conversation_type"],
            "personal",
        )

        # Business workspace list reflects Bob's workspace
        ws_list = self.client.get(
            "/api/workspaces/",
            headers=self._auth_header(token_pers),
        )
        self.assertEqual(ws_list.status_code, 200)
        self.assertEqual(ws_list.get_json()["total_workspaces"], 1)
        self.assertEqual(ws_list.get_json()["workspaces"][0]["name"], "Bob Consulting")
        self.assertGreaterEqual(len(ws_list.get_json()["role_catalog"]), 5)
        self.assertTrue(bool(token_biz))

    def test_multiple_workspaces_slug_uniqueness_and_spoof_prevention(self):
        token_a, user_a, _ = self._register_and_login("Alice", "alice@ws.test")
        _token_b, user_b, _ = self._register_and_login("Bob", "bob@ws.test")

        # Attempt to spoof owner_id and role in payload -> server ignores and enforces caller as owner
        ws1_res = self.client.post(
            "/api/workspaces/",
            headers=self._auth_header(token_a),
            json={
                "name": "Nova Ops",
                "owner_id": user_b["id"],
                "role": "member",
                "industry": "SaaS & Technology",
            },
        )
        self.assertEqual(ws1_res.status_code, 201)
        ws1 = ws1_res.get_json()["workspace"]
        self.assertEqual(ws1["owner_id"], user_a["id"])
        self.assertEqual(ws1["role"], "owner")
        self.assertEqual(ws1["slug"], "nova-ops")

        # Create second workspace with same name -> unique slug + multi-workspace support
        ws2_res = self.client.post(
            "/api/workspaces/",
            headers=self._auth_header(token_a),
            json={"name": "Nova Ops", "timezone": "Asia/Kolkata"},
        )
        self.assertEqual(ws2_res.status_code, 201)
        ws2 = ws2_res.get_json()["workspace"]
        self.assertEqual(ws2["slug"], "nova-ops-2")
        self.assertEqual(ws2["timezone"], "Asia/Kolkata")

        list_res = self.client.get("/api/workspaces/", headers=self._auth_header(token_a))
        self.assertEqual(list_res.status_code, 200)
        self.assertEqual(list_res.get_json()["total_workspaces"], 2)

    def test_rbac_enforcement_workspace_settings_and_unauthorized_access(self):
        token_owner, owner, _ = self._register_and_login("Owner", "owner@rbac.test")
        token_outsider, outsider, _ = self._register_and_login("Outsider", "outsider@rbac.test")
        token_member, member_user, _ = self._register_and_login("Member", "member@rbac.test")

        ws_res = self.client.post(
            "/api/workspaces/",
            headers=self._auth_header(token_owner),
            json={"name": "RBAC Corp"},
        )
        self.assertEqual(ws_res.status_code, 201)
        ws_id = ws_res.get_json()["workspace"]["id"]

        # Outsider cannot read workspace, members, channels, or update settings
        for method, path, body in [
            ("GET", f"/api/workspaces/{ws_id}", None),
            ("GET", f"/api/workspaces/{ws_id}/members", None),
            ("GET", f"/api/workspaces/{ws_id}/conversations", None),
            ("POST", f"/api/workspaces/{ws_id}/conversations", {"name": "Hack"}),
            ("PUT", f"/api/workspaces/{ws_id}/settings", {"name": "Hacked"}),
        ]:
            resp = self.client.open(
                path,
                method=method,
                headers=self._auth_header(token_outsider),
                json=body,
            )
            self.assertEqual(resp.status_code, 403, f"{method} {path} -> {resp.get_json()}")

        # Owner updates workspace settings + disables member channel creation
        bad_setting = self.client.put(
            f"/api/workspaces/{ws_id}/settings",
            headers=self._auth_header(token_owner),
            json={"settings": {"default_member_role": "owner"}},
        )
        self.assertEqual(bad_setting.status_code, 400)

        upd_res = self.client.put(
            f"/api/workspaces/{ws_id}/settings",
            headers=self._auth_header(token_owner),
            json={
                "name": "RBAC Corp Updated",
                "description": "Strict RBAC operations",
                "business_email": "ops@rbac.test",
                "website": "https://rbac.test",
                "timezone": "America/New_York",
                "settings": {
                    "default_member_role": "agent",
                    "allow_member_channel_creation": False,
                    "require_approval_for_external": True,
                },
            },
        )
        self.assertEqual(upd_res.status_code, 200, upd_res.get_json())
        updated_ws = upd_res.get_json()["workspace"]
        self.assertEqual(updated_ws["name"], "RBAC Corp Updated")
        self.assertEqual(updated_ws["owner_id"], owner["id"])
        self.assertEqual(updated_ws["settings"]["default_member_role"], "agent")
        self.assertFalse(updated_ws["settings"]["allow_member_channel_creation"])
        self.assertTrue(updated_ws["settings"]["require_approval_for_external"])

        # Add member_user with role='member' directly to verify RBAC read vs write gating
        with self.app.app_context():
            db.session.add(
                WorkspaceMember(
                    workspace_id=ws_id,
                    user_id=member_user["id"],
                    role="member",
                    status="active",
                )
            )
            db.session.commit()

        # Standard member CAN read workspace & members
        member_ws = self.client.get(
            f"/api/workspaces/{ws_id}",
            headers=self._auth_header(token_member),
        )
        self.assertEqual(member_ws.status_code, 200)
        self.assertEqual(member_ws.get_json()["workspace"]["role"], "member")

        # Standard member CANNOT update settings or create channel (since disabled)
        deny_settings = self.client.put(
            f"/api/workspaces/{ws_id}/settings",
            headers=self._auth_header(token_member),
            json={"name": "Nope"},
        )
        self.assertEqual(deny_settings.status_code, 403)

        deny_channel = self.client.post(
            f"/api/workspaces/{ws_id}/conversations",
            headers=self._auth_header(token_member),
            json={"name": "Unauthorized Channel"},
        )
        self.assertEqual(deny_channel.status_code, 403)

        # Members endpoint includes both owner and member cleanly
        members_res = self.client.get(
            f"/api/workspaces/{ws_id}/members",
            headers=self._auth_header(token_owner),
        )
        self.assertEqual(members_res.status_code, 200)
        self.assertEqual(members_res.get_json()["total_members"], 2)
        self.assertFalse(
            any(m["id"] == outsider["id"] for m in members_res.get_json()["members"])
        )

    def test_personal_vs_business_isolation_across_rest_and_socketio(self):
        token_a, user_a, _ = self._register_and_login(
            "Alice",
            "alice@iso.test",
            account_type="business",
            workspace_name="Alpha Biz",
        )
        token_b, user_b, _ = self._register_and_login("Bob", "bob@iso.test")

        # Create personal chat between Alice and Bob
        pers_res = self.client.post(
            "/api/conversations/personal",
            headers=self._auth_header(token_a),
            json={"receiver_id": user_b["id"]},
        )
        self.assertEqual(pers_res.status_code, 201)
        personal_conv_id = pers_res.get_json()["conversation_id"]

        # Create a second workspace for Alice
        ws_list = self.client.get("/api/workspaces/", headers=self._auth_header(token_a)).get_json()
        ws_a_id = ws_list["workspaces"][0]["id"]

        # Cannot add non-workspace member Bob to a business channel
        bad_ch = self.client.post(
            f"/api/workspaces/{ws_a_id}/conversations",
            headers=self._auth_header(token_a),
            json={"name": "Executive", "member_ids": [user_b["id"]]},
        )
        self.assertEqual(bad_ch.status_code, 400)

        # Create valid business channel in Alpha Biz
        ok_ch = self.client.post(
            f"/api/workspaces/{ws_a_id}/conversations",
            headers=self._auth_header(token_a),
            json={"name": "Operations"},
        )
        self.assertEqual(ok_ch.status_code, 201)
        biz_conv_id = ok_ch.get_json()["conversation"]["conversation_id"]

        # Alice's personal list contains ONLY personal_conv_id (NOT biz_conv_id)
        alice_personal = self.client.get(
            "/api/conversations/",
            headers=self._auth_header(token_a),
        ).get_json()["conversations"]
        self.assertEqual([c["conversation_id"] for c in alice_personal], [personal_conv_id])

        # Alpha Biz channel list contains ONLY business channels (NOT personal_conv_id)
        alpha_channels = self.client.get(
            f"/api/workspaces/{ws_a_id}/conversations",
            headers=self._auth_header(token_a),
        ).get_json()["conversations"]
        alpha_ids = {c["conversation_id"] for c in alpha_channels}
        self.assertIn(biz_conv_id, alpha_ids)
        self.assertNotIn(personal_conv_id, alpha_ids)

        # Add Bob to workspace + channel, verify Socket.IO works, then suspend Bob's workspace membership
        with self.app.app_context():
            db.session.add(
                WorkspaceMember(
                    workspace_id=ws_a_id,
                    user_id=user_b["id"],
                    role="agent",
                    status="active",
                )
            )
            db.session.add(
                ConversationMember(
                    conversation_id=biz_conv_id,
                    user_id=user_b["id"],
                    role="member",
                )
            )
            db.session.commit()

        sio_b = socketio.test_client(self.app, auth={"token": token_b})
        self.assertTrue(sio_b.is_connected())
        join_ok = sio_b.emit(
            "join_conversation",
            {"conversation_id": biz_conv_id},
            callback=True,
        )
        self.assertTrue(join_ok["success"])

        # Send message from Alice in business channel -> arrives with workspace_id
        sio_a = socketio.test_client(self.app, auth={"token": token_a})
        send_ack = sio_a.emit(
            "send_message",
            {
                "conversation_id": biz_conv_id,
                "content": "Workspace update",
                "client_message_id": "ws-msg-1",
            },
            callback=True,
        )
        self.assertTrue(send_ack["success"])
        self.assertEqual(send_ack["data"]["workspace_id"], ws_a_id)

        b_events = [e for e in sio_b.get_received() if e["name"] == "new_message"]
        self.assertEqual(len(b_events), 1)
        self.assertEqual(b_events[0]["args"][0]["workspace_id"], ws_a_id)

        # Suspend Bob's workspace membership -> Bob immediately blocked from REST & Socket.IO on biz channel
        with self.app.app_context():
            bm = WorkspaceMember.query.filter_by(
                workspace_id=ws_a_id,
                user_id=user_b["id"],
            ).first()
            bm.status = "suspended"
            db.session.commit()

        blocked_rest = self.client.get(
            f"/api/conversations/{biz_conv_id}/messages",
            headers=self._auth_header(token_b),
        )
        self.assertEqual(blocked_rest.status_code, 403)

        blocked_sock = sio_b.emit(
            "send_message",
            {
                "conversation_id": biz_conv_id,
                "content": "Should be denied",
                "client_message_id": "ws-msg-blocked",
            },
            callback=True,
        )
        self.assertFalse(blocked_sock["success"])

        # Personal chat between Alice and Bob still works even when Bob is suspended in workspace!
        personal_msg = sio_b.emit(
            "send_message",
            {
                "conversation_id": personal_conv_id,
                "content": "Personal message unaffected",
                "client_message_id": "pers-msg-1",
            },
            callback=True,
        )
        self.assertTrue(personal_msg["success"])
        self.assertIsNone(personal_msg["data"]["workspace_id"])

        sio_a.disconnect()
        sio_b.disconnect()


if __name__ == "__main__":
    unittest.main()
