"""Authenticated phone-number verification via Twilio Verify (issue #189).

Relationship to ``customer_otp.py``: that module is the *unauthenticated*
customer login/signup flow (``/auth/customer/otp/*``, Twilio-only, gated by
``CUSTOMER_OTP_ENABLED``). This module is the complementary *authenticated*
flow: a signed-in user proves ownership of a phone number so it can be stored
as verified on their account. It reuses the same Twilio Verify service and
the same ``phone``/``phone_e164``/``phone_verified_at`` fields, and adds the
``phone_verified`` boolean. It never mints sessions and never links accounts.

Endpoints (mounted under the ``/api`` router by ``server.py``):

- ``POST /api/auth/phone/send-otp``   (auth) ``{phone}``
  -> ``{ok, challenge_id, phone, expires_in, channel}`` plus ``dev_code``
     only for the internal fallback in development/test (see below).
- ``POST /api/auth/phone/verify-otp`` (auth) ``{phone, code, challenge_id?}``
  -> ``{ok, phone, phone_verified: true, phone_verified_at}``; sets ``phone``,
     ``phone_e164``, ``phone_verified`` and ``phone_verified_at`` on the user.

Environment variables (set real values in the deploy environment, never in
git; QA uses the same names with a ``QA_`` prefix, mirroring customer_otp):

- ``TWILIO_ACCOUNT_SID``        Twilio account SID (basic-auth username).
- ``TWILIO_AUTH_TOKEN``         Twilio auth token (basic-auth password).
- ``TWILIO_VERIFY_SERVICE_SID`` Verify service SID (``VA...``) that sends SMS.

When any ``TWILIO_*`` variable is missing, an internal fallback is used ONLY
in development/test (``APP_ENV`` in development/dev/test/local): a 6-digit
code is generated, stored SHA-256-hashed (salted with the challenge id) with
a 10-minute TTL and at most 5 attempts, compared in constant time, and
returned as ``dev_code`` so local flows can be exercised. The code is never
logged. In staging/qa/production (or an unknown/missing ``APP_ENV``) a
missing Twilio configuration fails closed with 503 and no code is created or
returned. Verification always fails closed on expiry, exhausted attempts,
replay, or a phone/challenge mismatch.
"""
import hashlib
import hmac
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

import httpx
from bson import ObjectId
from bson.errors import InvalidId
from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import DuplicateKeyError

OTP_TTL_SECONDS = 600          # 10 minutes (fallback and advertised expiry)
OTP_MAX_ATTEMPTS = 5
DEV_APP_ENVS = {"development", "dev", "test", "local"}
TWILIO_VERIFY_BASE = "https://verify.twilio.com/v2/Services"


class TwilioVerifyError(Exception):
    """Provider unreachable/rejected; message never contains credentials."""


def normalize_phone(raw, default_country_code="47"):
    """Normalize to E.164, defaulting bare national numbers to Norway (+47).

    Accepts ``91234567``, ``+47 912 34 567``, ``004791234567`` and explicit
    international ``+<country><number>``. Bare digits that are not a valid
    Norwegian subscriber number are rejected rather than guessed.
    Returns ``None`` for anything invalid.
    """
    value = str(raw or "").strip()
    if not re.fullmatch(r"[+\d\s().-]+", value):
        return None
    digits = re.sub(r"\D", "", value)
    if value.startswith("+"):
        candidate = digits
    elif digits.startswith("00"):
        candidate = digits[2:]
    elif len(digits) == 8:                       # Norwegian national number
        candidate = default_country_code + digits
    elif digits.startswith(default_country_code) and len(digits) == len(default_country_code) + 8:
        candidate = digits
    else:
        return None
    if not re.fullmatch(r"[1-9]\d{6,14}", candidate):
        return None
    if candidate.startswith("47") and not re.fullmatch(r"47[2-9]\d{7}", candidate):
        return None                              # invalid Norwegian subscriber
    return "+" + candidate


def app_env():
    return os.getenv("APP_ENV", "").strip().lower()


def dev_code_allowed():
    """dev_code/fallback only in explicit development/test environments."""
    return app_env() in DEV_APP_ENVS


def twilio_config():
    """(account_sid, auth_token, verify_service_sid) or None if incomplete.

    QA reads ``QA_TWILIO_*`` so a QA deploy can never spend/send through the
    production Verify service, mirroring ``customer_otp.sms_config``.
    """
    prefix = "QA_" if app_env() == "qa" else ""
    values = tuple(os.getenv(prefix + key, "").strip() for key in (
        "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID"))
    return values if all(values) else None


