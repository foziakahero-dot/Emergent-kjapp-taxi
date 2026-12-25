"""Admin payout runs and admin-user management.

Payouts: this module only *registers* payouts. It aggregates completed,
paid, non-cash trips into ``fleet_payouts`` / ``driver_payouts`` documents
(the existing read models used by the fleet/driver portals and the
``/admin/transactions`` ledger) and records an externally executed payment
when an admin marks a payout paid with a reference. It never moves money:
no Stripe/bank transfer is initiated here. Destination charges already
settle card fares to the fleet's Stripe Connect account (see
``fleet_payouts`` in server.py); a payout run is the back-office record of
what is owed for a period, so it must not be used to pay the same fare a
second time through another rail without reconciling against Stripe.

Admin users: invite creates an admin/superadmin with a random unknown
password, ``must_reset_password=True`` and a one-time, hashed, expiring
setup token in the existing ``password_reset_tokens`` collection (the same
mechanism as forgot-password; ``POST /auth/reset-password`` consumes it and
clears ``must_reset_password``). No plaintext password or token is returned
in the API response; the token only travels in the setup e-mail. After
setting a password the account still cannot use admin surfaces until TOTP
is enrolled -- ``require_admin``/``require_superadmin`` enforce that via
``_enforce_admin_2fa`` in server.py.
"""

import hashlib
import html as html_escape
import os
import secrets
from datetime import datetime, timezone, timedelta
from typing import Literal, Optional

from bson import ObjectId
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from admin_control_center import ADMIN_PERMISSIONS
from cash_payments import is_cash

FINISHED_TRIP_STATUSES = ["arrived", "completed", "rated"]
SETUP_TOKEN_TTL_HOURS = 72


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now().isoformat()


def _oid(value: str) -> ObjectId:
    try:
        return ObjectId(value)
    except Exception:
        raise HTTPException(400, "Ugyldig id")


def _clean_permissions(values) -> list:
    unknown = sorted(set(values or []) - set(ADMIN_PERMISSIONS))
    if unknown:
        raise HTTPException(400, f"Ukjente tilganger: {', '.join(unknown)}")
    return [p for p in ADMIN_PERMISSIONS if p in (values or [])]


def _require_finance(current: dict) -> dict:
    """Superadmin, or admin with the finance permission.

    Follows the existing permissions pattern in server.require_admin:
    a legacy admin whose ``permissions`` is None has full access; once a
    permission list is set, ``finance`` must be in it. The path prefix is
    also registered in ADMIN_PERMISSION_PREFIXES, so require_admin enforces
    this before the handler runs; this check keeps the rule explicit and
    testable at the endpoint.
    """
    if current.get("role") == "superadmin":
        return current
    if current.get("role") == "admin":
        permissions = current.get("permissions", None)
        if permissions is None or "finance" in permissions:
            return current
    raise HTTPException(403, "Mangler admin-tilgang: finance")


def _payout_public(doc: dict, scope: str) -> dict:
    """Allowlisted payout view (trip_ids stay in the DB document)."""
    return {
        "id": str(doc.get("_id")),
        "scope": scope,
        "fleet_id": doc.get("fleet_id"),
        "driver_id": doc.get("driver_id"),
        "period_start": doc.get("period_start"),
        "period_end": doc.get("period_end"),
        "gross": doc.get("gross"),
        "commission": doc.get("commission"),
        "net": doc.get("net", doc.get("amount")),
        "amount": doc.get("amount", doc.get("net")),
        "currency": doc.get("currency", "NOK"),
        "trips_count": doc.get("trips_count", len(doc.get("trip_ids") or [])),
        "status": doc.get("status", "pending"),
        "run_id": doc.get("run_id"),
        "provider": doc.get("provider", "manual_registered"),
        "payment_reference": doc.get("payment_reference"),
        "created_at": doc.get("created_at"),
        "created_by": doc.get("created_by"),
        "paid_at": doc.get("paid_at"),
        "paid_by": doc.get("paid_by"),
    }


