"""Admin payout runs + admin-user management (missing backend APIs, part A).

Unit tests with an in-memory fake Mongo: no live DB or network required.
The payout endpoints only register amounts owed / externally executed
payments; they never move money.
"""

import copy
import hashlib
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest
from bson import ObjectId
from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.testclient import TestClient
from pymongo.errors import DuplicateKeyError

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "kjapp_test")
os.environ.setdefault("JWT_SECRET", "unit-test-secret-that-is-long-enough-for-hs256")
os.environ.setdefault("APP_ENV", "development")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from admin_payouts_users import install_admin_payouts_users  # noqa: E402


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
                if op == "$nin" and value in operand:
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
                if op == "$lte" and not (value is not None and value <= operand):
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

    def skip(self, n):
        self._docs = self._docs[n:]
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

    async def count_documents(self, filt=None):
        return sum(1 for d in self.docs if _matches(d, filt))

    async def insert_one(self, doc):
        doc = copy.deepcopy(doc)
        doc.setdefault("_id", ObjectId())
        if any(d.get("_id") == doc["_id"] for d in self.docs):
            raise DuplicateKeyError("duplicate _id")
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
        return _Result()

    async def find_one_and_update(self, filt, update, return_document=None, **kwargs):
        for doc in self.docs:
            if _matches(doc, filt):
                self._apply(doc, update)
                return copy.deepcopy(doc)
        return None

    async def delete_one(self, filt):
        for i, doc in enumerate(self.docs):
            if _matches(doc, filt):
                del self.docs[i]
                return _Result(deleted=1)
        return _Result()

    async def delete_many(self, filt):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not _matches(d, filt)]
        return _Result(deleted=before - len(self.docs))


class FakeDB:
    def __init__(self):
        self._collections = {}

    def __getattr__(self, name):
        return self._collections.setdefault(name, FakeCollection())


# ---------------------------------------------------------------- harness
class Harness:
    def __init__(self):
        self.db = FakeDB()
        self.current = {"id": "super-1", "email": "super@example.no",
                        "role": "superadmin", "permissions": None, "totp_enabled": True}
        self.emails = []
        self.audits = []

        def require_admin():
            if self.current.get("role") not in ("admin", "superadmin"):
                raise HTTPException(403, "Kun for admin")
            return self.current

        def require_superadmin():
            if self.current.get("role") != "superadmin":
                raise HTTPException(403, "Kun for superadmin")
            return self.current

        async def audit(admin, action, entity_type, entity_id, before=None, after=None, reason=None):
            self.audits.append({"admin_id": admin.get("id"), "action": action,
                                "entity_type": entity_type, "entity_id": entity_id,
                                "before": before, "after": after})

        def send_email(to, subject, html, message_type="notifications"):
            self.emails.append({"to": to, "subject": subject, "html": html})
            return True

        api = APIRouter()
        install_admin_payouts_users(
            api, self.db,
            require_admin=require_admin,
            require_superadmin=require_superadmin,
            audit=audit,
            send_email=send_email,
            hash_password=lambda pw: "fake-hash:" + hashlib.sha256(pw.encode()).hexdigest(),
        )
        app = FastAPI()
        app.include_router(api)
        self.client = TestClient(app, raise_server_exceptions=False)

    def as_admin(self, permissions):
        self.current = {"id": "admin-1", "email": "admin@example.no", "role": "admin",
                        "permissions": permissions, "totp_enabled": True}

    def as_superadmin(self, uid="super-1"):
        self.current = {"id": uid, "email": "super@example.no", "role": "superadmin",
                        "permissions": None, "totp_enabled": True}


@pytest.fixture
def h():
    return Harness()


def _trip(trip_id, **extra):
    doc = {"_id": ObjectId(), "trip_id": trip_id, "status": "completed",
           "payment_status": "paid", "price": 1000, "commission_rate": 0.10,
           "created_at": "2026-01-05T10:00:00+00:00",
           "fleet_id": "fleet-1", "driver_id": "driver-1"}
    doc.update(extra)
    return doc


def _seed_trips(h):
    h.db.trips.docs.extend([
        _trip("t1"),                                                    # 1000 -> net 900
        _trip("t2", price=500, refunded_total=100),                     # basis 400 -> net 360
        _trip("t3", payment_provider="cash", payment_flow="cash"),      # cash: excluded
        _trip("t4", payment_status="pending"),                          # unpaid: excluded
        _trip("t5", created_at="2026-02-01T10:00:00+00:00"),           # outside period
        _trip("t6", price=200, fleet_id="fleet-2", driver_id="driver-2"),
    ])


JAN = {"period_start": "2026-01-01", "period_end": "2026-01-31", "scope": "fleet"}


