"""P1 security part B regressions: H4 driver pending data minimisation,
H5 GDPR export/erasure, H6 AI limits/session binding/translate cache,
H10 Emergent Google session hardening.

Unit tests with an in-memory fake Mongo: no live DB or network required.
"""

import asyncio
import copy
import os
import sys
import time
from pathlib import Path

import pyotp
import pytest
from bson import ObjectId
from starlette.requests import Request

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "kjapp_test")
os.environ.setdefault("JWT_SECRET", "unit-test-secret-that-is-long-enough-for-hs256")
os.environ.setdefault("APP_ENV", "development")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402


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
                if op == "$in" and value not in operand:
                    return False
                if op == "$ne" and value == operand:
                    return False
                if op == "$exists" and (key in doc) != bool(operand):
                    return False
                if op == "$gte" and not (value is not None and value >= operand):
                    return False
                if op == "$gt" and not (value is not None and value > operand):
                    return False
                if op == "$lt" and not (value is not None and value < operand):
                    return False
        elif doc.get(key) != cond:
            return False
    return True


class _Result:
    def __init__(self, modified=0, deleted=0, inserted_id=None):
        self.modified_count = modified
        self.deleted_count = deleted
        self.inserted_id = inserted_id


class _Cursor:
    def __init__(self, docs):
        self._docs = docs

    def sort(self, key, direction=1):
        self._docs.sort(key=lambda d: str(d.get(key) or ""), reverse=direction < 0)
        return self

    def limit(self, n):
        self._docs = self._docs[:n]
        return self

    def __aiter__(self):
        self._iter = iter([copy.deepcopy(d) for d in self._docs])
        return self

    async def __anext__(self):
        try:
            return next(self._iter)
        except StopIteration:
            raise StopAsyncIteration


class FakeCollection:
    def __init__(self):
        self.docs = []

    def find(self, filt=None, projection=None):
        return _Cursor([d for d in self.docs if _matches(d, filt)])

    async def find_one(self, filt=None, projection=None, sort=None):
        for doc in self.docs:
            if _matches(doc, filt):
                return copy.deepcopy(doc)
        return None

    async def insert_one(self, doc):
        doc = copy.deepcopy(doc)
        doc.setdefault("_id", ObjectId())
        self.docs.append(doc)
        return _Result(inserted_id=doc["_id"])

    def _apply(self, doc, update):
        for key, value in (update.get("$set") or {}).items():
            doc[key] = value
        for key in (update.get("$unset") or {}):
            doc.pop(key, None)
        for key, value in (update.get("$inc") or {}).items():
            doc[key] = int(doc.get(key) or 0) + value

    async def update_one(self, filt, update, upsert=False):
        for doc in self.docs:
            if _matches(doc, filt):
                self._apply(doc, update)
                return _Result(modified=1)
        if upsert:
            doc = {}
            for key, value in (filt or {}).items():
                if not key.startswith("$"):
                    doc[key] = value
            for key, value in (update.get("$setOnInsert") or {}).items():
                doc[key] = value
            self._apply(doc, update)
            doc.setdefault("_id", filt.get("_id", ObjectId()))
            self.docs.append(doc)
            return _Result(modified=1)
        return _Result()

    async def update_many(self, filt, update):
        count = 0
        for doc in self.docs:
            if _matches(doc, filt):
                self._apply(doc, update)
                count += 1
        return _Result(modified=count)

    async def delete_many(self, filt):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not _matches(d, filt)]
        return _Result(deleted=before - len(self.docs))

    async def delete_one(self, filt):
        for i, doc in enumerate(self.docs):
            if _matches(doc, filt):
                del self.docs[i]
                return _Result(deleted=1)
        return _Result()


class FakeDB:
    def __init__(self):
        self._collections = {}

    def __getattr__(self, name):
        return self._collections.setdefault(name, FakeCollection())


