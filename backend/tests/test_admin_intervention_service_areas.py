"""Manual trip intervention hardening + polygon service areas.

Unit tests with an in-memory fake Mongo (same pattern as
test_p1_security_part_b.py, extended with $push/$addToSet/$not): no live DB
or network required.
"""

import asyncio
import copy
import math
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest
from bson import ObjectId
from fastapi import HTTPException

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "kjapp_test")
os.environ.setdefault("JWT_SECRET", "unit-test-secret-that-is-long-enough-for-hs256")
os.environ.setdefault("APP_ENV", "development")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402
from service_areas import normalize_polygon, point_in_polygon  # noqa: E402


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
                if op == "$not" and isinstance(operand, dict) and "$regex" in operand:
                    if isinstance(value, str) and re.search(operand["$regex"], value):
                        return False
        elif doc.get(key) != cond:
            return False
    return True


class _Result:
    def __init__(self, modified=0, matched=None, deleted=0, inserted_id=None):
        self.modified_count = modified
        self.matched_count = modified if matched is None else matched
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

    async def count_documents(self, filt=None):
        return sum(1 for d in self.docs if _matches(d, filt))

    async def insert_one(self, doc):
        doc = copy.deepcopy(doc)
        doc.setdefault("_id", ObjectId())
        self.docs.append(doc)
        return _Result(inserted_id=doc["_id"])

    def _apply(self, doc, update):
        for key, value in (update.get("$set") or {}).items():
            doc[key] = copy.deepcopy(value)
        for key in (update.get("$unset") or {}):
            doc.pop(key, None)
        for key, value in (update.get("$push") or {}).items():
            doc.setdefault(key, []).append(copy.deepcopy(value))
        for key, value in (update.get("$addToSet") or {}).items():
            values = doc.setdefault(key, [])
            if value not in values:
                values.append(value)

    async def update_one(self, filt, update, upsert=False):
        for doc in self.docs:
            if _matches(doc, filt):
                self._apply(doc, update)
                return _Result(modified=1)
        if upsert:
            doc = {k: v for k, v in (filt or {}).items() if not k.startswith("$")}
            for key, value in (update.get("$setOnInsert") or {}).items():
                doc[key] = value
            self._apply(doc, update)
            doc.setdefault("_id", (filt or {}).get("_id", ObjectId()))
            self.docs.append(doc)
            return _Result(modified=1)
        return _Result()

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


ADMIN = {"id": str(ObjectId()), "email": "admin@example.no", "role": "admin"}
SUPERADMIN = {"id": str(ObjectId()), "email": "super@example.no", "role": "superadmin"}
OSLO_SQUARE = [[10.70, 59.88], [10.82, 59.88], [10.82, 59.95], [10.70, 59.95]]


