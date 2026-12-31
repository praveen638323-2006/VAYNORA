import os
import threading
import time
import unittest

import redis
import socketio as py_socketio

from app import create_app
from extensions import db
from models import User
from services.auth_security_service import (
    check_login_lockout,
    check_rate_limit,
    clear_auth_rate_limits,
    clear_login_failures,
    record_login_failure,
)
from services.presence_service import (
    TYPING_TTL_SECONDS,
    check_socket_rate_limit,
    clear_all_presence,
    get_connected_user,
    get_online_user_ids,
    is_user_online,
    register_session,
    set_typing_session,
    unregister_session,
)
from services.redis_service import (
    check_redis_health,
    get_redis_client,
    init_redis,
    key_name,
    reset_redis_client,
    sanitize_redis_url,
    validate_redis_url,
)
from tests.test_helpers import ephemeral_encryption_config

TEST_REDIS_URL = os.getenv("TEST_REDIS_URL", "redis://127.0.0.1:6379/15")


def _redis_is_reachable(url):
    try:
        client = redis.from_url(url, socket_connect_timeout=1.0, socket_timeout=1.0)
        return bool(client.ping())
    except Exception:
        return False


class RedisConfigAndHealthUnitTestCase(unittest.TestCase):
    def tearDown(self):
        reset_redis_client()

    def test_sanitize_and_validate_redis_url_never_leaks_credentials(self):
        masked = sanitize_redis_url("rediss://default:SUPERSECRET@redis.example.com:6380/0")
        self.assertEqual(masked, "rediss://redis.example.com:6380/0")
        self.assertNotIn("SUPERSECRET", masked)

        ok, err = validate_redis_url("ftp://bad-scheme:6379/0")
        self.assertFalse(ok)
        self.assertIsNotNone(err)

        ok2, err2 = validate_redis_url("redis://:6379/0")
        self.assertFalse(ok2)
        self.assertIsNotNone(err2)

    def test_health_reports_disabled_when_unset_and_degraded_when_unreachable(self):
        app_disabled = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "REDIS_URL": "",
            **ephemeral_encryption_config(),
        })
        res = app_disabled.test_client().get("/api/health/redis")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json()["status"], "disabled")
        self.assertFalse(res.get_json()["cross_worker_sync"])

        init_redis({
            "REDIS_URL": "redis://127.0.0.1:1/0",
            "REDIS_CONNECT_TIMEOUT": 0.3,
            "REDIS_SOCKET_TIMEOUT": 0.3,
            "REDIS_KEY_PREFIX": "vaynora_degraded_test",
        })
        status = check_redis_health()
        self.assertTrue(status["configured"])
        self.assertFalse(status["available"])
        self.assertEqual(status["status"], "degraded")
        self.assertFalse(status["cross_worker_sync"])


