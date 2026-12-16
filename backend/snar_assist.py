"""Shared case policy and isolated notification delivery for SNAR Assist."""
import asyncio
import logging
import os
from datetime import datetime, timedelta, timezone

import httpx
from bson import ObjectId
from pymongo import ReturnDocument

from resend_email import send_resend_email
from snar_assist_sms import enqueue_dry_run, plan_sms, qa_dry_run_enabled

APP_SOURCES = ("customer_app", "driver_app")
TOPICS = {
    "review": "Personlig oppfølging", "general": "Generell henvendelse", "lost_item": "Gjenglemt eiendel",
    "complaint": "Klage", "refund": "Refusjonsforespørsel",
    "safety": "Sikkerhetshendelse", "dispatch": "Kontakt driftssentralen",
    "active_trip": "Aktivt oppdrag", "payout": "Betaling og oppgjør",
    "navigation": "GPS og navigasjon", "documents": "Dokumenter og konto",
}
OPEN = ("open", "in_progress", "waiting_for_user")
GENERIC = "Åpne SNAR for å se detaljer."


def now():
    return datetime.now(timezone.utc)


def case_view(ticket):
    """Allowlist the mobile response, including history from older cases."""
    return {
        "id": str(ticket["_id"]),
        **{key: ticket.get(key) for key in (
            "subject", "category", "status", "trip_id", "created_at", "body",
        )},
        "messages": [
            {key: entry.get(key) for key in ("id", "role", "text", "at")}
            for entry in ticket.get("messages", [])
            if entry.get("role") in {"support", "user"}
        ],
    }


def delivery_mode():
    env = os.getenv("APP_ENV", "").strip().lower()
    if env == "qa" and qa_dry_run_enabled():
        return "dry_run"
    if env == "production" and os.getenv("SNAR_ASSIST_LIVE_DELIVERY") == "true":
        return "live"
    return "off"


async def enqueue(db, key, channel, recipient, title, body, *, ticket_id=None, critical_at=None, url="/app"):
    mode = delivery_mode()
    if mode == "off" or not recipient:
        return
    collection = db.snar_assist_outbox
    await collection.update_one({"_id": key}, {"$setOnInsert": {
        "status": "dry_run" if mode == "dry_run" else "pending", "channel": channel,
        "recipient": f"qa-test-{channel}" if mode == "dry_run" else recipient,
        "title": title, "body": body, "url": url, "ticket_id": ticket_id, "critical_at": critical_at,
        "created_at": now(), "next_attempt_at": now(), "expire_at": now() + timedelta(days=30),
    }}, upsert=True)


async def trip_sms(db, event, event_id, user_id):
    try:
        mode = delivery_mode()
        if mode == "dry_run":
            await enqueue_dry_run(db.snar_assist_outbox, event, event_id, "qa-test-sms")
        elif mode == "live":
            record = plan_sms(event, event_id, user_id)
            if record:
                await enqueue(db, record["_id"], "sms", user_id, "SNAR", record["body"])
    except Exception as exc:
        logging.warning("SNAR Assist trip outbox write failed (%s)", type(exc).__name__)


async def queue_case(db, ticket, step):
    ticket_id = str(ticket["_id"])
    settings = await db.snar_assist_settings.find_one({"_id": "on_call"}) or {}
    if step == "intake":
        recipients = [(settings.get("follow_up_id"), "email")]
        if ticket.get("priority") == "kritisk" and not ticket.get("acknowledged_at"):
            recipients.extend((settings.get("primary_id"), channel) for channel in ("sms", "push"))
    else:
        recipients = [(settings.get("backup_id"), channel) for channel in ("sms", "push")]
    if delivery_mode() == "dry_run":
        recipients = [(recipient or "qa-test", channel) for recipient, channel in recipients]
    for recipient, channel in recipients:
        critical_at = ticket.get("assist_critical_at") if channel != "email" else None
        suffix = f":{critical_at}" if critical_at else ""
        await enqueue(db, f"case:{ticket_id}:{step}:{channel}{suffix}", channel, recipient,
                      "SNAR – sak krever oppfølging", GENERIC, ticket_id=ticket_id,
                      critical_at=critical_at, url="/support")