# ---------------------------------------------------------------- payouts
def test_payout_run_aggregates_per_fleet_and_excludes_cash_unpaid(h):
    _seed_trips(h)
    res = h.client.post("/admin/payouts/run", json={**JAN, "idempotency_key": "jan-2026"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["idempotent_replay"] is False
    assert body["totals"] == {"gross": 1600, "commission": 160, "net": 1440,
                              "trips": 3, "payouts": 2}
    by_fleet = {p["fleet_id"]: p for p in body["payouts"]}
    assert by_fleet["fleet-1"]["gross"] == 1400
    assert by_fleet["fleet-1"]["net"] == 1260
    assert by_fleet["fleet-1"]["trips_count"] == 2
    assert by_fleet["fleet-1"]["status"] == "pending"
    assert body["skipped"]["cash"] == 1
    assert len(h.db.fleet_payouts.docs) == 2
    claimed = {t["trip_id"] for t in h.db.trips.docs if t.get("payout_run_id")}
    assert claimed == {"t1", "t2", "t6"}
    assert [a["action"] for a in h.audits] == ["payout.run"]


def test_payout_run_idempotent_replay_and_no_double_claim(h):
    _seed_trips(h)
    first = h.client.post("/admin/payouts/run", json=JAN,
                          headers={"Idempotency-Key": "jan-2026"}).json()
    replay = h.client.post("/admin/payouts/run", json=JAN,
                           headers={"Idempotency-Key": "jan-2026"})
    assert replay.status_code == 200
    assert replay.json()["idempotent_replay"] is True
    assert replay.json()["run_id"] == first["run_id"]
    assert len(h.db.fleet_payouts.docs) == 2

    # A different key for the same period must not pay the trips again:
    # they are already claimed.
    second = h.client.post("/admin/payouts/run",
                           json={**JAN, "idempotency_key": "jan-2026-retry"})
    assert second.status_code == 200
    assert second.json()["totals"]["payouts"] == 0
    assert second.json()["skipped"]["already_in_payout"] >= 3
    assert len(h.db.fleet_payouts.docs) == 2

    # Same key, different parameters -> conflict.
    conflict = h.client.post("/admin/payouts/run",
                             json={**JAN, "period_end": "2026-01-15"},
                             headers={"Idempotency-Key": "jan-2026"})
    assert conflict.status_code == 409


def test_payout_run_default_key_is_period_and_scope(h):
    _seed_trips(h)
    assert h.client.post("/admin/payouts/run", json=JAN).status_code == 200
    replay = h.client.post("/admin/payouts/run", json=JAN)
    assert replay.json()["idempotent_replay"] is True
    assert len(h.db.fleet_payouts.docs) == 2


def test_payout_run_driver_scope(h):
    _seed_trips(h)
    res = h.client.post("/admin/payouts/run", json={
        "period_start": "2026-01-01", "period_end": "2026-01-31", "scope": "driver"})
    assert res.status_code == 200, res.text
    by_driver = {p["driver_id"]: p for p in res.json()["payouts"]}
    assert by_driver["driver-1"]["net"] == 1260
    assert by_driver["driver-2"]["net"] == 180
    assert len(h.db.driver_payouts.docs) == 2
    assert len(h.db.fleet_payouts.docs) == 0


def test_payout_rbac_requires_finance(h):
    _seed_trips(h)
    h.as_admin(["operations"])
    assert h.client.post("/admin/payouts/run", json=JAN).status_code == 403
    assert h.client.get("/admin/payouts").status_code == 403
    assert h.client.post("/admin/payouts/x/mark-paid",
                         json={"reference": "REF-1"}).status_code == 403
    h.current = {"id": "u1", "role": "user", "permissions": None}
    assert h.client.get("/admin/payouts").status_code == 403
    h.as_admin(["finance"])
    assert h.client.post("/admin/payouts/run", json=JAN).status_code == 200
    assert h.client.get("/admin/payouts").status_code == 200
    # Legacy admin without a permission list keeps full access (existing pattern).
    h.as_admin(None)
    assert h.client.get("/admin/payouts").status_code == 200


def test_mark_paid_atomic_transition_and_reference_required(h):
    _seed_trips(h)
    run = h.client.post("/admin/payouts/run", json=JAN).json()
    payout_id = run["payouts"][0]["id"]

    assert h.client.post(f"/admin/payouts/{payout_id}/mark-paid",
                         json={"reference": "  "}).status_code == 400
    assert h.client.post(f"/admin/payouts/{payout_id}/mark-paid",
                         json={}).status_code == 422
    ok = h.client.post(f"/admin/payouts/{payout_id}/mark-paid",
                       json={"reference": "BANK-2026-001"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["payout"]["status"] == "paid"
    assert ok.json()["payout"]["payment_reference"] == "BANK-2026-001"
    assert ok.json()["payout"]["paid_at"]
    # Second transition is a conflict, not a silent success.
    again = h.client.post(f"/admin/payouts/{payout_id}/mark-paid",
                          json={"reference": "BANK-2026-002"})
    assert again.status_code == 409
    doc = [d for d in h.db.fleet_payouts.docs if str(d["_id"]) == payout_id][0]
    assert doc["payment_reference"] == "BANK-2026-001"
    assert h.client.post("/admin/payouts/nope/mark-paid",
                         json={"reference": "X"}).status_code == 404
    assert "payout.mark_paid" in [a["action"] for a in h.audits]


def test_list_payouts_filters_and_pagination(h):
    _seed_trips(h)
    h.client.post("/admin/payouts/run", json=JAN)
    body = h.client.get("/admin/payouts", params={"scope": "fleet", "page_size": 1}).json()
    assert body["total"] == 2 and len(body["items"]) == 1 and body["total_pages"] == 2
    assert "trip_ids" not in body["items"][0]
    filtered = h.client.get("/admin/payouts", params={"fleet_id": "fleet-2"}).json()
    assert filtered["total"] == 1
    assert h.client.get("/admin/payouts", params={"status": "paid"}).json()["total"] == 0


# ---------------------------------------------------------------- admin users
def test_invite_creates_admin_with_hashed_setup_token_no_plaintext(h):
    res = h.client.post("/admin/users/invite", json={
        "email": "Ny.Admin@Example.no", "full_name": "Ny Admin",
        "role": "admin", "permissions": ["finance", "operations"]})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["email"] == "ny.admin@example.no"
    assert body["permissions"] == ["operations", "finance"]
    assert body["must_reset_password"] is True
    assert body["totp_required"] is True
    assert body["setup_email_sent"] is True

    user = h.db.users.docs[0]
    assert user["role"] == "admin"
    assert user["must_reset_password"] is True
    assert user["totp_enabled"] is False
    assert user["password_hash"].startswith("fake-hash:")

    # The one-time token exists only in the e-mail; DB stores its hash.
    assert len(h.emails) == 1
    match = re.search(r"/reset-password/([A-Za-z0-9_\-]+)", h.emails[0]["html"])
    assert match, h.emails[0]["html"]
    token = match.group(1)
    assert token not in res.text
    assert "password" not in body and "token" not in body
    rec = h.db.password_reset_tokens.docs[0]
    assert rec["token_hash"] == hashlib.sha256(token.encode()).hexdigest()
    assert rec["token_hash"] != token
    assert "token" not in rec
    assert rec["used"] is False
    assert rec["expires_at"] > datetime.now(timezone.utc)
    assert rec["purpose"] == "admin_invite"
    assert [a["action"] for a in h.audits] == ["admin_user.invite"]
    assert token not in str(h.audits)


def test_invite_superadmin_duplicate_and_validation(h):
    res = h.client.post("/admin/users/invite", json={
        "email": "boss@example.no", "full_name": "Boss", "role": "superadmin"})
    assert res.status_code == 200
    assert res.json()["permissions"] is None
    dup = h.client.post("/admin/users/invite", json={
        "email": "boss@example.no", "full_name": "Boss 2"})
    assert dup.status_code == 409
    bad_perm = h.client.post("/admin/users/invite", json={
        "email": "x@example.no", "full_name": "X", "permissions": ["root"]})
    assert bad_perm.status_code == 400
    bad_email = h.client.post("/admin/users/invite", json={
        "email": "not-an-email", "full_name": "X"})
    assert bad_email.status_code == 400
    # Least-privilege default for a plain admin invite.
    plain = h.client.post("/admin/users/invite", json={
        "email": "plain@example.no", "full_name": "Plain"})
    assert plain.json()["permissions"] == ["operations"]


def test_invite_and_patch_are_superadmin_only(h):
    h.as_admin(["system", "finance", "operations"])
    assert h.client.post("/admin/users/invite", json={
        "email": "a@example.no", "full_name": "A"}).status_code == 403
    assert h.client.patch(f"/admin/users/{ObjectId()}",
                          json={"disabled": True}).status_code == 403
    assert h.client.get("/admin/admin-users").status_code == 403


def _seed_admin(h, role="admin", **extra):
    doc = {"_id": ObjectId(), "email": f"{role}-{len(h.db.users.docs)}@example.no",
           "fullName": "Seed", "role": role, "permissions": ["operations"],
           "disabled": False, "totp_enabled": True,
           "password_hash": "secret-hash", "totp_secret": "secret-totp",
           "created_at": "2026-01-01T00:00:00+00:00"}
    doc.update(extra)
    h.db.users.docs.append(doc)
    return doc


def test_list_admin_users_without_secrets(h):
    _seed_admin(h, "superadmin", permissions=None)
    _seed_admin(h, "admin")
    _seed_admin(h, "driver")
    res = h.client.get("/admin/admin-users")
    assert res.status_code == 200
    assert len(res.json()["users"]) == 2
    assert "secret-hash" not in res.text and "secret-totp" not in res.text
    assert "finance" in res.json()["available_permissions"]


def test_patch_role_permissions_disable_reactivate(h):
    actor = _seed_admin(h, "superadmin", permissions=None)
    h.as_superadmin(str(actor["_id"]))
    target = _seed_admin(h, "admin")
    tid = str(target["_id"])

    res = h.client.patch(f"/admin/users/{tid}", json={"permissions": ["finance"]})
    assert res.status_code == 200, res.text
    assert res.json()["user"]["permissions"] == ["finance"]

    res = h.client.patch(f"/admin/users/{tid}", json={"role": "superadmin"})
    assert res.json()["user"]["role"] == "superadmin"
    assert res.json()["user"]["permissions"] is None

    # Demote back (actor is another active superadmin): default permissions.
    res = h.client.patch(f"/admin/users/{tid}", json={"role": "admin"})
    assert res.json()["user"]["role"] == "admin"
    assert res.json()["user"]["permissions"] == ["operations"]

    res = h.client.patch(f"/admin/users/{tid}", json={"disabled": True, "reason": "sluttet"})
    assert res.json()["user"]["disabled"] is True
    stored = [u for u in h.db.users.docs if str(u["_id"]) == tid][0]
    assert stored["tokens_valid_after"] > 0
    res = h.client.patch(f"/admin/users/{tid}", json={"disabled": False})
    assert res.json()["user"]["disabled"] is False
    assert [a["action"] for a in h.audits].count("admin_user.update") == 5


def test_patch_self_guards(h):
    actor = _seed_admin(h, "superadmin", permissions=None)
    _seed_admin(h, "superadmin", permissions=None)
    h.as_superadmin(str(actor["_id"]))
    aid = str(actor["_id"])
    assert h.client.patch(f"/admin/users/{aid}",
                          json={"role": "admin"}).status_code == 403
    assert h.client.patch(f"/admin/users/{aid}",
                          json={"disabled": True}).status_code == 403
    stored = [u for u in h.db.users.docs if str(u["_id"]) == aid][0]
    assert stored["role"] == "superadmin" and stored["disabled"] is False


def test_patch_last_active_superadmin_guard(h):
    # Actor's token says superadmin but the actor row is disabled, so the
    # target is the only *active* superadmin.
    actor = _seed_admin(h, "superadmin", permissions=None, disabled=True)
    target = _seed_admin(h, "superadmin", permissions=None)
    h.as_superadmin(str(actor["_id"]))
    tid = str(target["_id"])
    assert h.client.patch(f"/admin/users/{tid}",
                          json={"role": "admin"}).status_code == 409
    assert h.client.patch(f"/admin/users/{tid}",
                          json={"disabled": True}).status_code == 409
    stored = [u for u in h.db.users.docs if str(u["_id"]) == tid][0]
    assert stored["role"] == "superadmin" and stored["disabled"] is False


def test_patch_non_admin_target_404(h):
    driver = _seed_admin(h, "driver")
    assert h.client.patch(f"/admin/users/{driver['_id']}",
                          json={"disabled": True}).status_code == 404
    assert h.client.patch("/admin/users/not-an-id",
                          json={"disabled": True}).status_code == 400


# ---------------------------------------------------------------- server wiring
def test_server_permission_prefixes_and_routes():
    import server
    from starlette.requests import Request

    def request(path):
        return Request({"type": "http", "method": "POST", "path": path,
                        "headers": [], "client": ("203.0.113.7", 1234)})

    admin_ops = {"id": "a1", "role": "admin", "permissions": ["operations"],
                 "totp_enabled": True}
    with pytest.raises(HTTPException) as exc:
        server.require_admin(request("/api/admin/payouts/run"), current=admin_ops)
    assert exc.value.status_code == 403
    admin_fin = {**admin_ops, "permissions": ["finance"]}
    assert server.require_admin(request("/api/admin/payouts/run"),
                                current=admin_fin) is admin_fin
    # 2FA gate still applies to finance admins without TOTP.
    with pytest.raises(HTTPException) as exc:
        server.require_admin(request("/api/admin/payouts/run"),
                             current={**admin_fin, "totp_enabled": False})
    assert exc.value.status_code == 403

    routes = {(r.path, method) for r in server.app.routes
              for method in (getattr(r, "methods", None) or [])}
    assert ("/api/admin/payouts/run", "POST") in routes
    assert ("/api/admin/payouts/{payout_id}/mark-paid", "POST") in routes
    assert ("/api/admin/payouts", "GET") in routes
    assert ("/api/admin/users/invite", "POST") in routes
    assert ("/api/admin/users/{user_id}", "PATCH") in routes
    assert ("/api/admin/admin-users", "GET") in routes
