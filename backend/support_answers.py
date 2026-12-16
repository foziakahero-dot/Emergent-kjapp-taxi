"""SNAR support policy, provider calls and authenticated case intake."""
import hashlib
import os
import re
from datetime import datetime, timezone

from bson import ObjectId

from snar_assist import TOPICS, delivery_mode
from support_review import routing_fields

import httpx


FAQ = {
    "hvordan fungerer fastpris": "Du ser prisen før du bestiller. Velg bilen du vil reise med for å se hva som er inkludert og hva eventuell ventetid koster.",
    "jeg glemte noe i bilen": "Åpne Turer og finn turen der du glemte noe. Send kundestøtte turreferansen og en kort beskrivelse av det du savner.",
    "endre destinasjon underveis": "Snakk med sjåføren før dere endrer ruten. Kundestøtte kan hjelpe hvis du har spørsmål om prisen etterpå.",
    "refusjon og klage på en tur": "Finn turen under Turer. Send kundestøtte turreferansen og fortell hva som skjedde, så kan de vurdere saken.",
    "how does fixed pricing work": "You can see the fare before you book. Select a car to see what is included and how much waiting time may cost.",
    "i left something in the car": "Open Trips and find the ride where you left the item. Send support the trip reference and a short description of what you lost.",
    "change destination during a trip": "Talk to your driver before changing the route. If you have a question about the final fare, contact support after the trip.",
    "refunds and trip complaints": "Find the ride under Trips. Send support the trip reference and explain what happened so they can review your request.",
}

URGENT = re.compile(
    r"\b(?:nød(?:situasjon)?|akutt fare|ulykk(?:e|en)|påkjørt|truet|trusler|vold(?:elig)?|"
    r"overgrep|voldtekt|voldtok|overfalt|trakasser(?:t|ing)|bortført|skadet|slår meg|bilen brenner|ikke trygg|usikker på om jeg er trygg|emergency|"
    r"accident|assault(?:ed)?|threat(?:ened|s)?|harassment|injured|unsafe)\b",
    re.IGNORECASE,
)
OUT_OF_SCOPE = re.compile(
    r"\b(?:sex|seksuell(?:e)?|seksuelt|pornografi|porno|barn(?:et|a|ene)?|mindreårig(?:e)?|"
    r"lønn|inntekt(?:er|en)?|baksnakk(?:ing|e)?|minor(?:s)?|child(?:ren)?|"
    r"sexual|salary|income|gossip|porn(?:ography)?)\b",
    re.IGNORECASE,
)
CONTACT_VALUES = re.compile(
    r"\b[\w.%+-]+@[\w.-]+\.[A-Z]{2,}\b|https?://\S+|"
    r"\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|"
    r"(?<!\d)\+?(?:\d[ -]?){8,19}(?![ -]?\d)",
    re.IGNORECASE,
)
SECRET_VALUE = re.compile(
    r"\b(?:passord|password|cvc|cvv|otp|engangskode|pin)\s*[:=]\s*\S+",
    re.IGNORECASE,
)
TRIP_STATUS_QUESTION = re.compile(
    r"^\s*(?:status|turstatus)[?.!\s]*$|\b(?:status på (?:turen|min tur)|hvor er (?:sjåføren|bilen)|where is (?:my |the )?driver)\b",
    re.IGNORECASE,
)
TRIP_STATUS = {
    "searching": "Vi leter etter en sjåfør til turen din.",
    "booking": "Vi leter etter en sjåfør til turen din.",
    "driver_on_way": "Sjåføren er på vei til hentestedet.",
    "at_pickup": "Sjåføren er ved hentestedet.",
    "in_trip": "Turen pågår.",
    "arrived": "Turen er registrert som fremme.",
    "completed": "Turen er fullført. Du finner detaljer under Turer.",
    "rated": "Turen er fullført. Du finner detaljer under Turer.",
    "cancelled": "Turen er avbestilt.",
}
SCOPE_REPLY = "Jeg kan hjelpe med bestilling, turer, betaling og bruk av SNAR. Du kan også skrive til kundestøtte."
URGENT_REPLY = "Ved akutt fare, ring 112 direkte. Saken er sendt til SNARs kundestøtte."