def _admin_user_public(user: dict) -> dict:
    return {
        "id": str(user.get("_id")),
        "email": user.get("email"),
        "fullName": user.get("fullName"),
        "role": user.get("role"),
        "permissions": user.get("permissions"),
        "disabled": bool(user.get("disabled", False)),
        "totp_enabled": bool(user.get("totp_enabled", False)),
        "must_reset_password": bool(user.get("must_reset_password", False)),
        "created_at": user.get("created_at"),
        "invited_by": user.get("invited_by"),
    }


def install_admin_payouts_users(
    api,
    db,
    *,
    require_admin,
    require_superadmin,
    audit,
    send_email,
    hash_password,
    real_trip_filter=None,
    commission_for_trip=None,
):
    class PayoutRunRequest(BaseModel):
        period_start: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
        period_end: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
        # One recipient scope per run: fleet and driver payouts for the
        # same trips would double-count the same money.
        scope: Literal["fleet", "driver"] = "fleet"
        fleet_id: Optional[str] = None
        driver_id: Optional[str] = None
        idempotency_key: Optional[str] = Field(default=None, max_length=200)

    class MarkPaidRequest(BaseModel):
        reference: str = Field(min_length=1, max_length=200)
        scope: Optional[Literal["fleet", "driver"]] = None

    class AdminInviteRequest(BaseModel):
        email: str
        full_name: str = Field(min_length=1, max_length=120)
        role: Literal["admin", "superadmin"] = "admin"
        permissions: Optional[list[str]] = None

    class AdminUserPatchRequest(BaseModel):
        role: Optional[Literal["admin", "superadmin"]] = None
        permissions: Optional[list[str]] = None
        disabled: Optional[bool] = None
        full_name: Optional[str] = Field(default=None, max_length=120)
        reason: Optional[str] = Field(default=None, max_length=500)

    async def _audit_safe(*args):
        # The mutation is already committed; a failed audit insert must not
        # turn a completed payout/invite into a 500 that invites a retry.
        try:
            await audit(*args)
        except Exception:
            pass

    async def _commission(trip: dict) -> float:
        if commission_for_trip is not None:
            return await commission_for_trip(trip)
        if trip.get("commission_rate") is not None:
            try:
                return float(trip["commission_rate"])
            except (TypeError, ValueError):
                pass
        settings = await db.platform_settings.find_one({"_id": "singleton"})
        return float((settings or {}).get("default_commission", 0.10))

    def _trip_query(extra: dict) -> dict:
        return real_trip_filter(extra) if real_trip_filter else extra

    async def _run_payouts(run_id: str, scope: str) -> list:
        collection = db.fleet_payouts if scope == "fleet" else db.driver_payouts
        rows = []
        async for doc in collection.find({"run_id": run_id}):
            rows.append(_payout_public(doc, scope))
        rows.sort(key=lambda r: (str(r.get("fleet_id") or ""), str(r.get("driver_id") or "")))
        return rows

    # ---------------- Payouts ----------------
    @api.get("/admin/payouts")
    async def admin_list_payouts(
        scope: Optional[str] = None,
        status: Optional[str] = None,
        fleet_id: Optional[str] = None,
        driver_id: Optional[str] = None,
        page: int = 1,
        page_size: int = 50,
        current=Depends(require_admin),
    ):
        """Admin-wide payout list (fleet + driver), finance permission."""
        _require_finance(current)
        if scope is not None and scope not in ("fleet", "driver", "all"):
            raise HTTPException(400, "Ugyldig scope")
        rows = []
        for one_scope, collection in (("fleet", db.fleet_payouts), ("driver", db.driver_payouts)):
            if scope in ("fleet", "driver") and scope != one_scope:
                continue
            filt = {}
            if status:
                filt["status"] = status
            if fleet_id:
                filt["fleet_id"] = fleet_id
            if driver_id:
                filt["driver_id"] = driver_id
            async for doc in collection.find(filt):
                rows.append(_payout_public(doc, one_scope))
        rows.sort(key=lambda r: str(r.get("created_at") or r.get("period_end") or ""), reverse=True)
        page = max(1, int(page or 1))
        page_size = max(1, min(int(page_size or 50), 200))
        total = len(rows)
        items = rows[(page - 1) * page_size: page * page_size]
        return {
            "items": items,
            "payouts": items,
            "page": page,
            "page_size": page_size,
            "total": total,
            "total_pages": (total + page_size - 1) // page_size,
        }

    @api.post("/admin/payouts/run")
    async def admin_payout_run(
        body: PayoutRunRequest,
        current=Depends(require_admin),
        idempotency_key_header: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    ):
        """Create a payout run for a period. Registers amounts owed; moves no money.

        Aggregates completed + paid + non-cash trips (cash is already
        collected by the driver) per fleet (default) or per driver, minus
        refunds and commission. Idempotent: the run document's unique _id
        is derived from the Idempotency-Key header / body key, or from
        scope+period+recipient filter when no key is given, and each trip
        is claimed atomically (``payout_run_id`` set only if absent) so
        parallel or overlapping runs cannot pay the same trip twice.
        Replaying a completed run returns the original result.
        """
        _require_finance(current)
        try:
            start = datetime.strptime(body.period_start, "%Y-%m-%d").date()
            end = datetime.strptime(body.period_end, "%Y-%m-%d").date()
        except ValueError:
            raise HTTPException(400, "Ugyldig periode")
        if end < start or (end - start).days > 366:
            raise HTTPException(400, "Ugyldig periode")
        if body.scope == "fleet" and body.driver_id:
            raise HTTPException(400, "driver_id kan bare brukes med scope=driver")
        if body.scope == "driver" and body.fleet_id:
            raise HTTPException(400, "fleet_id kan bare brukes med scope=fleet")

        recipient_filter = body.fleet_id or body.driver_id or "all"
        key = (idempotency_key_header or body.idempotency_key or "").strip()
        run_key = f"key:{key}" if key else (
            f"{body.scope}:{body.period_start}:{body.period_end}:{recipient_filter}"
        )
        run_id = "payout-run:" + hashlib.sha256(run_key.encode("utf-8")).hexdigest()[:32]
        fingerprint = hashlib.sha256(
            f"{body.scope}|{body.period_start}|{body.period_end}|{recipient_filter}".encode("utf-8")
        ).hexdigest()

        existing = await db.payout_runs.find_one({"_id": run_id})
        if existing is None:
            try:
                await db.payout_runs.insert_one({
                    "_id": run_id,
                    "scope": body.scope,
                    "period_start": body.period_start,
                    "period_end": body.period_end,
                    "recipient_filter": recipient_filter,
                    "fingerprint": fingerprint,
                    "status": "processing",
                    "created_at": _now_iso(),
                    "created_by": current.get("id"),
                })
            except DuplicateKeyError:
                existing = await db.payout_runs.find_one({"_id": run_id})
        if existing is not None:
            if existing.get("fingerprint") != fingerprint:
                raise HTTPException(409, "Idempotency-Key er allerede brukt med andre parametre")
            if existing.get("status") == "processing":
                raise HTTPException(409, "Utbetalingskjøring pågår allerede")
            return {
                "ok": True,
                "idempotent_replay": True,
                "run_id": run_id,
                "scope": body.scope,
                "period_start": body.period_start,
                "period_end": body.period_end,
                "status": existing.get("status"),
                "payouts": await _run_payouts(run_id, body.scope),
                "totals": existing.get("totals") or {},
                "skipped": existing.get("skipped") or {},
            }

        claimed_trip_ids = []
        try:
            # Trips already present in a (legacy) payout document are never
            # claimed again, even if the trip itself has no claim marker.
            already_paid_trip_ids = set()
            for collection in (db.fleet_payouts, db.driver_payouts):
                async for doc in collection.find({}, {"trip_ids": 1}):
                    already_paid_trip_ids.update(doc.get("trip_ids") or [])

            driver_fleet = {}
            async for user in db.users.find(
                {"role": "driver", "fleet_id": {"$exists": True, "$ne": None}}, {"fleet_id": 1}
            ):
                driver_fleet[str(user["_id"])] = user["fleet_id"]

            day_after_end = (end + timedelta(days=1)).isoformat()
            candidates = []
            async for trip in db.trips.find(_trip_query({
                "status": {"$in": FINISHED_TRIP_STATUSES},
                "payment_status": "paid",
                "created_at": {"$gte": body.period_start, "$lt": day_after_end},
            })):
                candidates.append(trip)

            skipped = {"cash": 0, "already_in_payout": 0, "no_recipient": 0,
                       "fully_refunded": 0, "outside_filter": 0}
            groups = {}
            for trip in candidates:
                trip_id = trip.get("trip_id")
                if not trip_id or trip_id in already_paid_trip_ids or trip.get("payout_run_id"):
                    skipped["already_in_payout"] += 1
                    continue
                if is_cash(trip):
                    skipped["cash"] += 1
                    continue
                driver_id = trip.get("driver_id") or trip.get("driver_user_id")
                fleet_id = trip.get("fleet_id") or driver_fleet.get(str(driver_id))
                if body.scope == "fleet":
                    recipient = fleet_id
                    if body.fleet_id and recipient != body.fleet_id:
                        skipped["outside_filter"] += 1
                        continue
                else:
                    recipient = driver_id
                    if body.driver_id and recipient != body.driver_id:
                        skipped["outside_filter"] += 1
                        continue
                if not recipient:
                    skipped["no_recipient"] += 1
                    continue
                basis = int(trip.get("price") or 0) - int(trip.get("refunded_total") or 0)
                if basis <= 0:
                    skipped["fully_refunded"] += 1
                    continue
                # Atomic claim: only the run that flips payout_run_id from
                # absent owns the trip; parallel runs see None and skip it.
                claimed = await db.trips.find_one_and_update(
                    {"trip_id": trip_id, "payout_run_id": {"$exists": False}},
                    {"$set": {"payout_run_id": run_id, "payout_claimed_at": _now_iso()}},
                    return_document=ReturnDocument.AFTER,
                )
                if not claimed:
                    skipped["already_in_payout"] += 1
                    continue
                claimed_trip_ids.append(trip_id)
                rate = max(0.0, min(await _commission(trip), 0.50))
                commission = int(round(basis * rate))
                group = groups.setdefault(recipient, {
                    "fleet_id": fleet_id, "driver_id": driver_id if body.scope == "driver" else None,
                    "gross": 0, "commission": 0, "net": 0, "trip_ids": [],
                })
                group["gross"] += basis
                group["commission"] += commission
                group["net"] += basis - commission
                group["trip_ids"].append(trip_id)

            # Persist claimed trips on the run before creating payouts, so a
            # crash leaves a recoverable record instead of silent claims.
            await db.payout_runs.update_one(
                {"_id": run_id}, {"$set": {"claimed_trip_ids": claimed_trip_ids}})

            collection = db.fleet_payouts if body.scope == "fleet" else db.driver_payouts
            payout_ids = []
            for recipient, group in sorted(groups.items()):
                payout_id = "payout_" + hashlib.sha256(
                    f"{run_id}:{body.scope}:{recipient}".encode("utf-8")).hexdigest()[:24]
                doc = {
                    "_id": payout_id,
                    "fleet_id": group["fleet_id"],
                    "driver_id": group["driver_id"],
                    "period_start": body.period_start,
                    "period_end": body.period_end,
                    "gross": group["gross"],
                    "commission": group["commission"],
                    "net": group["net"],
                    "amount": group["net"],
                    "currency": "NOK",
                    "trips_count": len(group["trip_ids"]),
                    "trip_ids": group["trip_ids"],
                    "status": "pending",
                    "run_id": run_id,
                    "provider": "manual_registered",
                    "created_at": _now_iso(),
                    "created_by": current.get("id"),
                }
                try:
                    await collection.insert_one(doc)
                except DuplicateKeyError:
                    pass  # deterministic id: this payout already exists
                payout_ids.append(payout_id)
                for trip_id in group["trip_ids"]:
                    await db.trips.update_one(
                        {"trip_id": trip_id, "payout_run_id": run_id},
                        {"$set": {"payout_id": payout_id, "payout_scope": body.scope}})

            totals = {
                "gross": sum(g["gross"] for g in groups.values()),
                "commission": sum(g["commission"] for g in groups.values()),
                "net": sum(g["net"] for g in groups.values()),
                "trips": len(claimed_trip_ids),
                "payouts": len(payout_ids),
            }
            await db.payout_runs.update_one({"_id": run_id}, {"$set": {
                "status": "completed", "completed_at": _now_iso(),
                "payout_ids": payout_ids, "totals": totals, "skipped": skipped,
            }})
        except Exception:
            # Roll back claims and the run claim so the same key can retry;
            # payout documents use deterministic ids, so a retry after a
            # partial insert cannot duplicate them.
            for trip_id in claimed_trip_ids:
                await db.trips.update_one(
                    {"trip_id": trip_id, "payout_run_id": run_id},
                    {"$unset": {"payout_run_id": "", "payout_claimed_at": "",
                                "payout_id": "", "payout_scope": ""}})
            await db.payout_runs.delete_one({"_id": run_id, "status": "processing"})
            raise

        await _audit_safe(current, "payout.run", "payout_run", run_id, None, {
            "scope": body.scope, "period_start": body.period_start,
            "period_end": body.period_end, "totals": totals, "skipped": skipped,
        })
        return {
            "ok": True,
            "idempotent_replay": False,
            "run_id": run_id,
            "scope": body.scope,
            "period_start": body.period_start,
            "period_end": body.period_end,
            "status": "completed",
            "payouts": await _run_payouts(run_id, body.scope),
            "totals": totals,
            "skipped": skipped,
        }

    @api.post("/admin/payouts/{payout_id}/mark-paid")
    async def admin_payout_mark_paid(
        payout_id: str,
        body: MarkPaidRequest,
        current=Depends(require_admin),
    ):
        """Register an externally executed payout as paid. Moves no money.

        Atomic pending/processing -> paid transition; a payout that is
        already paid (or in any other state) returns 409. A payment
        reference (bank/Stripe reference) is required.
        """
        _require_finance(current)
        reference = body.reference.strip()
        if not reference:
            raise HTTPException(400, "Referanse er påkrevd")
        scopes = [body.scope] if body.scope else ["fleet", "driver"]
        id_variants = [payout_id]
        try:
            id_variants.append(ObjectId(payout_id))
        except Exception:
            pass
        for scope in scopes:
            collection = db.fleet_payouts if scope == "fleet" else db.driver_payouts
            for variant in id_variants:
                updated = await collection.find_one_and_update(
                    {"_id": variant, "status": {"$in": ["pending", "processing"]}},
                    {"$set": {
                        "status": "paid",
                        "paid_at": _now_iso(),
                        "paid_by": current.get("id"),
                        "payment_reference": reference,
                        "provider": "manual_registered",
                    }},
                    return_document=ReturnDocument.AFTER,
                )
                if updated:
                    await _audit_safe(current, "payout.mark_paid", "payout", payout_id,
                                      {"status": "pending"},
                                      {"status": "paid", "scope": scope,
                                       "payment_reference": reference})
                    return {"ok": True, "payout": _payout_public(updated, scope)}
        for scope in scopes:
            collection = db.fleet_payouts if scope == "fleet" else db.driver_payouts
            for variant in id_variants:
                if await collection.find_one({"_id": variant}):
                    raise HTTPException(409, "Utbetalingen er ikke i en status som kan markeres betalt")
        raise HTTPException(404, "Fant ikke utbetaling")

    # ---------------- Admin users ----------------
    @api.get("/admin/admin-users")
    async def admin_list_admin_users(current=Depends(require_superadmin)):
        """List admin/superadmin accounts. No secrets are exposed."""
        users = []
        async for user in db.users.find(
            {"role": {"$in": ["admin", "superadmin"]}}
        ).sort("created_at", 1):
            users.append(_admin_user_public(user))
        return {"users": users, "available_permissions": list(ADMIN_PERMISSIONS)}

    @api.post("/admin/users/invite")
    async def admin_invite_user(body: AdminInviteRequest, current=Depends(require_superadmin)):
        """Invite a new admin/superadmin via a one-time setup link (superadmin only).

        The account gets a random unknown password, must_reset_password and
        forced 2FA enrolment (admin surfaces stay blocked until TOTP is
        enabled). The setup token is stored hashed in password_reset_tokens
        with a 72h expiry and is only sent by e-mail -- never returned.
        """
        email = body.email.strip().lower()
        if not email or "@" not in email or "." not in email.rsplit("@", 1)[-1]:
            raise HTTPException(400, "Ugyldig e-post")
        if await db.users.find_one({"email": email}):
            raise HTTPException(409, "E-post er allerede registrert")
        if body.role == "superadmin":
            permissions = None  # superadmin always has full access
        elif body.permissions is None:
            permissions = ["operations"]  # least privilege by default
        else:
            permissions = _clean_permissions(body.permissions)
        doc = {
            "email": email,
            "fullName": body.full_name.strip(),
            "phone": "",
            "role": body.role,
            "permissions": permissions,
            "password_hash": hash_password(secrets.token_urlsafe(32)),
            "approved": True,
            "disabled": False,
            "must_reset_password": True,
            "totp_enabled": False,
            "created_at": _now_iso(),
            "invited_by": current.get("id"),
        }
        result = await db.users.insert_one(doc)
        uid = str(result.inserted_id)

        token = secrets.token_urlsafe(32)
        expires_at = _now() + timedelta(hours=SETUP_TOKEN_TTL_HOURS)
        await db.password_reset_tokens.insert_one({
            "token_hash": hashlib.sha256(token.encode("utf-8")).hexdigest(),
            "user_id": uid,
            "email": email,
            "purpose": "admin_invite",
            "created_at": _now(),
            "expires_at": expires_at,
            "used": False,
        })
        base = (os.environ.get("ADMIN_SETUP_WEB_BASE")
                or os.environ.get("PASSWORD_RESET_WEB_BASE")
                or "https://kjappapp.no").strip().rstrip("/")
        if not base.startswith("https://"):
            base = "https://kjappapp.no"
        setup_url = f"{base}/reset-password/{token}"
        safe_url = html_escape.escape(setup_url, quote=True)
        setup_email_sent = False
        try:
            setup_email_sent = bool(send_email(
                email,
                "Du er invitert som administrator — SNAR",
                f"""<div style="font-family:'Segoe UI',Arial,sans-serif">
                <p>Du er invitert som administrator i SNAR.</p>
                <p><a href="{safe_url}">Velg passord og fullfør oppsettet</a>
                (lenken er gyldig i {SETUP_TOKEN_TTL_HOURS} timer og kan bare brukes én gang).</p>
                <p>Etter innlogging må du aktivere tofaktorautentisering (2FA)
                før du får tilgang til adminflatene.</p></div>""",
                message_type="security",
            ))
        except Exception:
            setup_email_sent = False
        await _audit_safe(current, "admin_user.invite", "admin_user", uid, None,
                          {"email": email, "role": body.role, "permissions": permissions,
                           "setup_email_sent": setup_email_sent})
        return {
            "ok": True,
            "id": uid,
            "email": email,
            "role": body.role,
            "permissions": permissions,
            "must_reset_password": True,
            "totp_required": True,
            "setup_email_sent": setup_email_sent,
            "setup_expires_at": expires_at.isoformat(),
        }

    async def _active_superadmin_count() -> int:
        return await db.users.count_documents(
            {"role": "superadmin", "disabled": {"$ne": True}})

    @api.patch("/admin/users/{user_id}")
    async def admin_patch_admin_user(
        user_id: str,
        body: AdminUserPatchRequest,
        current=Depends(require_superadmin),
    ):
        """Change an admin's role/permissions or disable/reactivate (superadmin only).

        Guards: you cannot change your own role or disable yourself, and
        the last active superadmin can neither be demoted nor disabled.
        """
        target = await db.users.find_one(
            {"_id": _oid(user_id), "role": {"$in": ["admin", "superadmin"]}})
        if not target:
            raise HTTPException(404, "Fant ikke administrator")
        is_self = str(target["_id"]) == str(current.get("id"))
        role_change = body.role is not None and body.role != target.get("role")
        if is_self and role_change:
            raise HTTPException(403, "Du kan ikke endre din egen rolle")
        if is_self and body.disabled is True:
            raise HTTPException(403, "Du kan ikke deaktivere din egen konto")
        demoting = target.get("role") == "superadmin" and body.role == "admin"
        disabling_superadmin = (
            target.get("role") == "superadmin" and body.disabled is True
            and not target.get("disabled"))
        if (demoting or disabling_superadmin) and await _active_superadmin_count() <= 1:
            raise HTTPException(409, "Kan ikke deaktivere eller degradere siste aktive superadmin")
        if (target.get("role") == "superadmin" and body.permissions is not None
                and not demoting):
            raise HTTPException(400, "Superadmin har alltid full tilgang")

        sets = {}
        if body.full_name is not None:
            sets["fullName"] = body.full_name.strip()
        if role_change:
            sets["role"] = body.role
            if body.role == "superadmin":
                sets["permissions"] = None
            else:  # demotion: explicit permissions or least privilege
                sets["permissions"] = _clean_permissions(body.permissions or ["operations"])
        elif body.permissions is not None:
            sets["permissions"] = _clean_permissions(body.permissions)
        if body.disabled is not None:
            sets["disabled"] = bool(body.disabled)
        if not sets:
            return {"ok": True, "user": _admin_user_public(target)}
        sets["updated_at"] = _now_iso()
        sets["updated_by"] = current.get("id")
        if body.disabled is True or role_change:
            # Invalidate existing sessions; role/disabled is also re-read
            # from the DB on every request.
            sets["tokens_valid_after"] = _now().timestamp()
        if body.disabled is True:
            sets["online"] = False

        before = {key: target.get(key) for key in sets}
        # Conditional update: fail if role/disabled changed concurrently.
        updated = await db.users.find_one_and_update(
            {"_id": target["_id"], "role": target.get("role"),
             "disabled": True if target.get("disabled") else {"$ne": True}},
            {"$set": sets},
            return_document=ReturnDocument.AFTER,
        )
        if not updated:
            raise HTTPException(409, "Administratoren ble endret samtidig. Prøv igjen.")
        if (demoting or disabling_superadmin) and await _active_superadmin_count() == 0:
            # Two superadmins demoted/disabled each other concurrently:
            # restore this target so the platform is never left without one.
            await db.users.update_one({"_id": target["_id"]}, {"$set": {
                "role": target.get("role"),
                "permissions": target.get("permissions"),
                "disabled": bool(target.get("disabled", False)),
            }})
            raise HTTPException(409, "Kan ikke deaktivere eller degradere siste aktive superadmin")
        await _audit_safe(current, "admin_user.update", "admin_user", user_id,
                          before, {**sets, "reason": body.reason})
        return {"ok": True, "user": _admin_user_public(updated)}
