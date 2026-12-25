"""Shared test environment.

The backend fails closed when APP_ENV is missing or unknown, so tests must
declare their environment explicitly. Individual tests may still override
APP_ENV (monkeypatch/setenv) for QA/production-specific behaviour.
"""

import os

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "kjapp_test")
os.environ.setdefault("JWT_SECRET", "unit-test-secret-that-is-long-enough-for-hs256")
