"""P2 security hardening regressions.

Unit tests with an in-memory fake Mongo: no live DB or network required.
Covers password policy, refresh-token rotation/reuse, RBAC fail-closed,
security headers, broadcast URL allowlist, retention purge and share-link
revocation.
"""

import asyncio
import copy
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import jwt
import pytest
from bson import ObjectId
from fastapi import HTTPException, Response
from pydantic import ValidationError
from starlette.requests import Request

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "kjapp_test")
os.environ.setdefault("JWT_SECRET", "unit-test-secret-that-is-long-enough-for-hs256")
os.environ.setdefault("APP_ENV", "development")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402
from admin_control_center import validate_broadcast_url  # noqa: E402


def run(coro):
    return asyncio.get_event_loop_policy().new_event_loop().run_until_complete(coro)


# ---------------------------------------------------------------- fake Mongo
def _matches(doc, filt):
    for key, cond in (filt or {}).items():
        if key == "$or":
            if not any(_matches(doc, sub) for sub in cond):
                return False
        elif key == "$and":
            if not all(_matches(doc, sub) for sub in cond):
                return False
        elif isinstance(cond, dict) and any(k.startswith("$") for k in cond):
            value = doc.get(key)
            for op, operand in cond.items():
                if op == "$type" and operand == "string" and not isinstance(value, str):
                    return False
                if op == "$in" and value not in operand:
                    return False
                if op == "$ne" and value == operand:
                    return False
                if op == "$gt" and not (value is not None and value > operand):
                    return False
                if op == "$lt" and not (value is not None and value < operand):
                    return False
        elif doc.get(key) != cond:
            return False
    return True


def _apply(doc, update):
    for key, value in (update.get("$set") or {}).items():
        doc[key] = value
    for key in (update.get("$unset") or {}):
        doc.pop(key, None)


class _Result:
    def __init__(self, modified=0, deleted=0, inserted_id=None):
        self.modified_count = modified
        self.matched_count = modified
        self.deleted_count = deleted
        self.inserted_id = inserted_id


class FakeCollection:
    def __init__(self):
        self.docs = []

    async def insert_one(self, doc):
        doc = copy.deepcopy(doc)
        doc.setdefault("_id", ObjectId())
        self.docs.append(doc)
        return _Result(inserted_id=doc["_id"])

    async def find_one(self, filt=None, projection=None):
        for doc in self.docs:
            if _matches(doc, filt):
                return copy.deepcopy(doc)
        return None

    async def find_one_and_update(self, filt, update, return_document=None):
        for doc in self.docs:
            if _matches(doc, filt):
                _apply(doc, update)
                return copy.deepcopy(doc)
        return None

    async def update_one(self, filt, update, upsert=False):
        for doc in self.docs:
            if _matches(doc, filt):
                _apply(doc, update)
                return _Result(modified=1)
        return _Result()

    async def update_many(self, filt, update):
        n = 0
        for doc in self.docs:
            if _matches(doc, filt):
                _apply(doc, update)
                n += 1
        return _Result(modified=n)

    async def delete_many(self, filt):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not _matches(d, filt)]
        return _Result(deleted=before - len(self.docs))


class FakeDB:
    def __init__(self):
        self._cols = {}

    def __getattr__(self, name):
        return self._cols.setdefault(name, FakeCollection())


@pytest.fixture()
def fake_db(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server, "_enforce_rate_limit", AsyncMock())
    return db


def _request(path="/api/auth/refresh", headers=None):
    return Request({"type": "http", "method": "POST", "path": path,
                    "headers": headers or []})


# ---------------------------------------------------------------- passwords
def test_password_policy_is_12_for_new_passwords():
    assert server.PASSWORD_MIN_LENGTH == 12
    with pytest.raises(ValidationError):
        server.ResetPasswordRequest(token="x" * 24, new_password="short12345")
    with pytest.raises(ValidationError):
        server.ChangePasswordRequest(current_password="old", new_password="short12345")
    ok = server.ResetPasswordRequest(token="x" * 24, new_password="long-enough-12")
    assert ok.new_password == "long-enough-12"


def test_register_honeypot_field_exists():
    body = server.RegisterRequest(fullName="Bot", email="b@example.no",
                                  password="long-enough-12", website="spam")
    assert body.website == "spam"


def test_dummy_hash_is_real_bcrypt_for_timing_equalisation():
    dummy = server._dummy_password_hash()
    assert dummy.startswith("$2")
    assert server.verify_password("whatever", dummy) is False


# ---------------------------------------------------------------- tokens
def test_access_token_is_short_lived():
    token = server.create_access_token(str(ObjectId()), "a@example.no")
    payload = jwt.decode(token, server.JWT_SECRET, algorithms=["HS256"])
    ttl = payload["exp"] - payload["iat"]
    assert ttl == pytest.approx(server.ACCESS_TOKEN_TTL_HOURS * 3600, abs=5)
    assert ttl <= 24 * 3600


def test_refresh_rotation_and_reuse_revokes_family(fake_db):
    uid = ObjectId()
    fake_db.users.docs.append({"_id": uid, "email": "a@example.no", "role": "user"})

    async def scenario():
        session = await server.issue_session(str(uid), "a@example.no")
        # Only the hash is stored, never the presented token.
        stored = fake_db.refresh_tokens.docs[0]
        assert stored["token_hash"] != session["refresh_token"]
        assert stored["token_hash"] == server._refresh_token_hash(session["refresh_token"])

        rotated = await server.refresh_session(
            server.RefreshRequest(refresh_token=session["refresh_token"]),
            _request(), Response())
        assert rotated["refresh_token"] != session["refresh_token"]
        assert rotated["token"]

        # Reusing the already-rotated token revokes the whole family.
        with pytest.raises(HTTPException) as exc:
            await server.refresh_session(
                server.RefreshRequest(refresh_token=session["refresh_token"]),
                _request(), Response())
        assert exc.value.status_code == 401
        assert all(d["revoked_at"] is not None for d in fake_db.refresh_tokens.docs)

        # The legitimately rotated token is dead too (family revoked).
        with pytest.raises(HTTPException):
            await server.refresh_session(
                server.RefreshRequest(refresh_token=rotated["refresh_token"]),
                _request(), Response())

    run(scenario())


