from datetime import datetime, timedelta, timezone
import os
import sys
import unittest

from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app  # noqa: E402
from extensions import db  # noqa: E402
from models import WorkspaceInvitation  # noqa: E402
from services.presence_service import clear_all_presence  # noqa: E402
from tests.test_helpers import ephemeral_encryption_config  # noqa: E402


class TeamManagementAndRBACTestCase(unittest.TestCase):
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

    def _register_and_login(self, full_name, email, password="Password123!"):
        reg_res = self.client.post("/api/auth/register", json={
            "full_name": full_name,
            "email": email,
            "password": password,
        })
        self.assertEqual(reg_res.status_code, 201, reg_res.get_json())

        login_res = self.client.post("/api/auth/login", json={
            "email": email,
            "password": password,
        })
        self.assertEqual(login_res.status_code, 200, login_res.get_json())
        data = login_res.get_json()
        return data["access_token"], data["user"]

    def _auth(self, token):
        return {"Authorization": f"Bearer {token}"}

    def _create_workspace(self, token, name="VAYNORA Ops"):
        res = self.client.post(
            "/api/workspaces/",
            headers=self._auth(token),
            json={"name": name},
        )
        self.assertEqual(res.status_code, 201, res.get_json())
        return res.get_json()["workspace"]["id"]

    def test_five_roles_permissions_escalation_and_owner_protection(self):
        tok_owner, owner = self._register_and_login("Owner", "owner@five.test")
        tok_admin, admin_u = self._register_and_login("Admin", "admin@five.test")
        tok_mgr, mgr_u = self._register_and_login("Manager", "mgr@five.test")
        tok_agent, agent_u = self._register_and_login("Agent", "agent@five.test")
        tok_member, member_u = self._register_and_login("Member", "member@five.test")
        tok_extra, extra_u = self._register_and_login("Extra", "extra@five.test")
        _tok_other_admin, other_admin_u = self._register_and_login("Admin2", "admin2@five.test")

        ws_id = self._create_workspace(tok_owner, "Five Role Org")

        # Disable member channel creation so 'agent' vs 'member' differs cleanly
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/settings",
                headers=self._auth(tok_owner),
                json={"settings": {"allow_member_channel_creation": False}},
            ).status_code,
            200,
        )

        # Owner adds Admin, Admin2, Manager, Agent, Member
        for email, role in [
            (admin_u["email"], "admin"),
            (other_admin_u["email"], "admin"),
            (mgr_u["email"], "manager"),
            (agent_u["email"], "agent"),
            (member_u["email"], "member"),
        ]:
            add_res = self.client.post(
                f"/api/workspaces/{ws_id}/members",
                headers=self._auth(tok_owner),
                json={"email": email, "role": role},
            )
            self.assertEqual(add_res.status_code, 201, add_res.get_json())

        # Nobody can assign 'owner' role manually
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/{ws_id}/members",
                headers=self._auth(tok_owner),
                json={"email": extra_u["email"], "role": "owner"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/members/{admin_u['id']}/role",
                headers=self._auth(tok_owner),
                json={"role": "owner"},
            ).status_code,
            403,
        )

        # Owner protection: owner cannot be removed or demoted by anyone (including owner)
        self.assertEqual(
            self.client.delete(
                f"/api/workspaces/{ws_id}/members/{owner['id']}",
                headers=self._auth(tok_owner),
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/workspaces/{ws_id}/members/{owner['id']}",
                headers=self._auth(tok_admin),
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/members/{owner['id']}/role",
                headers=self._auth(tok_admin),
                json={"role": "member"},
            ).status_code,
            403,
        )

        # Privilege escalation prevention for ADMIN:
        # Admin can invite/manage manager/agent/member and edit settings,
        # but CANNOT promote extra to admin or demote/remove peer admin or owner
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/{ws_id}/invitations",
                headers=self._auth(tok_admin),
                json={"email": extra_u["email"], "role": "admin"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/members/{mgr_u['id']}/role",
                headers=self._auth(tok_admin),
                json={"role": "admin"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/workspaces/{ws_id}/members/{other_admin_u['id']}",
                headers=self._auth(tok_admin),
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/members/{mgr_u['id']}/role",
                headers=self._auth(tok_admin),
                json={"role": "agent"},
            ).status_code,
            200,
        )
        # Restore mgr back to manager for next check
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/members/{mgr_u['id']}/role",
                headers=self._auth(tok_admin),
                json={"role": "manager"},
            ).status_code,
            200,
        )

        # MANAGER permissions: can invite agent/member, view invitations & activity, create channel;
        # CANNOT invite manager/admin, update settings, change roles, or remove members
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/{ws_id}/invitations",
                headers=self._auth(tok_mgr),
                json={"email": "new-agent@five.test", "role": "agent"},
            ).status_code,
            201,
        )
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/{ws_id}/invitations",
                headers=self._auth(tok_mgr),
                json={"email": "blocked-mgr@five.test", "role": "manager"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(
                f"/api/workspaces/{ws_id}/activity",
                headers=self._auth(tok_mgr),
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/settings",
                headers=self._auth(tok_mgr),
                json={"name": "Nope"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws_id}/members/{member_u['id']}/role",
                headers=self._auth(tok_mgr),
                json={"role": "agent"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/workspaces/{ws_id}/members/{member_u['id']}",
                headers=self._auth(tok_mgr),
            ).status_code,
            403,
        )

        # AGENT permissions: can create channels and view members, CANNOT invite/view invitations/view activity
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/{ws_id}/conversations",
                headers=self._auth(tok_agent),
                json={"name": "Support Queue"},
            ).status_code,
            201,
        )
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/{ws_id}/invitations",
                headers=self._auth(tok_agent),
                json={"email": "nope@five.test", "role": "member"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(
                f"/api/workspaces/{ws_id}/invitations",
                headers=self._auth(tok_agent),
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(
                f"/api/workspaces/{ws_id}/activity",
                headers=self._auth(tok_agent),
            ).status_code,
            403,
        )

        # MEMBER permissions: can read members, CANNOT create channels (disabled), invite, or view activity
        self.assertEqual(
            self.client.get(
                f"/api/workspaces/{ws_id}/members",
                headers=self._auth(tok_member),
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/{ws_id}/conversations",
                headers=self._auth(tok_member),
                json={"name": "Denied"},
            ).status_code,
            403,
        )
        self.assertTrue(bool(tok_extra))

    def test_invitation_lifecycle_accept_reject_cancel_and_expiration(self):
        tok_owner, _owner = self._register_and_login("Owner", "owner@inv.test")
        tok_bob, bob = self._register_and_login("Bob", "bob@inv.test")
        tok_carol, carol = self._register_and_login("Carol", "carol@inv.test")
        tok_dave, _dave = self._register_and_login("Dave", "dave@inv.test")
        tok_eve, _eve = self._register_and_login("Eve", "eve@inv.test")

        ws_id = self._create_workspace(tok_owner, "Invite Hub")

        # 1. Send email invites to Bob, Carol, Dave, and future registrant Fiona
        inv_bob = self.client.post(
            f"/api/workspaces/{ws_id}/invitations",
            headers=self._auth(tok_owner),
            json={"email": bob["email"], "role": "manager", "message": "Welcome aboard"},
        )
        self.assertEqual(inv_bob.status_code, 201)
        bob_inv_id = inv_bob.get_json()["invitation"]["id"]

        # Duplicate pending invite blocked
        dup_bob = self.client.post(
            f"/api/workspaces/{ws_id}/invitations",
            headers=self._auth(tok_owner),
            json={"email": bob["email"], "role": "member"},
        )
        self.assertEqual(dup_bob.status_code, 409)

        inv_carol = self.client.post(
            f"/api/workspaces/{ws_id}/invitations",
            headers=self._auth(tok_owner),
            json={"email": carol["email"], "role": "agent"},
        )
        carol_inv_id = inv_carol.get_json()["invitation"]["id"]

        inv_dave = self.client.post(
            f"/api/workspaces/{ws_id}/invitations",
            headers=self._auth(tok_owner),
            json={"email": "dave@inv.test", "role": "member"},
        )
        dave_inv_id = inv_dave.get_json()["invitation"]["id"]

        inv_eve = self.client.post(
            f"/api/workspaces/{ws_id}/invitations",
            headers=self._auth(tok_owner),
            json={"email": "eve@inv.test", "role": "member", "expires_in_days": 3},
        )
        eve_inv_id = inv_eve.get_json()["invitation"]["id"]

        # Future user email invite before registration
        inv_future = self.client.post(
            f"/api/workspaces/{ws_id}/invitations",
            headers=self._auth(tok_owner),
            json={"email": "fiona@inv.test", "role": "agent"},
        )
        self.assertEqual(inv_future.status_code, 201)

        # Eve cannot hijack/accept Bob's invitation
        hijack = self.client.post(
            f"/api/workspaces/invitations/{bob_inv_id}/accept",
            headers=self._auth(tok_eve),
        )
        self.assertEqual(hijack.status_code, 403)

        # Bob sees incoming pending invite & accepts it
        bob_incoming = self.client.get(
            "/api/workspaces/invitations/incoming",
            headers=self._auth(tok_bob),
        )
        self.assertEqual(bob_incoming.status_code, 200)
        self.assertEqual(bob_incoming.get_json()["total_invitations"], 1)

        bob_accept = self.client.post(
            f"/api/workspaces/invitations/{bob_inv_id}/accept",
            headers=self._auth(tok_bob),
        )
        self.assertEqual(bob_accept.status_code, 200, bob_accept.get_json())
        self.assertEqual(bob_accept.get_json()["workspace"]["role"], "manager")

        # Bob now has workspace membership and access to seeded General channel
        bob_ws_list = self.client.get(
            "/api/workspaces/",
            headers=self._auth(tok_bob),
        ).get_json()["workspaces"]
        self.assertEqual(len(bob_ws_list), 1)
        self.assertEqual(bob_ws_list[0]["role"], "manager")

        bob_channels = self.client.get(
            f"/api/workspaces/{ws_id}/conversations",
            headers=self._auth(tok_bob),
        ).get_json()["conversations"]
        self.assertGreaterEqual(len(bob_channels), 1)

        # Carol rejects invitation
        carol_reject = self.client.post(
            f"/api/workspaces/invitations/{carol_inv_id}/reject",
            headers=self._auth(tok_carol),
        )
        self.assertEqual(carol_reject.status_code, 200)
        self.assertEqual(
            self.client.get(f"/api/workspaces/{ws_id}", headers=self._auth(tok_carol)).status_code,
            403,
        )

        # Owner cancels Dave's pending invite; Dave can no longer accept it
        cancel_res = self.client.post(
            f"/api/workspaces/{ws_id}/invitations/{dave_inv_id}/cancel",
            headers=self._auth(tok_owner),
        )
        self.assertEqual(cancel_res.status_code, 200)
        self.assertEqual(cancel_res.get_json()["invitation"]["status"], "cancelled")
        self.assertEqual(
            self.client.post(
                f"/api/workspaces/invitations/{dave_inv_id}/accept",
                headers=self._auth(tok_dave),
            ).status_code,
            400,
        )

        # Expire Eve's invitation in DB -> accepting returns 410 and records 'expired'
        with self.app.app_context():
            eve_inv = db.session.get(WorkspaceInvitation, eve_inv_id)
            eve_inv.expires_at = datetime.now(timezone.utc) - timedelta(hours=2)
            db.session.commit()

        eve_expired = self.client.post(
            f"/api/workspaces/invitations/{eve_inv_id}/accept",
            headers=self._auth(tok_eve),
        )
        self.assertEqual(eve_expired.status_code, 410)

        # Register Fiona later -> she immediately sees her pending invite
        tok_fiona, _fiona = self._register_and_login("Fiona", "fiona@inv.test")
        fiona_incoming = self.client.get(
            "/api/workspaces/invitations/incoming",
            headers=self._auth(tok_fiona),
        )
        self.assertEqual(fiona_incoming.status_code, 200)
        self.assertEqual(fiona_incoming.get_json()["total_invitations"], 1)

        # Verify owner invitation counts across pending, accepted, rejected, cancelled, expired
        ws_invites = self.client.get(
            f"/api/workspaces/{ws_id}/invitations",
            headers=self._auth(tok_owner),
        ).get_json()
        self.assertEqual(ws_invites["counts"]["accepted"], 1)
        self.assertEqual(ws_invites["counts"]["rejected"], 1)
        self.assertEqual(ws_invites["counts"]["cancelled"], 1)
        self.assertEqual(ws_invites["counts"]["expired"], 1)
        self.assertEqual(ws_invites["counts"]["pending"], 1)

    def test_member_search_filter_removal_isolation_and_activity_history(self):
        tok_owner, _owner = self._register_and_login("Alice Owner", "alice@team.test")
        tok_bob, bob = self._register_and_login("Bob Analyst", "bob@team.test")
        _tok_carol, carol = self._register_and_login("Carol Support", "carol@team.test")

        ws1_id = self._create_workspace(tok_owner, "Workspace One")
        ws2_id = self._create_workspace(tok_owner, "Workspace Two")

        # Personal chat between Alice and Bob must survive workspace removal
        pers_res = self.client.post(
            "/api/conversations/personal",
            headers=self._auth(tok_owner),
            json={"receiver_id": bob["id"]},
        )
        self.assertEqual(pers_res.status_code, 201)
        personal_conv_id = pers_res.get_json()["conversation_id"]

        # Add Bob (agent) and Carol (admin) ONLY to Workspace One
        self.client.post(
            f"/api/workspaces/{ws1_id}/members",
            headers=self._auth(tok_owner),
            json={"email": bob["email"], "role": "agent"},
        )
        self.client.post(
            f"/api/workspaces/{ws1_id}/members",
            headers=self._auth(tok_owner),
            json={"email": carol["email"], "role": "admin"},
        )

        # Multi-workspace isolation: Bob belongs to ws1, CANNOT access ws2
        self.assertEqual(
            self.client.get(f"/api/workspaces/{ws1_id}", headers=self._auth(tok_bob)).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(f"/api/workspaces/{ws2_id}", headers=self._auth(tok_bob)).status_code,
            403,
        )

        # Search and filter members on ws1
        search_bob = self.client.get(
            f"/api/workspaces/{ws1_id}/members?q=Analyst",
            headers=self._auth(tok_owner),
        ).get_json()
        self.assertEqual(search_bob["total_members"], 1)
        self.assertEqual(search_bob["members"][0]["id"], bob["id"])

        role_admin = self.client.get(
            f"/api/workspaces/{ws1_id}/members?role=admin",
            headers=self._auth(tok_owner),
        ).get_json()
        self.assertEqual(role_admin["total_members"], 1)
        self.assertEqual(role_admin["members"][0]["id"], carol["id"])

        # Escape LIKE wildcards cleanly
        wildcard = self.client.get(
            f"/api/workspaces/{ws1_id}/members?q=%",
            headers=self._auth(tok_owner),
        ).get_json()
        self.assertEqual(wildcard["total_members"], 0)

        # Grab ws1 General channel ID before removing Bob
        ws1_channels = self.client.get(
            f"/api/workspaces/{ws1_id}/conversations",
            headers=self._auth(tok_bob),
        ).get_json()["conversations"]
        ws1_general_id = ws1_channels[0]["conversation_id"]

        # Promote Bob to manager then remove Bob
        self.assertEqual(
            self.client.put(
                f"/api/workspaces/{ws1_id}/members/{bob['id']}/role",
                headers=self._auth(tok_owner),
                json={"role": "manager"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/workspaces/{ws1_id}/members/{bob['id']}",
                headers=self._auth(tok_owner),
            ).status_code,
            200,
        )

        # Removed Bob loses workspace + channel access immediately, while personal chat still works
        self.assertEqual(
            self.client.get(
                f"/api/conversations/{ws1_general_id}/messages",
                headers=self._auth(tok_bob),
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(
                f"/api/conversations/{personal_conv_id}/messages",
                headers=self._auth(tok_bob),
            ).status_code,
            200,
        )

        # Activity audit log contains full persisted trail
        activity_res = self.client.get(
            f"/api/workspaces/{ws1_id}/activity",
            headers=self._auth(tok_owner),
        )
        self.assertEqual(activity_res.status_code, 200)
        actions = {a["action"] for a in activity_res.get_json()["activities"]}
        self.assertTrue(
            {"workspace.created", "member.added", "member.role_updated", "member.removed"}.issubset(
                actions
            )
        )


if __name__ == "__main__":
    unittest.main()
