"""SNAR Assist: isolated, QA-only SMS outbox pilot.

No network requests, no phone numbers, no production writes. Call only after an
authoritative transition has committed, using a stable server-generated event ID.
"""
import hashlib
import os
from datetime import datetime, timedelta, timezone
from types import MappingProxyType

SMS_TEMPLATES = MappingProxyType({
    "driver_at_pickup": "SNAR: Sjåføren er fremme ved hentestedet. Åpne SNAR-appen for detaljer.",
    "trip_cancelled_by_driver": "SNAR: Turen er avbrutt. Åpne SNAR-appen for å se status og få hjelp.",
    "payment_failed": "SNAR: Vi kunne ikke fullføre betalingen. Åpne SNAR-appen for å se betalingsstatus.",
})


def qa_dry_run_enabled(env=None):
    env = os.environ if env is None else env
    return (
        env.get("APP_ENV", "").strip().lower() == "qa"
        and env.get("QA_SNAR_ASSIST_SMS_DRY_RUN", "").strip().lower() == "true"
    )


def plan_sms(event, event_id, user_id):
    """Return an internal outbox record, or None for unsupported events.

    event_id must identify one committed transition, not simply an entire ride.
    Do not accept event IDs, recipients or message bodies from clients.
    """
    if event not in SMS_TEMPLATES:
        return None
    for value in (event_id, user_id):
        if not isinstance(value, str) or not value.strip() or len(value) > 200:
            raise ValueError("Invalid internal notification identifier")
    digest = hashlib.sha256(
        repr((event, event_id, user_id)).encode("utf-8")
    ).hexdigest()
    return {
        "_id": "sms:" + digest,
        "event": event,
        "event_id": event_id,
        "user_id": user_id,
        "body": SMS_TEMPLATES[event],
        "channel": "sms",
        "status": "dry_run",
        "created_at": datetime.now(timezone.utc),
    }


async def enqueue_dry_run(collection, event, event_id, user_id, *, env=None):
    """Idempotently record a proposed notification in a dedicated QA collection.

    The caller must inject a QA-only collection; this function cannot verify its
    database connection. No sender may consume dry_run records.
    """
    if not qa_dry_run_enabled(env):
        return None
    record = plan_sms(event, event_id, user_id)
    if record is None:
        return None
    key = record.pop("_id")
    record["expire_at"] = record["created_at"] + timedelta(days=30)
    await collection.update_one(
        {"_id": key},
        {"$setOnInsert": record},
        upsert=True,
    )
    return key