def test_refresh_unknown_token_is_generic_401(fake_db):
    async def scenario():
        with pytest.raises(HTTPException) as exc:
            await server.refresh_session(
                server.RefreshRequest(refresh_token="x" * 40), _request(), Response())
        assert exc.value.status_code == 401
    run(scenario())


# ---------------------------------------------------------------- RBAC
def test_legacy_admin_without_permissions_fails_closed():
    request = SimpleNamespace(url=SimpleNamespace(path="/api/admin/overview"))
    legacy = {"id": "1", "role": "admin", "totp_enabled": True}
    with pytest.raises(HTTPException) as exc:
        server.require_admin(request, current=legacy)
    assert exc.value.status_code == 403
    # Explicit permissions still work; wrong area still denied.
    ok = {"id": "1", "role": "admin", "totp_enabled": True, "permissions": ["operations"]}
    assert server.require_admin(request, current=ok) is ok
    finance = SimpleNamespace(url=SimpleNamespace(path="/api/admin/refunds"))
    with pytest.raises(HTTPException):
        server.require_admin(finance, current=ok)
    superadmin = {"id": "2", "role": "superadmin", "totp_enabled": True}
    assert server.require_admin(finance, current=superadmin) is superadmin


def test_commission_rate_bounds():
    assert server.CommissionUpdateRequest(commission_rate=0.10).commission_rate == 0.10
    with pytest.raises(ValidationError):
        server.CommissionUpdateRequest(commission_rate=1.5)
    with pytest.raises(ValidationError):
        server.CommissionUpdateRequest(commission_rate=-0.1)


def test_bonus_campaign_update_schema_bounds():
    assert server.BonusCampaignUpdate(bonus_kr=100).model_dump(exclude_unset=True) == {"bonus_kr": 100}
    with pytest.raises(ValidationError):
        server.BonusCampaignUpdate(bonus_kr=999999)
    with pytest.raises(ValidationError):
        server.BonusCampaignUpdate(start_hour=25)


# ---------------------------------------------------------------- headers
def test_security_headers_on_api_response():
    response = Response()
    server._apply_security_headers(response, _request("/api/trips"))
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert "frame-ancestors 'none'" in response.headers["content-security-policy"]


def test_csp_not_applied_to_admin_spa_and_hsts_behind_https():
    response = Response()
    req = _request("/api/ops/", headers=[(b"x-forwarded-proto", b"https")])
    server._apply_security_headers(response, req)
    assert "content-security-policy" not in response.headers
    assert "max-age=31536000" in response.headers["strict-transport-security"]


# ---------------------------------------------------------------- misc P2
def test_admin_search_regex_is_escaped_in_source():
    source = Path(server.__file__).read_text()
    assert '{"$regex": q,' not in source
    assert "re.escape(q.strip()[:100])" in source


def test_broadcast_url_allowlist():
    assert validate_broadcast_url("/app") == "/app"
    assert validate_broadcast_url("https://snarapp.no/kampanje") == "https://snarapp.no/kampanje"
    assert validate_broadcast_url("https://admin.kjappapp.no/x")
    for bad in ("https://evil.example/phish", "//evil.example", "javascript:alert(1)",
                "http://snarapp.no/x", "https://snarapp.no.evil.example/"):
        with pytest.raises(HTTPException):
            validate_broadcast_url(bad)


def test_share_link_revoke_only_own_links(fake_db, monkeypatch):
    trip_id = "trip-1"
    fake_db.trip_share_tokens.docs.extend([
        {"trip_id": trip_id, "created_by": "u1", "token_hash": "a"},
        {"trip_id": trip_id, "created_by": "u2", "token_hash": "b"},
    ])
    monkeypatch.setattr(server, "_load_trip_or_403",
                        AsyncMock(return_value=({"trip_id": trip_id}, True, False)))
    result = run(server.revoke_trip_share_links(trip_id, current={"id": "u1", "role": "user"}))
    assert result == {"ok": True, "revoked": 1}
    assert [d["created_by"] for d in fake_db.trip_share_tokens.docs] == ["u2"]


def test_retention_purge_windows(fake_db):
    now = datetime(2026, 12, 25, tzinfo=timezone.utc)
    old = (now - timedelta(days=800)).isoformat()
    fresh = (now - timedelta(days=1)).isoformat()
    fake_db.users.docs.append({
        "_id": ObjectId(), "online": True, "last_lat": 59.9, "last_lng": 10.7,
        "last_location_at": (now - timedelta(hours=30)).isoformat()})
    fake_db.users.docs.append({
        "_id": ObjectId(), "online": True, "last_lat": 59.9,
        "last_location_at": (now - timedelta(minutes=5)).isoformat()})
    fake_db.trip_messages.docs.extend([{"created_at": old}, {"created_at": fresh}])
    fake_db.chat_messages.docs.extend([{"created_at": old}, {"created_at": fresh}])
    fake_db.translation_cache.docs.append({"created_at": fresh})
    counts = run(server.run_retention_purge(fake_db, now=now))
    assert counts["stale_positions_cleared"] == 1
    assert counts["trip_messages"] == 1
    assert counts["chat_messages"] == 1
    assert "last_lat" not in fake_db.users.docs[0]
    assert fake_db.users.docs[1]["last_lat"] == 59.9
