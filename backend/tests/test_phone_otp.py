"""Authenticated phone OTP (#189): fallback + Twilio paths, never real SMS.

Twilio HTTP is exercised through httpx.MockTransport; endpoint tests mock the
provider functions in ``twilio_verify``. No network calls are made.
"""
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from urllib.parse import parse_qs

import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_mobile_commerce import Database

import twilio_verify as tv

TWILIO_KEYS = ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID")


@pytest.fixture
def env(monkeypatch):
    monkeypatch.setenv("APP_ENV", "development")
    for key in TWILIO_KEYS:
        monkeypatch.delenv(key, raising=False)
    db, uid = Database(), ObjectId()
    db.raw.users.create_index(
        "phone_e164", unique=True,
        partialFilterExpression={"role": "user", "phone_e164": {"$type": "string"}})
    db.raw.users.insert_one({"_id": uid, "role": "user", "email": "kunde@example.test"})
    rate_limit = AsyncMock()
    app = FastAPI()
    tv.install_phone_otp(
        app, db,
        get_current_user=lambda: {"id": str(uid), "role": "user"},
        rate_limit=rate_limit)
    return SimpleNamespace(client=TestClient(app), db=db, uid=uid, rate_limit=rate_limit)


def send(e, phone="912 34 567"):
    return e.client.post("/auth/phone/send-otp", json={"phone": phone})


def verify(e, code, challenge_id=None, phone="91234567"):
    body = {"phone": phone, "code": code}
    if challenge_id:
        body["challenge_id"] = challenge_id
    return e.client.post("/auth/phone/verify-otp", json=body)


# --- normalization / hashing primitives -------------------------------------

@pytest.mark.parametrize("raw,expected", [
    ("91234567", "+4791234567"),
    ("912 34 567", "+4791234567"),
    ("+47 912 34 567", "+4791234567"),
    ("004791234567", "+4791234567"),
    ("4791234567", "+4791234567"),
    ("+46 70 123 45 67", "+46701234567"),
    ("11234567", None),          # invalid Norwegian subscriber (starts 1)
    ("+4711234567", None),
    ("12345", None),
    ("abcdefgh", None),
    ("", None),
    (None, None),
])
def test_normalize_phone_e164_norwegian_default(raw, expected):
    assert tv.normalize_phone(raw) == expected


def test_hash_code_is_sha256_and_constant_time_checked():
    digest = tv.hash_code("challenge-1", "+4791234567", "123456")
    assert len(digest) == 64 and "123456" not in digest
    assert tv.code_matches("challenge-1", "+4791234567", "123456", digest)
    assert not tv.code_matches("challenge-1", "+4791234567", "123457", digest)
    assert not tv.code_matches("challenge-2", "+4791234567", "123456", digest)


# --- endpoints exist + fallback flow ----------------------------------------

def test_endpoints_exist_and_require_valid_phone(env):
    paths = {route.path for route in env.client.app.routes}
    assert {"/auth/phone/send-otp", "/auth/phone/verify-otp"} <= paths
    assert send(env, "abcdefgh").status_code == 400


def test_fallback_send_verify_sets_verified_fields(env):
    r = send(env)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["phone"] == "+4791234567" and body["expires_in"] == 600
    assert body["channel"] == "dev" and len(body["dev_code"]) == 6
    stored = env.db.raw.phone_otp_challenges.find_one({"_id": body["challenge_id"]})
    assert stored["code_hash"] != body["dev_code"]          # hashed at rest
    assert body["dev_code"] not in str(stored)
    ttl = stored["expires_at"].replace(tzinfo=timezone.utc) - datetime.now(timezone.utc)
    assert timedelta(minutes=9) < ttl <= timedelta(minutes=10)
    # Rate limits were enforced per IP, per user and per phone.
    scopes = {call.args[1] for call in env.rate_limit.await_args_list}
    assert {"phone-otp-send-ip", "phone-otp-send-user", "phone-otp-send-phone"} <= scopes

    assert verify(env, "000000" if body["dev_code"] != "000000" else "111111",
                  body["challenge_id"]).status_code == 401
    ok = verify(env, body["dev_code"], body["challenge_id"])
    assert ok.status_code == 200, ok.text
    assert ok.json()["phone_verified"] is True and ok.json()["phone_verified_at"]
    user = env.db.raw.users.find_one({"_id": env.uid})
    assert user["phone"] == user["phone_e164"] == "+4791234567"
    assert user["phone_verified"] is True and user["phone_verified_at"]
    # Replay fails closed.
    assert verify(env, body["dev_code"], body["challenge_id"]).status_code == 401


