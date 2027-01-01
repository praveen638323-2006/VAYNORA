import os
import subprocess
import sys
import unittest

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
APP_PY = os.path.join(BACKEND_DIR, "app.py")


class GeventSslRecursionRegressionTestCase(unittest.TestCase):
    def test_app_patches_gevent_before_network_imports(self):
        with open(APP_PY, encoding="utf-8") as fh:
            source = fh.read()
        patch_idx = source.find("_gevent_monkey.patch_all()")
        flask_idx = source.find("from flask import")
        self.assertGreater(patch_idx, 0, "Expected gevent.monkey.patch_all() in backend/app.py")
        self.assertLess(
            patch_idx,
            flask_idx,
            "gevent.monkey.patch_all() must run before Flask/urllib3/ssl/boto3 imports",
        )

    def test_app_import_under_gunicorn_patches_ssl_without_recursion(self):
        # Validate app.py's actual conditional monkey-patch path in a clean subprocess
        script = f"""
import os, sys, types, warnings
os.environ['REDIS_URL'] = ''
os.environ['FLASK_ENV'] = 'development'
os.environ['DATABASE_URL'] = 'sqlite:///:memory:'
sys.modules['gunicorn'] = types.ModuleType('gunicorn')
sys.path.insert(0, r'{BACKEND_DIR}')
with warnings.catch_warnings(record=True) as caught:
    warnings.simplefilter('always')
    import app as app_mod  # noqa: F401
    import ssl, urllib3
    ctx = urllib3.util.ssl_.create_urllib3_context()
    mp_warns = [
        str(w.message) for w in caught
        if 'MonkeyPatchWarning' in w.category.__name__ or 'monkey-patch' in str(w.message).lower()
    ]
    assert 'gevent' in ssl.SSLContext.__module__, f'ssl not patched: {{ssl.SSLContext}}'
    assert ctx.minimum_version is not None
    assert not mp_warns, f'MonkeyPatchWarning detected: {{mp_warns}}'
print('APP_IMPORT_PATCH_OK')
"""
        result = subprocess.run(
            [sys.executable, "-c", script],
            capture_output=True,
            text=True,
            timeout=25,
        )
        self.assertEqual(result.returncode, 0, f"stdout={result.stdout}\nstderr={result.stderr}")
        self.assertIn("APP_IMPORT_PATCH_OK", result.stdout)
        self.assertNotIn("RecursionError", result.stderr)
        self.assertNotIn("MonkeyPatchWarning", result.stderr)


if __name__ == "__main__":
    unittest.main()
