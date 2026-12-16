"""Run directly in a clean checkout with disposable local MongoDB on port 27179.

From backend/: python scripts/check_nearest_dispatch.py
No credentials, external API calls, live users or shared database needed.
"""
import asyncio
import os
import secrets
import sys
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from bson import ObjectId


async def check(server):
    db = server.db
    ids = [ObjectId() for _ in range(4)]
    drivers = list(map(str, ids))
    customer = str(ObjectId())
    fleet = ObjectId()
    parked = ObjectId()
    os.environ.update(
        KJAPP_INTERNAL_RIDE_TEST_ENABLED="true",
        KJAPP_INTERNAL_RIDE_TEST_CUSTOMER_IDS=customer,
        KJAPP_INTERNAL_RIDE_TEST_DRIVER_IDS=",".join(drivers),
    )
    await db.fleets.insert_many([
        {"_id": fleet, "internal_test_fleet": True, "status": "active"},
        {"_id": parked, "internal_test_fleet": True, "status": "suspended"},
    ])
    now = datetime.now(timezone.utc).isoformat()
    # The first inserted driver is farthest. The second has a stale class mirror.
    for i, offset in enumerate([.04, .001, .002, .003]):
        vehicle = ObjectId()
        await db.fleet_vehicles.insert_one({
            "_id": vehicle, "active": True, "assigned_driver_id": drivers[i],
            "fleet_id": str(fleet), "internal_test_vehicle": True,
            "vehicle_type": "premium" if i == 1 else "ai-first",
        })
        await db.users.insert_one({
            "_id": ids[i], "role": "driver", "online": True, "approved": True,
            "fleet_id": str(fleet), "vehicle_id": str(vehicle), "vehicle_type": "ai-first",
            "legal_accepted": True, "legal_version": server.CURRENT_LEGAL_VERSION,
            "last_location_at": now, "last_lat": 59.91 + offset, "last_lng": 10.75,
            "internal_test_account": True, "capabilities": ["child_seat"] if i == 0 else [],
        })

    async def verify(label, expected, *, first=True, category="ai-first", **kw):
        rows = await server._dispatch_candidates(
            59.91, 10.75, customer_id=customer, vehicle_type=category, first_only=first, **kw
        )
        actual = [drivers.index(row["id"]) for row in rows]
        assert actual == expected, (label, actual, expected)
        print("PASS", label)

    with patch.object(server, "_driver_shift_compliance", wraps=server._driver_shift_compliance) as checks:
        await verify("nearest eligible only", [1], category="premium")
        assert checks.await_count == 1
    await verify("canonical vehicle class", [2])
    await verify("sorted full pickup list", [1, 2, 3, 0], first=False, category=None)
    await verify("already offered", [3], exclude_ids={drivers[2]})
    await verify("special equipment", [0], required_capabilities=["child_seat"])
    await verify("no matching equipment", [], required_capabilities=["wheelchair"])
    await db.users.update_one({"_id": ids[2]}, {"$set": {"last_lat": 59.913}})
    tied = await server._dispatch_candidates(59.91, 10.75, customer_id=customer, vehicle_type="ai-first")
    assert {t["id"] for t in tied[:2]} == {drivers[2], drivers[3]}
    print("PASS equal distances")
    await db.trips.insert_one({"driver_id": drivers[2], "status": "in_trip"})
    await verify("active trip", [3])
    await db.trips.update_one({"driver_id": drivers[2]}, {"$set": {
        "status": "arrived", "payment_flow": "cash", "payment_status": "cash_due",
    }})
    await verify("unpaid cash trip", [3])
    await db.users.update_one({"_id": ids[3]}, {"$set": {"fleet_id": str(parked)}})
    await verify("suspended fleet", [0])
    await db.users.update_one({"_id": ids[0]}, {"$set": {"last_location_at": "2000-01-01T00:00:00+00:00"}})
    await verify("stale GPS", [])
    await db.fleet_vehicles.update_one({"assigned_driver_id": drivers[1]}, {"$set": {"internal_test_vehicle": False}})
    await verify("ineligible vehicle", [], category="premium")
    blocked = await db.users.find_one({"_id": ids[1]})
    assert blocked["online"] is False and blocked["compliance_blocked"] is True


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    if not __debug__ or any((base / ".env").exists() for base in (root, *root.parents)):
        raise SystemExit("Run with assertions enabled, in a clean checkout without .env files")
    sys.path.insert(0, str(root))
    os.environ.clear()
    os.environ.update(
        APP_ENV="qa", MONGO_URL="mongodb://127.0.0.1:27179/?directConnection=true",
        DB_NAME="dispatch_qa_" + secrets.token_hex(8), JWT_SECRET=secrets.token_hex(32),
        FRONTEND_URL="https://qa.snar.invalid", STRIPE_SECRET_KEY="sk_test_offline",
        PYTHON_DOTENV_DISABLED="1",
    )
    import server

    try:
        asyncio.run(check(server))
    finally:
        server.client.close()