def faq_answer(message):
    return FAQ.get(" ".join(message.casefold().split()).rstrip("?.!"))


def redact_message(text):
    return CONTACT_VALUES.sub("[skjult]", SECRET_VALUE.sub("[skjult]", text))


def customer_trip_reply(message, trip):
    if trip and TRIP_STATUS_QUESTION.search(message):
        return TRIP_STATUS.get(trip.get("status"))
    return None


async def create_case(collection, owner, session, text, *, urgent=False, trip_id=None, topic=None):
    safe_text = redact_message(text)
    # Retries or a second tap on the same case in this chat resolve to one admin ticket.
    key = [owner["id"], session, trip_id or "", safe_text]
    if topic:
        key.append(topic)
    ref = ObjectId(hashlib.sha256("\0".join(key).encode()).hexdigest()[:24])
    source = "driver_app" if owner.get("role") == "driver" else "customer_app"
    created = datetime.now(timezone.utc).isoformat()
    routing = await routing_fields(collection.database, topic) if not urgent and topic in {"review", "complaint", "refund", "payout", "dispatch"} else {}
    await collection.update_one(
        {"_id": ref},
        {"$setOnInsert": {
            "subject": TOPICS["safety" if urgent else topic or "general"],
            "category": "safety" if urgent else topic or ("tur" if trip_id else "annet"),
            "priority": "kritisk" if urgent else "høy" if topic == "dispatch" else "normal",
            "status": "open",
            "body": safe_text,
            "created_by": owner["id"],
            "trip_id": trip_id,
            "source": source,
            "created_at": created,
            "assist_intake_pending": delivery_mode() != "off",
            **({"assist_critical_at": created} if urgent else {}),
            "notes": [],
            **routing,
        }},
        upsert=True,
    )
    return str(ref)


def openai_key(environment):
    if environment == "qa":
        if os.getenv("QA_AI_ENABLED") != "true":
            return ""
        return os.getenv("QA_SUPPORT_OPENAI_API_KEY", "").strip()
    if environment == "production":
        return os.getenv("SNAR_SUPPORT_OPENAI_API_KEY", "").strip()
    return ""


def gateway_key(environment):
    if environment == "qa":
        if os.getenv("QA_AI_ENABLED") != "true":
            return ""
        return os.getenv("QA_AI_GATEWAY_API_KEY", "").strip()
    return os.getenv("AI_GATEWAY_API_KEY", "").strip()


async def support_messages(collection, owner, session, message_id, text):
    cursor = collection.find(
        {"user_id": owner, "session_id": session, "_id": {"$lt": message_id}},
        {"role": 1, "content": 1},
    ).sort("_id", -1).limit(8)
    history = [
        {"role": item["role"], "content": redact_message(item["content"][:4000])}
        async for item in cursor
        if item.get("role") in {"assistant", "user"} and isinstance(item.get("content"), str)
        and not URGENT.search(item["content"]) and not OUT_OF_SCOPE.search(item["content"])
    ]
    return [*reversed(history), {"role": "user", "content": redact_message(text)}]


async def openai_reply(key, system, collection, owner, session, message_id, text):
    messages = await support_messages(collection, owner, session, message_id, text)
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(
            "https://api.openai.com/v1/responses",
            headers={"Authorization": f"Bearer {key}"},
            json={
                "model": "gpt-4.1-mini",
                "instructions": system,
                "input": messages,
                "max_output_tokens": 320,
                "store": False,
            },
        )
        response.raise_for_status()
    payload = response.json()
    if payload.get("status") != "completed":
        return ""
    return "\n".join(
        part["text"]
        for item in payload.get("output", []) if item.get("type") == "message" and item.get("role") == "assistant"
        for part in item.get("content", []) if part.get("type") == "output_text" and isinstance(part.get("text"), str)
    ).strip()