def hash_code(challenge_id, phone, code):
    """SHA-256 of the code, salted with the challenge id and bound to phone."""
    return hashlib.sha256(f"{challenge_id}:{phone}:{code}".encode()).hexdigest()


def code_matches(challenge_id, phone, code, expected_hash):
    return hmac.compare_digest(hash_code(challenge_id, phone, code), expected_hash or "")


async def _twilio_post(config, action, data, transport=None):
    sid, token, service = config
    try:
        async with httpx.AsyncClient(timeout=10, transport=transport) as client:
            response = await client.post(
                f"{TWILIO_VERIFY_BASE}/{service}/{action}", data=data, auth=(sid, token))
    except httpx.HTTPError:
        raise TwilioVerifyError("unreachable") from None
    if response.status_code == 404:
        return {}                                # e.g. expired/unknown check
    if response.status_code >= 400:
        raise TwilioVerifyError(f"http_{response.status_code}")
    try:
        return response.json()
    except ValueError:
        raise TwilioVerifyError("invalid_response") from None


async def send_verification(config, phone, transport=None):
    """Ask Twilio Verify to SMS a code; returns the verification SID."""
    result = await _twilio_post(config, "Verifications",
                                {"To": phone, "Channel": "sms", "Locale": "nb"}, transport)
    if result.get("status") != "pending" or not result.get("sid"):
        raise TwilioVerifyError("not_pending")
    return result["sid"]


async def check_verification(config, phone, code, verification_sid=None, transport=None):
    """True only when Twilio approves this exact code for this phone."""
    data = {"Code": code}
    if verification_sid:
        data["VerificationSid"] = verification_sid
    else:
        data["To"] = phone
    result = await _twilio_post(config, "VerificationCheck", data, transport)
    if result.get("status") != "approved":
        return False
    # When bound to a verification SID, the approval must be for that SID.
    return not verification_sid or result.get("sid") == verification_sid


class SendOtpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    phone: str = Field(min_length=8, max_length=32)


class VerifyOtpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    phone: str = Field(min_length=8, max_length=32)
    code: str = Field(pattern=r"^\d{4,10}$")
    challenge_id: str | None = Field(default=None, min_length=20, max_length=128)