async def send_sms(user, message):
    phone = user.get("phone_e164") or user.get("phone")
    sid = os.getenv("TWILIO_ACCOUNT_SID")
    token = os.getenv("TWILIO_AUTH_TOKEN")
    sender = os.getenv("TWILIO_FROM_NUMBER") or os.getenv("TWILIO_PHONE_NUMBER")
    if not (phone and sid and token and sender):
        raise ValueError("SMS configuration or recipient unavailable")
    async with httpx.AsyncClient(timeout=12) as client:
        result = await client.post(
            f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
            auth=(sid, token), data={"To": phone, "From": sender, "Body": message},
        )
        result.raise_for_status()
        payload = result.json()
        if not payload.get("sid") or payload.get("status") in {"failed", "undelivered"}:
            raise RuntimeError("SMS submission rejected")
        return payload["sid"]


async def reconcile(db, push):
    mode = delivery_mode()
    if mode == "off":
        return
    tickets = db.support_tickets
    async for ticket in tickets.find({
        "assist_intake_pending": True,
    }).sort("created_at", 1).limit(100):
        await queue_case(db, ticket, "intake")
        await tickets.update_one({"_id": ticket["_id"], "assist_critical_at": ticket.get("assist_critical_at")},
                                 {"$unset": {"assist_intake_pending": ""}})

    async for ticket in tickets.find({
        "source": {"$in": list(APP_SOURCES)}, "messages.notify": True,
    }).limit(100):
        for message in ticket.get("messages", []):
            if not message.get("notify"):
                continue
            url = "/driver-support-cases" if ticket["source"] == "driver_app" else "/support-cases"
            await enqueue(db, f"reply:{ticket['_id']}:{message['id']}", "push", ticket["created_by"],
                          "SNAR – nytt svar", GENERIC, url=f"{url}?caseId={ticket['_id']}")
            await tickets.update_one({"_id": ticket["_id"], "messages.id": message["id"]},
                                     {"$unset": {"messages.$.notify": ""}})

    threshold = (now() - timedelta(minutes=5)).isoformat()
    async for ticket in tickets.find({
        "priority": "kritisk", "status": {"$in": list(OPEN)}, "acknowledged_at": None,
        "escalated_at": None, "assist_critical_at": {"$lte": threshold},
    }).limit(100):
        await queue_case(db, ticket, "backup")
        await tickets.update_one({"_id": ticket["_id"], "acknowledged_at": None,
                                  "assist_critical_at": ticket["assist_critical_at"]},
                                 {"$set": {"escalated_at": now().isoformat()}})
    if mode != "live":
        return

    outbox = db.snar_assist_outbox
    await outbox.update_many({"status": "sending", "started_at": {"$lt": now() - timedelta(minutes=5)}},
                             {"$set": {"status": "unknown", "finished_at": now()}})
    for _ in range(25):
        job = await outbox.find_one_and_update(
            {"status": "pending", "next_attempt_at": {"$lte": now()}},
            {"$set": {"status": "sending", "started_at": now()}},
            sort=[("created_at", 1)], return_document=ReturnDocument.AFTER,
        )
        if not job:
            return
        details = {"finished_at": now()}
        try:
            # Drop queued critical alerts after acknowledgement or closure.
            if job["ticket_id"] and job["channel"] in {"sms", "push"}:
                case = await tickets.find_one({"_id": ObjectId(job["ticket_id"])})
                if (not case or case.get("acknowledged_at") or case.get("status") not in OPEN
                        or case.get("priority") != "kritisk" or case.get("assist_critical_at") != job.get("critical_at")):
                    await outbox.update_one({"_id": job["_id"]}, {"$set": dict(details, status="suppressed")})
                    continue
            if job["channel"] == "push":
                await asyncio.wait_for(push(job["recipient"], job["title"], job["body"],
                                            job["url"], "support_reply"), timeout=45)
                details["status"] = "submitted_unverified"
            else:
                user = await db.users.find_one({"_id": ObjectId(job["recipient"])})
                if not user or user.get("active") is False or user.get("disabled") or user.get("deleted_at"):
                    raise ValueError("Recipient unavailable")
                if job["channel"] == "sms":
                    details["provider_id"] = await send_sms(user, job["body"])
                elif not user.get("email") or not await asyncio.to_thread(
                    send_resend_email, user["email"], job["title"], job["body"], idempotency_key=job["_id"],
                ):
                    raise RuntimeError("Email was not confirmed")
                details["status"] = "submitted"
        except Exception as exc:
            # A provider timeout can hide a successful submission. Retain the outcome
            # for review without automatically submitting the message a second time.
            details.update(status="failed_or_unknown", error_type=type(exc).__name__)
        await outbox.update_one({"_id": job["_id"], "status": "sending"}, {"$set": details})


async def worker(db, push):
    while True:
        try:
            await reconcile(db, push)
        except Exception as exc:
            logging.warning("SNAR Assist worker failed (%s)", type(exc).__name__)
        await asyncio.sleep(15)