async def gateway_reply(key, system, collection, owner, session, message_id, text):
    history = await support_messages(collection, owner, session, message_id, text)
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(
            "https://ai-gateway.vercel.sh/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "openai/gpt-4.1-mini", "messages": [{"role": "system", "content": system}, *history], "max_tokens": 280},
        )
        response.raise_for_status()
        return response.json()["choices"][0]["message"]["content"]


DRIVER_FAQ = {
    "active_trip": ("Åpne Cockpit for å se aktivt oppdrag og neste steg. Kontakt driftssentralen hvis du ikke kan fortsette.",
                    "Open Cockpit for your current ride and next step. Contact dispatch if you cannot continue."),
    "payout": ("Se Inntekt for registrerte oppgjør. Kontakt driftssentralen for spørsmål om provisjon eller avvik i oppgjøret.",
               "Open Earnings to review recorded payouts. Contact dispatch for commission questions or payout discrepancies."),
    "navigation": ("Stopp på et trygt sted før du endrer innstillinger. Sjekk posisjonstilgang og valgt app under Navigasjon.",
                   "Pull over safely before changing settings. Check location access and your selected navigation app."),
    "documents": ("Se Profil → Dokumenter for status. Kontakt driftssentralen ved konto- eller dokumentproblemer.",
                  "Open Profile → Documents for your status. Contact dispatch for account or document issues."),
}
CUSTOMER_FAQ = {
    "fare": (FAQ["hvordan fungerer fastpris"], FAQ["how does fixed pricing work"]),
    "lost_item": (FAQ["jeg glemte noe i bilen"], FAQ["i left something in the car"]),
    "destination": (FAQ["endre destinasjon underveis"], FAQ["change destination during a trip"]),
    "refund": (FAQ["refusjon og klage på en tur"], FAQ["refunds and trip complaints"]),
}
EN_TRIP = {
    "searching": "We are looking for a driver.", "booking": "We are looking for a driver.",
    "driver_on_way": "The driver is on the way to pickup.",
    "at_pickup": "The driver is at pickup.", "in_trip": "The ride is in progress.",
    "arrived": "The ride has reached its destination.", "completed": "The ride is complete.",
    "rated": "The ride is complete.", "cancelled": "The ride was cancelled.",
    "cancelled_by_driver": "The ride was cancelled by the driver.",
}
PAYMENT_QUESTION = re.compile(r"\b(?:betalingsstatus|er turen betalt|betalte jeg|payment status|did i pay|was .* paid)\b", re.I)
PAYMENT = {
    "paid": ("Betalingen er registrert som betalt.", "The payment is recorded as paid."),
    "failed": ("Betalingen er registrert som mislykket.", "The payment is recorded as failed."),
    "requires_action": ("Betalingen krever en handling i appen.", "The payment requires action in the app."),
    "cash_due": ("Kontantbetaling venter på bekreftelse.", "Cash payment is awaiting confirmation."),
    "expired": ("Betalingsforespørselen er utløpt.", "The payment request has expired."),
}


def trip_reply(message, trip, english):
    if trip and PAYMENT_QUESTION.search(message):
        return PAYMENT.get(trip.get("payment_status"), (
            "Betalingen er foreløpig ikke bekreftet. Se turen for oppdatert status.",
            "Payment is awaiting confirmation. Open the ride for current status.",
        ))[english]
    if trip and (TRIP_STATUS_QUESTION.search(message) or message.lower().strip(" ?.!")
                 in {"trip status", "ride status", "status på oppdraget"}):
        return (EN_TRIP if english else TRIP_STATUS).get(trip.get("status"))
    return None


def approved_reply(key, driver, english):
    entries = DRIVER_FAQ if driver else CUSTOMER_FAQ
    return entries.get(key, (
        ("Send spørsmålet til driftssentralen for oppfølging." if driver
         else "Send spørsmålet til kundestøtte for oppfølging."),
        ("Send your question to dispatch for follow-up." if driver
         else "Send your question to customer support for follow-up."),
    ))[english]
