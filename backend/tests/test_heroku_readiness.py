import os
import sys
import unittest
from pathlib import Path

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ROOT_DIR = os.path.abspath(os.path.join(BACKEND_DIR, ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from config import Config, normalize_database_url  # noqa: E402


class HerokuReadinessTestCase(unittest.TestCase):
    def test_database_url_normalization(self):
        self.assertEqual(
            normalize_database_url("postgres://user:pass@host:5432/dbname"),
            "postgresql+psycopg://user:pass@host:5432/dbname",
        )
        self.assertEqual(
            normalize_database_url("postgresql://user:pass@host:5432/dbname"),
            "postgresql+psycopg://user:pass@host:5432/dbname",
        )
        self.assertEqual(
            normalize_database_url("postgresql+psycopg://user:pass@host:5432/dbname"),
            "postgresql+psycopg://user:pass@host:5432/dbname",
        )
        self.assertEqual(
            normalize_database_url("sqlite:///:memory:"),
            "sqlite:///:memory:",
        )
        self.assertIsNone(normalize_database_url(None))

    def test_production_rejects_sqlite(self):
        cfg = {
            "IS_PRODUCTION": True,
            "DEBUG": False,
            "SECRET_KEY": "a" * 40,
            "JWT_SECRET_KEY": "b" * 40,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///prod.db",
        }
        with self.assertRaises(RuntimeError) as ctx:
            Config.validate_production(cfg)
        self.assertIn("SQLite", str(ctx.exception))

    def test_procfile_and_runtime_exist(self):
        procfile = Path(ROOT_DIR) / "Procfile"
        runtime = Path(ROOT_DIR) / "runtime.txt"
        self.assertTrue(procfile.is_file(), "Procfile must exist at repo root")
        self.assertTrue(runtime.is_file(), "runtime.txt must exist at repo root")
        text = procfile.read_text(encoding="utf-8")
        self.assertIn("web:", text)
        self.assertIn("gunicorn", text)
        self.assertIn("app:app", text)
        self.assertIn("release:", text)
        self.assertIn("flask db upgrade", text)


if __name__ == "__main__":
    unittest.main()