@pytest.fixture
def env(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(server, "db", db)
    calls = {"push": [], "offer": [], "release": []}

    async def fake_push(user_id, title, body, url="/app", tag=None, **kw):
        calls["push"].append({"user_id": user_id, "tag": tag})

    async def fake_offer(trip):
        calls["offer"].append(trip["trip_id"])

    class FakeReservations:
        async def release(self, trip):
            calls["release"].append(trip["trip_id"])

    monkeypatch.setattr(server, "send_push_to_user", fake_push)
    monkeypatch.setattr(server, "offer_trip_to_next_driver", fake_offer)
    monkeypatch.setattr(server, "ride_reservations", FakeReservations())
    return db, calls


def run(coro):
    return asyncio.run(coro)


def seed_trip(db, status="driver_on_way", driver=True, **extra):
    driver_id = str(ObjectId()) if driver else None
    trip = {
        "_id": ObjectId(), "trip_id": "trip-1", "user_id": str(ObjectId()),
        "driver_id": driver_id, "status": status, "price": 249,
        "pickup_address": "Storgata 1", "dropoff_address": "Parkveien 2",
        "created_at": "2026-01-01T00:00:00+00:00",
        "search_started_at": "2026-01-01T00:00:00+00:00",
        "search_deadline_at": "2026-01-01T00:01:00+00:00",
        **extra,
    }
    db.trips.docs.append(trip)
    if driver:
        db.users.docs.append({"_id": ObjectId(driver_id), "role": "driver",
                              "active_trip_id": "trip-1", "active_trip_locked_at": "x"})
    return trip


def intervene(action, reason="Fastlåst tur, kunden venter", current=ADMIN, **kw):
    body = server.TripInterventionRequest(action=action, reason=reason, **kw)
    return run(server.admin_trip_intervene("trip-1", body, current=current))


# ------------------------------------------------------------- polygon units
def test_normalize_closes_ring_and_drops_duplicates():
    ring = normalize_polygon(OSLO_SQUARE + [OSLO_SQUARE[-1], OSLO_SQUARE[0]])
    assert ring[0] == ring[-1] and len(ring) == 5
    assert ring[0] == [10.70, 59.88]


def test_normalize_accepts_geojson_polygon_and_feature():
    geo = {"type": "Polygon", "coordinates": [OSLO_SQUARE]}
    assert normalize_polygon(geo)[0] == [10.70, 59.88]
    feature = {"type": "Feature", "geometry": geo, "properties": {}}
    assert normalize_polygon(feature)[-1] == [10.70, 59.88]
    with pytest.raises(ValueError):
        normalize_polygon({"type": "Polygon", "coordinates": [OSLO_SQUARE, OSLO_SQUARE]})


@pytest.mark.parametrize("raw", [
    [[10.7, 59.9], [10.8, 59.9]],                                  # < 3 unique
    [[10.7, 59.9], [10.7, 59.9], [10.8, 59.9]],                    # duplicates
    [[10.7, 59.9], [10.8, 59.9], [10.9, 59.9]],                    # collinear, area 0
    [[181.0, 59.9], [10.8, 59.9], [10.8, 60.0]],                   # lng out of range
    [[10.7, 91.0], [10.8, 59.9], [10.8, 60.0]],                    # lat out of range
    [[10.7, math.nan], [10.8, 59.9], [10.8, 60.0]],                # non-finite
    [["10.7", 59.9], [10.8, 59.9], [10.8, 60.0]],                  # non-number
    [[True, 59.9], [10.8, 59.9], [10.8, 60.0]],                    # bool is not a coordinate
    "not-a-polygon",
    [[10.7], [10.8, 59.9], [10.8, 60.0]],                          # malformed point
])
def test_normalize_rejects_invalid(raw):
    with pytest.raises(ValueError):
        normalize_polygon(raw)


def test_normalize_rejects_too_many_points():
    ring = [[10.0 + i * 0.001, 59.0 + (i % 2) * 0.01] for i in range(501)]
    with pytest.raises(ValueError):
        normalize_polygon(ring)


def test_point_in_polygon_inside_outside_edge_vertex():
    ring = normalize_polygon(OSLO_SQUARE)
    assert point_in_polygon(10.76, 59.91, ring) is True       # inside (Oslo centre-ish)
    assert point_in_polygon(5.32, 60.39, ring) is False       # Bergen: outside
    assert point_in_polygon(10.70, 59.91, ring) is True       # on edge = inside
    assert point_in_polygon(10.82, 59.95, ring) is True       # on vertex = inside
    assert point_in_polygon(10.76, 59.91, OSLO_SQUARE) is True  # unclosed ring ok
    assert point_in_polygon(10.76, 59.91, None) is False      # malformed stored doc
    assert point_in_polygon(10.76, 59.91, [[1, 2]]) is False


def test_point_in_polygon_concave():
    # L-shape: notch in the upper-right quadrant is outside.
    ring = normalize_polygon([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]])
    assert point_in_polygon(0.5, 1.5, ring) is True
    assert point_in_polygon(1.5, 0.5, ring) is True
    assert point_in_polygon(1.5, 1.5, ring) is False


# -------------------------------------------------------------- intervention
def test_cancel_driver_on_way_releases_lock_reservation_and_audits(env):
    db, calls = env
    trip = seed_trip(db)
    out = intervene("cancel_active")
    assert out["status"] == "cancelled" and out["requires_manual_settlement"] is False
    stored = db.trips.docs[0]
    assert stored["status"] == "cancelled" and stored["cancelled_by"] == "admin"
    assert stored["operator_interventions"][0]["action"] == "cancel_active"
    assert "active_trip_id" not in db.users.docs[0]           # driver lock freed
    assert calls["release"] == ["trip-1"]                     # card hold released
    assert {p["tag"] for p in calls["push"]} == {"trip_operator_cancelled"}
    assert {p["user_id"] for p in calls["push"]} == {trip["user_id"], trip["driver_id"]}
    audit = db.audit_events.docs[-1]
    assert audit["action"] == "trip.operator_cancel" and audit["reason"]