def install_phone_otp(api, db, *, get_current_user, rate_limit):
    """Mount send/verify endpoints. ``rate_limit`` is server._enforce_rate_limit
    (per-IP by default, per-subject when ``subject=`` is passed)."""

    def phone_hash(phone):
        return hashlib.sha256(phone.encode()).hexdigest()

    async def enforce_limits(request, scope, user_id, phone, ip_limit, subject_limit):
        await rate_limit(request, f"{scope}-ip", ip_limit, 900)
        await rate_limit(request, f"{scope}-user", subject_limit, 900, subject=f"user:{user_id}")
        await rate_limit(request, f"{scope}-phone", subject_limit, 900,
                         subject=f"phone:{phone_hash(phone)}")

    async def phone_owner(phone):
        return await db.users.find_one({"phone_e164": phone}, projection={"_id": 1})

    @api.post("/auth/phone/send-otp")
    async def send_otp(body: SendOtpRequest, request: Request,
                       current=Depends(get_current_user)):
        phone = normalize_phone(body.phone)
        if not phone:
            raise HTTPException(400, "Skriv inn et gyldig telefonnummer.")
        await enforce_limits(request, "phone-otp-send", current["id"], phone, 10, 5)
        owner = await phone_owner(phone)
        if owner and str(owner["_id"]) != str(current["id"]):
            raise HTTPException(409, "Telefonnummeret er allerede knyttet til en annen konto.")
        config = twilio_config()
        if not config and not dev_code_allowed():
            # Fail closed: no fallback codes outside development/test.
            raise HTTPException(503, "SMS-verifisering er ikke tilgjengelig ennå.")
        challenge_id = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc)
        doc = {"_id": challenge_id, "user_id": str(current["id"]),
               "phone_hash": phone_hash(phone), "attempts": 0, "consumed": False,
               "created_at": now, "expires_at": now + timedelta(seconds=OTP_TTL_SECONDS)}
        dev_code = None
        if config:
            try:
                doc["verification_sid"] = await send_verification(config, phone)
            except TwilioVerifyError:
                raise HTTPException(502, "SMS-tjenesten er utilgjengelig. Prøv igjen.") from None
            doc["provider"] = "twilio"
        else:
            dev_code = f"{secrets.randbelow(1_000_000):06d}"
            doc["provider"] = "internal"
            doc["code_hash"] = hash_code(challenge_id, phone, dev_code)
        # A new code supersedes earlier unconsumed codes for this user+phone.
        await db.phone_otp_challenges.update_many(
            {"user_id": str(current["id"]), "phone_hash": phone_hash(phone), "consumed": False},
            {"$set": {"consumed": True}})
        await db.phone_otp_challenges.insert_one(doc)
        result = {"ok": True, "challenge_id": challenge_id, "phone": phone,
                  "expires_in": OTP_TTL_SECONDS,
                  "channel": "sms" if config else "dev"}
        if dev_code is not None:
            result["dev_code"] = dev_code        # development/test only, never logged
        return result

    @api.post("/auth/phone/verify-otp")
    async def verify_otp(body: VerifyOtpRequest, request: Request,
                         current=Depends(get_current_user)):
        phone = normalize_phone(body.phone)
        if not phone:
            raise HTTPException(401, "Feil eller utløpt kode.")
        await enforce_limits(request, "phone-otp-verify", current["id"], phone, 30, 15)
        now = datetime.now(timezone.utc)
        query = {"user_id": str(current["id"]), "phone_hash": phone_hash(phone),
                 "consumed": False, "expires_at": {"$gt": now},
                 "attempts": {"$lt": OTP_MAX_ATTEMPTS}}
        if body.challenge_id:
            query["_id"] = body.challenge_id
            claimed = await db.phone_otp_challenges.update_one(query, {"$inc": {"attempts": 1}})
            challenge = (await db.phone_otp_challenges.find_one({"_id": body.challenge_id})
                         if claimed.modified_count else None)
        else:
            challenge = await db.phone_otp_challenges.find_one(query, sort=[("created_at", -1)])
            if challenge:
                claimed = await db.phone_otp_challenges.update_one(
                    {**query, "_id": challenge["_id"]}, {"$inc": {"attempts": 1}})
                if not claimed.modified_count:
                    challenge = None
        if not challenge:
            raise HTTPException(401, "Feil eller utløpt kode.")
        if challenge.get("provider") == "twilio":
            config = twilio_config()
            if not config:
                raise HTTPException(503, "SMS-verifisering er ikke tilgjengelig ennå.")
            try:
                approved = await check_verification(
                    config, phone, body.code, challenge.get("verification_sid"))
            except TwilioVerifyError:
                raise HTTPException(502, "SMS-tjenesten er utilgjengelig. Prøv igjen.") from None
        else:
            # Internal fallback codes exist only if created in development/test;
            # never honour one if the environment has since become production-like.
            approved = dev_code_allowed() and code_matches(
                challenge["_id"], phone, body.code, challenge.get("code_hash"))
        if not approved:
            raise HTTPException(401, "Feil eller utløpt kode.")
        # Atomically consume before writing anything; replay cannot re-verify.
        consumed = await db.phone_otp_challenges.update_one(
            {"_id": challenge["_id"], "consumed": False,
             "expires_at": {"$gt": datetime.now(timezone.utc)}},
            {"$set": {"consumed": True}})
        if consumed.modified_count != 1:
            raise HTTPException(401, "Feil eller utløpt kode.")
        owner = await phone_owner(phone)
        if owner and str(owner["_id"]) != str(current["id"]):
            raise HTTPException(409, "Telefonnummeret er allerede knyttet til en annen konto.")
        try:
            user_id = ObjectId(str(current["id"]))
        except InvalidId:
            raise HTTPException(401, "Ikke innlogget") from None
        verified_at = datetime.now(timezone.utc).isoformat()
        try:
            updated = await db.users.update_one(
                {"_id": user_id, "disabled": {"$ne": True}},
                {"$set": {"phone": phone, "phone_e164": phone,
                          "phone_verified": True, "phone_verified_at": verified_at}})
        except DuplicateKeyError:
            raise HTTPException(409, "Telefonnummeret er allerede knyttet til en annen konto.") from None
        if updated.matched_count != 1:
            raise HTTPException(401, "Kontoen er endret. Logg inn på nytt.")
        return {"ok": True, "phone": phone, "phone_verified": True,
                "phone_verified_at": verified_at}