@pytest.fixture
def fake_db(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(server, "db", db)

    async def _none(*args, **kwargs):
        return None

    monkeypatch.setattr(server, "export_customer_photo", _none)
    monkeypatch.setattr(server, "export_student_verification", _none)
    monkeypatch.setattr(server, "delete_customer_photo", _none)
    monkeypatch.setattr(server, "erase_student_verification", _none)
    monkeypatch.setattr(server, "release_vehicle", _none)
    return db


def _request(token=None):
    headers = [(b"authorization", f"Bearer {token}".encode())] if token else []
    return Request({
        "type": "http", "method": "DELETE", "path": "/api/gdpr/delete",
        "headers": headers, "client": ("203.0.113.7", 1234),
    })


# ---------------------------------------------------------------- H4 pending
def test_pending_payload_is_allowlist_without_sensitive_fields():
    trip = {
        "trip_id": "t1", "status": "searching", "vehicle_type": "trygg",
        "user_id": "customer-secret-id",
        "pickup_address": "Storgata 1", "pickup_lat": 59.9, "pickup_lng": 10.7,
        "dropoff_address": "Parkveien 2", "dropoff_lat": 59.91, "dropoff_lng": 10.71,
        "distance_km": 4.2, "duration_min": 11, "price": 249,
        "payment_flow": "reservation", "payment_method": "card", "payment_provider": "card",
        "special_needs": ["wheelchair", "hearing_impaired", "pet"],
        "passenger_note": "Ring meg, kode 1234, venter inne",
        "stops": [{"address": "Hemmeligeveien 3", "lat": 1, "lng": 2}],
        "offer_km": 1.3, "offer_expires_at": "2026-01-01T00:00:30+00:00",
        "geometry": {"coordinates": [[10.7, 59.9]]},
        "created_at": "2026-01-01T00:00:00+00:00",
        "business_billing": {"organisation_number": "999"},
        "pricing_snapshot": {"secret": True},
    }
    customer = {"fullName": "Ola Nordmann", "phone": "+4799999999", "rating": 4.8}
    payload = server._pending_trip_payload(trip, customer, 210, 0.15)

    for forbidden in ("user_id", "passenger_note", "special_needs", "stops",
                      "business_billing", "pricing_snapshot"):
        assert forbidden not in payload
    assert "phone" not in payload["customer"]
    assert payload["customer"] == {"name": "Ola", "rating": 4.8, "initials": "ON"}
    # Equipment codes only — hearing/pet details are not pre-acceptance data.
    assert payload["required_capabilities"] == ["wheelchair"]
    assert payload["stops_count"] == 1
    assert payload["pickup_address"] == "Storgata 1"
    assert payload["driver_earnings"] == 210
    assert "99999999" not in str(payload) and "kode 1234" not in str(payload)


# ---------------------------------------------------------------- H5 export
def test_gdpr_strip_removes_secrets_and_masks_tokens():
    doc = {
        "password_hash": "x", "totp_secret": "y", "client_secret": "z",
        "nested": {"stripe_client_secret": "s", "keep": 1},
        "token": "ExponentPushToken[abc]", "endpoint": "https://push.example/abc",
        "keys": {"p256dh": "k", "auth": "a"},
    }
    out = server._gdpr_strip(doc)
    assert out == {
        "nested": {"keep": 1},
        "token": "[maskert]", "endpoint": "[maskert]",
        "keys": {"p256dh": "[maskert]", "auth": "[maskert]"},
    }


def test_gdpr_export_covers_all_collections(fake_db):
    uid = str(ObjectId())
    fake_db.users.docs.append({"_id": ObjectId(uid), "email": "ola@example.no",
                               "fullName": "Ola", "role": "driver", "password_hash": "h"})
    fake_db.trips.docs.append({"_id": ObjectId(), "trip_id": "c1", "user_id": uid, "price": 100})
    fake_db.trips.docs.append({"_id": ObjectId(), "trip_id": "d1", "driver_id": uid, "price": 200})
    fake_db.trip_messages.docs.append({"_id": ObjectId(), "from_user_id": uid, "text": "hei"})
    fake_db.user_places.docs.append({"_id": ObjectId(), "user_id": uid, "label": "Hjem"})
    fake_db.payment_methods.docs.append({"_id": ObjectId(), "user_id": uid, "last4": "4242",
                                         "client_secret": "nope"})
    fake_db.settings.docs.append({"_id": ObjectId(), "user_id": uid, "language": "no"})
    fake_db.push_subscriptions.docs.append({"_id": ObjectId(), "user_id": uid,
                                            "endpoint": "https://push.example/secret"})
    fake_db.native_push_tokens.docs.append({"_id": ObjectId(), "user_id": uid, "token": "tok123"})
    fake_db.uploaded_files.docs.append({"_id": ObjectId(), "owner_user_id": uid,
                                        "storage_path": "driver-docs/x.pdf", "scope": "driver-docs"})
    fake_db.safety_events.docs.append({"_id": ObjectId(), "user_id": uid, "kind": "report"})
    fake_db.support_tickets.docs.append({"_id": ObjectId(), "created_by": uid, "body": "hjelp"})
    fake_db.chat_messages.docs.append({"_id": ObjectId(), "user_id": uid, "content": "ai"})
    fake_db.payment_transactions.docs.append({"_id": ObjectId(), "user_id": uid, "amount": 100,
                                              "client_secret": "nope"})

    out = asyncio.run(server.gdpr_export(current={"id": uid, "role": "driver"}))
    assert [t["trip_id"] for t in out["trips"]] == ["c1"]
    assert [t["trip_id"] for t in out["driver_trips"]] == ["d1"]
    for section in ("trip_messages", "user_places", "payment_methods", "settings",
                    "push_subscriptions", "native_push_tokens", "uploaded_files",
                    "safety_events", "support_tickets", "ai_messages", "payments"):
        assert len(out[section]) == 1, section
    assert out["native_push_tokens"][0]["token"] == "[maskert]"
    assert out["push_subscriptions"][0]["endpoint"] == "[maskert]"
    assert "nope" not in str(out) and "tok123" not in str(out)


# ---------------------------------------------------------------- H5 delete
def _user_doc(password="riktig-passord", **extra):
    doc = {"_id": ObjectId(), "email": "ola@example.no", "role": "user",
           "password_hash": server.hash_password(password)}
    doc.update(extra)
    return doc


def test_gdpr_reauth_password_and_confirmation():
    user = _user_doc()
    ok = server.GdprDeleteRequest(password="riktig-passord", confirmation="SLETT")
    assert server._gdpr_reauth_error(user, ok, token_iat=None) is None
    wrong = server.GdprDeleteRequest(password="feil", confirmation="SLETT")
    assert server._gdpr_reauth_error(user, wrong, token_iat=None)
    no_confirm = server.GdprDeleteRequest(password="riktig-passord")
    assert server._gdpr_reauth_error(user, no_confirm, token_iat=None)


def test_gdpr_reauth_social_account_via_fresh_login():
    # Google/OTP accounts carry a random unknown password_hash; a session
    # minted by a login within 15 minutes is their re-auth path.
    user = _user_doc(google_linked=True)
    now = time.time()
    body = server.GdprDeleteRequest(confirmation="slett")
    assert server._gdpr_reauth_error(user, body, token_iat=now - 60, now_ts=now) is None
    assert server._gdpr_reauth_error(user, body, token_iat=now - 3600, now_ts=now)
    assert server._gdpr_reauth_error(user, body, token_iat=None, now_ts=now)


def test_gdpr_reauth_totp_required_when_enabled():
    secret = pyotp.random_base32()
    user = _user_doc(totp_enabled=True, totp_secret=secret)
    no_code = server.GdprDeleteRequest(password="riktig-passord", confirmation="SLETT")
    assert server._gdpr_reauth_error(user, no_code, token_iat=None)
    with_code = server.GdprDeleteRequest(
        password="riktig-passord", confirmation="SLETT",
        totp_code=pyotp.TOTP(secret).now())
    assert server._gdpr_reauth_error(user, with_code, token_iat=None) is None


def test_gdpr_delete_erases_and_anonymizes(fake_db, monkeypatch):
    uid = str(ObjectId())
    user = _user_doc(role="driver")
    user["_id"] = ObjectId(uid)
    fake_db.users.docs.append(user)
    fake_db.trips.docs.append({
        "_id": ObjectId(), "trip_id": "c1", "user_id": uid, "price": 249,
        "pickup_address": "Storgata 1", "dropoff_address": "Parkveien 2",
        "pickup_lat": 59.9, "pickup_lng": 10.7, "stops": [{"address": "X"}],
        "passenger_note": "notat", "special_needs": ["pet"], "status": "arrived",
    })
    fake_db.trips.docs.append({
        "_id": ObjectId(), "trip_id": "d1", "driver_id": uid, "user_id": "annen-kunde",
        "price": 300, "pickup_address": "Kundens gate 5", "pickup_lat": 59.9,
        "passenger_note": "kundens notat", "driver": {"name": "Ola", "phone": "999"},
        "status": "arrived",
    })
    fake_db.user_places.docs.append({"_id": ObjectId(), "user_id": uid})
    fake_db.payment_transactions.docs.append(
        {"_id": ObjectId(), "user_id": uid, "amount": 249, "client_secret": "x"})
    fake_db.uploaded_files.docs.append(
        {"_id": ObjectId(), "owner_user_id": uid, "storage_path": "driver-docs/licence.pdf"})
    fake_db.safety_events.docs.append(
        {"_id": ObjectId(), "user_id": uid, "kind": "report", "phone": "999", "note": "n"})
    fake_db.support_tickets.docs.append(
        {"_id": ObjectId(), "created_by": uid, "contact_email": "ola@example.no", "body": "hjelp"})
    fake_db.trip_messages.docs.append(
        {"_id": ObjectId(), "from_user_id": uid, "from_name": "Ola", "text": "hei"})
    deleted_paths = []

    async def fake_delete_stored(path):
        deleted_paths.append(path)

    monkeypatch.setattr(server, "delete_stored_document", fake_delete_stored)
    body = server.GdprDeleteRequest(password="riktig-passord", confirmation="SLETT")
    out = asyncio.run(server.gdpr_delete(
        body, _request(), current={"id": uid, "role": "driver"}, response=None))
    assert out["deleted"] is True
    assert fake_db.users.docs == []
    assert fake_db.user_places.docs == []

    customer_trip, driver_trip = fake_db.trips.docs
    assert customer_trip["user_id"] == out["anonymized_trip_owner"]
    assert customer_trip["pickup_address"] == "[slettet]"
    assert customer_trip["price"] == 249  # accounting kept
    for gone in ("pickup_lat", "stops", "passenger_note", "special_needs"):
        assert gone not in customer_trip and gone not in driver_trip
    assert driver_trip["driver_id"] == out["anonymized_trip_owner"]
    assert driver_trip["driver"] is None
    assert driver_trip["pickup_address"] == "Kundens gate 5"  # customer's receipt data

    payment = fake_db.payment_transactions.docs[0]
    assert payment["user_id"] == out["anonymized_trip_owner"] and payment["amount"] == 249
    assert "client_secret" not in payment
    upload = fake_db.uploaded_files.docs[0]
    assert upload["is_deleted"] is True and deleted_paths == ["driver-docs/licence.pdf"]
    assert fake_db.safety_events.docs[0]["phone"] is None
    assert fake_db.support_tickets.docs[0]["body"] == "[slettet]"
    assert fake_db.trip_messages.docs[0]["text"] == "[slettet]"


def test_gdpr_delete_rejected_without_reauth(fake_db):
    uid = str(ObjectId())
    user = _user_doc()
    user["_id"] = ObjectId(uid)
    fake_db.users.docs.append(user)
    body = server.GdprDeleteRequest(confirmation="SLETT")  # no password, no fresh session
    with pytest.raises(Exception) as exc:
        asyncio.run(server.gdpr_delete(
            body, _request(), current={"id": uid, "role": "user"}, response=None))
    assert exc.value.status_code == 401
    assert len(fake_db.users.docs) == 1


# ---------------------------------------------------------------- H6 AI
def test_ai_session_id_bound_to_user():
    a = server._bound_ai_session_id("user-a", "shared-client-id")
    b = server._bound_ai_session_id("user-b", "shared-client-id")
    assert a != b
    assert a == server._bound_ai_session_id("user-a", "shared-client-id")
    assert server._bound_ai_session_id("user-a", None) != a


def test_ai_history_only_returns_own_messages(fake_db):
    sid_a = server._bound_ai_session_id("user-a", "s1")
    fake_db.chat_messages.docs.append(
        {"_id": ObjectId(), "user_id": "user-a", "session_id": sid_a, "content": "min"})
    fake_db.chat_messages.docs.append(
        {"_id": ObjectId(), "user_id": "user-b", "session_id": "s1", "content": "andres"})
    out = asyncio.run(server.ai_history(session_id="s1", current={"id": "user-a"}))
    assert [m["content"] for m in out["messages"]] == ["min"]
    # User B asking for the same client id only ever sees B's own rows.
    out_b = asyncio.run(server.ai_history(session_id="s1", current={"id": "user-b"}))
    assert [m["content"] for m in out_b["messages"]] == ["andres"]


def test_rate_limit_subject_buckets_are_per_user(fake_db):
    async def run():
        req = _request()
        for _ in range(3):
            await server._enforce_rate_limit(req, "ai-chat-user", 3, 60, subject="user:a")
        with pytest.raises(Exception) as exc:
            await server._enforce_rate_limit(req, "ai-chat-user", 3, 60, subject="user:a")
        assert exc.value.status_code == 429
        # Another user from the same IP has an independent bucket.
        await server._enforce_rate_limit(req, "ai-chat-user", 3, 60, subject="user:b")
        # IP bucket (legacy callers) is unaffected by subject buckets.
        await server._enforce_rate_limit(req, "ai-chat", 3, 60)

    asyncio.run(run())


def test_translate_cache_hash_keyed_and_legacy_plaintext_ignored(fake_db, monkeypatch):
    key = server._translation_cache_key("hemmelig melding", "en")
    assert "hemmelig" not in str(key) and key["target"] == "en"
    assert server.TRANSLATION_CACHE_TTL_DAYS == 7

    # Legacy plaintext cache doc must never be served.
    fake_db.translation_cache.docs.append({
        "_id": ObjectId(), "text": "hemmelig melding", "target": "en",
        "translation": "gammel oversettelse",
        "created_at": "2999-01-01T00:00:00+00:00",
    })

    async def fake_llm(text, lang_name):
        return "secret message"

    monkeypatch.setattr(server, "_translate_via_llm", fake_llm)
    body = server.TranslateRequest(text="hemmelig melding", target_lang="en")
    out = asyncio.run(server.ai_translate(body, _request(), current={"id": "user-a"}))
    assert out == {"translation": "secret message", "cached": False, "target_lang": "en"}
    stored = [d for d in fake_db.translation_cache.docs if "text_hash" in d]
    assert len(stored) == 1 and "text" not in stored[0]


# ---------------------------------------------------------------- H10 Google
@pytest.mark.parametrize("env", ["development", "staging", "production"])
def test_emergent_google_unverified_email_rejected_everywhere(env):
    with pytest.raises(Exception) as exc:
        server._emergent_google_identity(
            {"email": "a@example.no", "email_verified": False, "sub": "s1"}, env)
    assert exc.value.status_code == 401


@pytest.mark.parametrize("env", ["staging", "production"])
def test_emergent_google_missing_verified_or_sub_fails_closed(env):
    with pytest.raises(Exception):
        server._emergent_google_identity({"email": "a@example.no", "sub": "s1"}, env)
    with pytest.raises(Exception):
        server._emergent_google_identity(
            {"email": "a@example.no", "email_verified": True}, env)


def test_emergent_google_identity_accepts_verified_with_sub():
    email, name, sub = server._emergent_google_identity(
        {"email": " A@Example.no ", "name": "A", "email_verified": "true", "id": 123},
        "production")
    assert (email, name, sub) == ("a@example.no", "A", "123")
    # Development tolerates a payload without verified/sub (no real accounts).
    assert server._emergent_google_identity({"email": "a@example.no"}, "development")[2] is None


def test_emergent_google_session_410_in_production_when_pkce_configured(monkeypatch):
    monkeypatch.setattr(server, "APP_ENV", "production")
    monkeypatch.setattr(server, "google_oauth_configured", lambda: True)
    with pytest.raises(Exception) as exc:
        asyncio.run(server.google_session(
            server.GoogleSessionRequest(session_id="x"), _request(), response=None))
    assert exc.value.status_code == 410


# ---------------------------------------------------------------- H8 (verify)
def test_trusted_checkout_origin_rejects_foreign_origin(monkeypatch):
    monkeypatch.delenv("KJAPP_CHECKOUT_ALLOWED_ORIGINS", raising=False)
    monkeypatch.delenv("KJAPP_PUBLIC_WEB_ORIGIN", raising=False)
    assert server._trusted_checkout_origin("https://evil.example") == "https://snarapp.no"