def test_cancel_searching_without_driver(env):
    db, calls = env
    seed_trip(db, status="searching", driver=False)
    assert intervene("cancel_active")["status"] == "cancelled"
    assert calls["release"] == ["trip-1"]


@pytest.mark.parametrize("status", ["completed", "arrived", "cancelled", "rated"])
def test_cancel_invalid_transition_409(env, status):
    db, _ = env
    seed_trip(db, status=status)
    with pytest.raises(HTTPException) as exc:
        intervene("cancel_active")
    assert exc.value.status_code == 409
    assert db.trips.docs[0]["status"] == status


def test_cancel_in_trip_requires_superadmin(env):
    db, calls = env
    seed_trip(db, status="in_trip")
    with pytest.raises(HTTPException) as exc:
        intervene("cancel_active", current=ADMIN)
    assert exc.value.status_code == 403
    assert db.trips.docs[0]["status"] == "in_trip"

    out = intervene("cancel_active", current=SUPERADMIN)
    assert out["requires_manual_settlement"] is True
    assert calls["release"] == []  # in_trip: manual settlement, no auto-release
    assert "active_trip_id" not in db.users.docs[0]


def test_intervene_reason_must_have_content(env):
    db, _ = env
    seed_trip(db)
    with pytest.raises(HTTPException) as exc:
        intervene("cancel_active", reason="   ")
    assert exc.value.status_code == 422
    with pytest.raises(Exception):  # pydantic min_length on the raw string
        server.TripInterventionRequest(action="cancel_active", reason="ab")


def test_cancel_race_loses_with_409(env, monkeypatch):
    db, _ = env
    seed_trip(db, status="in_trip")
    stale = copy.deepcopy(db.trips.docs[0])
    stale["status"] = "driver_on_way"  # read saw driver_on_way, then trip started

    async def stale_find_one(filt=None, projection=None, sort=None):
        return copy.deepcopy(stale)

    monkeypatch.setattr(db.trips, "find_one", stale_find_one)
    with pytest.raises(HTTPException) as exc:
        intervene("cancel_active")
    assert exc.value.status_code == 409
    assert db.trips.docs[0]["status"] == "in_trip"


def test_release_driver_restarts_search_with_fresh_deadline(env):
    db, calls = env
    trip = seed_trip(db, status="at_pickup")
    old_driver_id = trip["driver_id"]
    out = intervene("release_driver")
    assert out["status"] == "searching"
    stored = db.trips.docs[0]
    assert stored["status"] == "searching" and "driver_id" not in stored
    assert old_driver_id in stored["offer_history"]
    deadline = datetime.fromisoformat(stored["search_deadline_at"])
    assert deadline > datetime.now(timezone.utc)              # not the expired 2026-01-01 one
    assert stored["search_state"] == "searching" and stored["search_attempt"] == 1
    assert "active_trip_id" not in db.users.docs[0]
    assert calls["offer"] == ["trip-1"]
    assert {p["tag"] for p in calls["push"]} == {"trip_released", "trip_reassigning"}
    assert db.audit_events.docs[-1]["action"] == "trip.release_driver"


@pytest.mark.parametrize("status,driver", [("in_trip", True), ("searching", False),
                                           ("completed", True), ("booking", False)])
def test_release_invalid_transition_409(env, status, driver):
    db, _ = env
    seed_trip(db, status=status, driver=driver)
    with pytest.raises(HTTPException) as exc:
        intervene("release_driver")
    assert exc.value.status_code == 409


# -------------------------------------------------------------- service areas
def test_service_area_crud_and_audit(env):
    db, _ = env
    created = run(server.admin_create_service_area(
        server.ServiceAreaCreate(name="Oslo sentrum", polygon=OSLO_SQUARE), current=ADMIN))
    assert created["polygon"][0] == created["polygon"][-1]    # closed ring stored
    assert created["active"] is True and created["created_by"] == ADMIN["id"]

    listed = run(server.admin_list_service_areas(current=ADMIN))
    assert listed["total"] == 1 and listed["enforced"] is False

    patched = run(server.admin_update_service_area(
        created["id"], server.ServiceAreaPatch(active=False), current=ADMIN))
    assert patched["active"] is False and patched["updated_by"] == ADMIN["id"]

    assert run(server.admin_delete_service_area(created["id"], current=ADMIN)) == {"ok": True}
    assert db.service_areas.docs == []
    actions = [a["action"] for a in db.audit_events.docs]
    assert actions == ["service_area.create", "service_area.update", "service_area.delete"]


