import base64
import json
import os


def ephemeral_encryption_config(versions=("v1",), active_version="v1"):
    """Generate fresh per-test 256-bit AES-GCM keys without hardcoding secrets."""
    keys = {
        ver: base64.b64encode(os.urandom(32)).decode("ascii")
        for ver in versions
    }
    return {
        "KEY_PROVIDER": "env",
        "MESSAGE_ACTIVE_KEY_VERSION": active_version,
        "MESSAGE_ENCRYPTION_KEYS": json.dumps(keys),
    }