@unittest.skipUnless(_redis_is_reachable(TEST_REDIS_URL), "Live Redis/Memurai not reachable")
class RealRedisIntegrationTestCase(unittest.TestCase):
    def setUp(self):
        self.prefix = f"vaynora_test_{os.getpid()}"
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "REDIS_URL": TEST_REDIS_URL,
            "REDIS_KEY_PREFIX": self.prefix,
            "REDIS_CONNECT_TIMEOUT": 2.0,
            "REDIS_SOCKET_TIMEOUT": 2.0,
            "AUTH_RATE_LIMIT_ENABLED": True,
            "AUTH_LOGIN_MAX_FAILURES": 3,
            "AUTH_LOGIN_WINDOW_SECONDS": 60,
            "AUTH_LOCKOUT_SECONDS": 60,
            **ephemeral_encryption_config(),
        })
        self.ctx = self.app.app_context()
        self.ctx.push()
        db.create_all()
        clear_all_presence()
        clear_auth_rate_limits()

        self.user_a = User(full_name="Alice Redis", email="alice.r@vaynora.test", password_hash="x")
        self.user_b = User(full_name="Bob Redis", email="bob.r@vaynora.test", password_hash="x")
        db.session.add_all([self.user_a, self.user_b])
        db.session.commit()

    def tearDown(self):
        clear_all_presence()
        clear_auth_rate_limits()
        db.session.remove()
        db.drop_all()
        self.ctx.pop()
        reset_redis_client()

    def test_health_endpoint_connected_against_real_redis(self):
        res = self.app.test_client().get("/api/health/redis")
        self.assertEqual(res.status_code, 200)
        body = res.get_json()
        self.assertTrue(body["available"])
        self.assertEqual(body["status"], "connected")
        self.assertTrue(body["cross_worker_sync"])

    def test_multi_session_presence_and_stale_sid_cleanup(self):
        became_online_1 = register_session("sid-w1-a", self.user_a)
        self.assertTrue(became_online_1)
        self.assertTrue(is_user_online(self.user_a.id))
        self.assertEqual(get_connected_user("sid-w1-a")["user_id"], self.user_a.id)

        # Second session on Worker 2 -> user stays online, does NOT flip again
        became_online_2 = register_session("sid-w2-a", self.user_a)
        self.assertFalse(became_online_2)

        # Disconnecting first session must NOT mark user offline
        uid, became_offline, _last_seen, _typing = unregister_session("sid-w1-a")
        self.assertEqual(uid, self.user_a.id)
        self.assertFalse(became_offline)
        self.assertTrue(is_user_online(self.user_a.id))

        # Simulating stale/expired SID removal -> user becomes offline cleanly
        client = get_redis_client()
        client.delete(key_name("presence", "sid", "sid-w2-a"))
        self.assertFalse(is_user_online(self.user_a.id))
        self.assertNotIn(self.user_a.id, get_online_user_ids())

    def test_typing_indicator_ttl_and_disconnect_cleanup(self):
        register_session("sid-type-1", self.user_a)
        set_typing_session("sid-type-1", 42, self.user_a.id, True)

        client = get_redis_client()
        tkey = key_name("typing", 42, self.user_a.id)
        ttl = client.ttl(tkey)
        self.assertGreater(ttl, 0)
        self.assertLessEqual(ttl, TYPING_TTL_SECONDS)

        # Disconnect clears typing state and returns conversation 42
        _uid, _off, _ls, stopped_convs = unregister_session("sid-type-1")
        self.assertIn(42, stopped_convs)
        self.assertEqual(client.scard(tkey), 0)

    def test_shared_socket_and_auth_rate_limits_across_workers(self):
        # Socket rate limit shared in Redis
        self.assertTrue(check_socket_rate_limit(self.user_a.id, "msg_test", 2, 10))
        self.assertTrue(check_socket_rate_limit(self.user_a.id, "msg_test", 2, 10))
        self.assertFalse(check_socket_rate_limit(self.user_a.id, "msg_test", 2, 10))

        # Auth rate limit shared in Redis
        self.assertTrue(check_rate_limit("login_test", "ip-1", 2, 30)[0])
        self.assertTrue(check_rate_limit("login_test", "ip-1", 2, 30)[0])
        allowed, retry_after = check_rate_limit("login_test", "ip-1", 2, 30)
        self.assertFalse(allowed)
        self.assertGreater(retry_after, 0)

        # Brute-force login lockout shared in Redis
        self.assertFalse(record_login_failure("10.0.0.1", "alice.r@vaynora.test")[0])
        self.assertFalse(record_login_failure("10.0.0.1", "alice.r@vaynora.test")[0])
        locked, lock_secs = record_login_failure("10.0.0.1", "alice.r@vaynora.test")
        self.assertTrue(locked)
        self.assertGreater(lock_secs, 0)
        self.assertTrue(check_login_lockout("10.0.0.1", "alice.r@vaynora.test")[0])
        clear_login_failures("10.0.0.1", "alice.r@vaynora.test")
        self.assertFalse(check_login_lockout("10.0.0.1", "alice.r@vaynora.test")[0])

    def test_cross_worker_socketio_redis_message_queue_delivery(self):
        """Verify events emitted from Worker 1 RedisManager reach Worker 2 subscriber."""
        channel = f"{self.prefix}_mq"
        received = []
        ready_evt = threading.Event()
        got_all_evt = threading.Event()

        worker2_sub = redis.from_url(TEST_REDIS_URL, decode_responses=False)
        pubsub = worker2_sub.pubsub()
        pubsub.subscribe(channel)

        def listener():
            ready_evt.set()
            deadline = time.time() + 5.0
            while time.time() < deadline:
                msg = pubsub.get_message(timeout=0.2)
                if msg and msg.get("type") == "message":
                    received.append(msg["data"])
                    if len(received) >= 3:
                        got_all_evt.set()
                        break

        t = threading.Thread(target=listener, daemon=True)
        t.start()
        ready_evt.wait(timeout=2.0)
        time.sleep(0.15)

        worker1_mgr = py_socketio.RedisManager(TEST_REDIS_URL, channel=channel, write_only=True)
        worker1_mgr.emit("new_message", {"id": 101, "content": "Hello from Worker 1"}, room="user:2")
        worker1_mgr.emit("user_typing", {"conversation_id": 5, "is_typing": True}, room="user:2")
        worker1_mgr.emit("messages_read", {"conversation_id": 5, "message_ids": [101]}, room="user:1")

        self.assertTrue(got_all_evt.wait(timeout=4.0), f"Only received {len(received)} of 3 cross-worker events")
        pubsub.close()
        worker2_sub.close()


if __name__ == "__main__":
    unittest.main()