def test_service_area_validation_and_404(env):
    db, _ = env
    with pytest.raises(HTTPException) as exc:
        run(server.admin_create_service_area(
            server.ServiceAreaCreate(name="Bad", polygon=[[10.7, 59.9], [10.8, 59.9]]),
            current=ADMIN))
    assert exc.value.status_code == 422
    with pytest.raises(HTTPException) as exc:
        run(server.admin_update_service_area(
            "not-an-id", server.ServiceAreaPatch(active=True), current=ADMIN))
    assert exc.value.status_code == 404
    with pytest.raises(HTTPException) as exc:
        run(server.admin_delete_service_area(str(ObjectId()), current=ADMIN))
    assert exc.value.status_code == 404


def seed_area(db, active=True):
    db.service_areas.docs.append({
        "_id": ObjectId(), "name": "Oslo", "polygon": normalize_polygon(OSLO_SQUARE),
        "active": active, "created_by": ADMIN["id"], "created_at": "2026-01-01T00:00:00+00:00",
    })


def require_pickup(lat, lng, features):
    return run(server._require_pickup_in_service_area(lat, lng, features))


def test_enforcement_flag_off_is_noop(env):
    db, _ = env
    seed_area(db)
    require_pickup(60.39, 5.32, {"service_areas_enforced": False})  # Bergen, flag off
    require_pickup(60.39, 5.32, {})                                 # default off


def test_enforcement_on_without_active_areas_is_noop(env):
    db, _ = env
    require_pickup(60.39, 5.32, {"service_areas_enforced": True})   # no areas at all
    seed_area(db, active=False)
    require_pickup(60.39, 5.32, {"service_areas_enforced": True})   # only inactive


def test_enforcement_on_rejects_outside_allows_inside_and_edge(env):
    db, _ = env
    seed_area(db)
    on = {"service_areas_enforced": True}
    require_pickup(59.91, 10.76, on)        # inside
    require_pickup(59.91, 10.70, on)        # on edge = inside
    with pytest.raises(HTTPException) as exc:
        require_pickup(60.39, 5.32, on)     # Bergen: outside
    assert exc.value.status_code == 422


def test_enforcement_reads_platform_settings(env):
    db, _ = env
    seed_area(db)
    db.platform_settings.docs.append(
        {"_id": "singleton", "features": {"service_areas_enforced": True}})
    with pytest.raises(HTTPException) as exc:
        run(server._require_pickup_in_service_area(60.39, 5.32))
    assert exc.value.status_code == 422


def test_estimate_hook_rejects_outside_when_enforced(env, monkeypatch):
    db, _ = env
    seed_area(db)
    db.platform_settings.docs.append(
        {"_id": "singleton", "features": {"service_areas_enforced": True}})
    body = server.EstimateRequest(pickup_lat=60.39, pickup_lng=5.32,
                                  dropoff_lat=60.40, dropoff_lng=5.33)
    with pytest.raises(HTTPException) as exc:
        run(server.trip_estimate(body))
    assert exc.value.status_code == 422


def test_estimate_unchanged_when_flag_off(env, monkeypatch):
    db, _ = env
    seed_area(db)  # area exists but flag defaults off

    async def no_route(points):
        return None

    monkeypatch.setattr(server, "osrm_route_points", no_route)
    body = server.EstimateRequest(pickup_lat=60.39, pickup_lng=5.32,
                                  dropoff_lat=60.40, dropoff_lng=5.33)
    out = run(server.trip_estimate(body))
    assert out["options"] and out["distance_km"] > 0


def test_feature_flag_default_off_and_superadmin_toggle(env):
    db, _ = env
    assert server.DEFAULT_PLATFORM_SETTINGS["features"]["service_areas_enforced"] is False
    out = run(server.admin_update_settings(
        server.PlatformSettingsUpdate(features={"service_areas_enforced": True}),
        current=SUPERADMIN))
    assert out == {"ok": True}
    stored = db.platform_settings.docs[0]
    assert stored["features"]["service_areas_enforced"] is True
    assert db.audit_events.docs[-1]["action"] == "settings.update"