def test_verify_without_challenge_id_uses_latest(env):
    code = send(env).json()["dev_code"]
    assert verify(env, code).status_code == 200


def test_expired_and_exhausted_challenges_fail_closed(env):
    body = send(env).json()
    env.db.raw.phone_otp_challenges.update_one(
        {"_id": body["challenge_id"]},
        {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(seconds=1)}})
    assert verify(env, body["dev_code"], body["challenge_id"]).status_code == 401

    body = send(env).json()
    wrong = "000000" if body["dev_code"] != "000000" else "111111"
    for _ in range(5):
        assert verify(env, wrong, body["challenge_id"]).status_code == 401
    # 6th attempt is refused even with the correct code.
    assert verify(env, body["dev_code"], body["challenge_id"]).status_code == 401
    assert env.db.raw.users.find_one({"_id": env.uid}).get("phone_verified") is not True


def test_new_send_supersedes_previous_code(env):
    first, second = send(env).json(), send(env).json()
    assert verify(env, first["dev_code"], first["challenge_id"]).status_code == 401
    assert verify(env, second["dev_code"], second["challenge_id"]).status_code == 200


def test_phone_owned_by_another_user_conflicts(env):
    env.db.raw.users.insert_one({"_id": ObjectId(), "role": "user",
                                 "phone_e164": "+4791234567"})
    assert send(env).status_code == 409


# --- production/staging fail closed, no dev_code -----------------------------

@pytest.mark.parametrize("app_env", ["production", "staging", "qa"])
def test_no_dev_code_and_no_fallback_outside_development(env, monkeypatch, app_env):
    monkeypatch.setenv("APP_ENV", app_env)
    r = send(env)
    assert r.status_code == 503 and "dev_code" not in r.text
    assert env.db.raw.phone_otp_challenges.count_documents({}) == 0


def test_fallback_code_not_honoured_after_env_becomes_production(env, monkeypatch):
    body = send(env).json()
    monkeypatch.setenv("APP_ENV", "production")
    assert verify(env, body["dev_code"], body["challenge_id"]).status_code == 401


# --- Twilio path (mocked HTTP, no network) -----------------------------------

def test_twilio_client_send_and_check_via_mock_transport():
    seen = []

    def handler(request):
        seen.append((str(request.url), parse_qs(request.content.decode()),
                     request.headers.get("authorization", "")))
        if request.url.path.endswith("/Verifications"):
            return httpx.Response(201, json={"sid": "VE_test", "status": "pending"})
        return httpx.Response(200, json={"sid": "VE_test", "status": "approved"})

    transport = httpx.MockTransport(handler)
    config = ("AC_test", "token-test", "VA_test")
    sid = asyncio.run(tv.send_verification(config, "+4791234567", transport=transport))
    assert sid == "VE_test"
    assert asyncio.run(tv.check_verification(
        config, "+4791234567", "123456", sid, transport=transport)) is True
    assert seen[0][0] == "https://verify.twilio.com/v2/Services/VA_test/Verifications"
    assert seen[0][1]["To"] == ["+4791234567"] and seen[0][1]["Channel"] == ["sms"]
    assert seen[1][1]["VerificationSid"] == ["VE_test"] and seen[1][1]["Code"] == ["123456"]
    assert seen[0][2].startswith("Basic ")


def test_twilio_client_rejects_wrong_code_and_provider_errors():
    def denied(request):
        return httpx.Response(200, json={"sid": "VE_test", "status": "denied"})

    def broken(request):
        return httpx.Response(500, json={"message": "boom"})

    config = ("AC_test", "token-test", "VA_test")
    assert asyncio.run(tv.check_verification(
        config, "+4791234567", "000000", "VE_test",
        transport=httpx.MockTransport(denied))) is False
    with pytest.raises(tv.TwilioVerifyError):
        asyncio.run(tv.send_verification(
            config, "+4791234567", transport=httpx.MockTransport(broken)))


def test_twilio_configured_endpoints_never_return_dev_code(env, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    for key in TWILIO_KEYS:
        monkeypatch.setenv(key, "fixture")
    monkeypatch.setattr(tv, "send_verification", AsyncMock(return_value="VE_fixture"))
    check = AsyncMock(return_value=True)
    monkeypatch.setattr(tv, "check_verification", check)
    r = send(env)
    assert r.status_code == 200 and "dev_code" not in r.json()
    assert r.json()["channel"] == "sms"
    ok = verify(env, "123456", r.json()["challenge_id"])
    assert ok.status_code == 200 and ok.json()["phone_verified"] is True
    check.assert_awaited_once()
