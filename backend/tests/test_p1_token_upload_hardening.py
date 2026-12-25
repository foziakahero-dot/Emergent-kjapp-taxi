"""P1/H3+H7: token hashing, atomic invite claim, upload validation,
download headers and bank-account minimisation. Offline (mongomock)."""
import asyncio
import hashlib
import io
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId
from fastapi import HTTPException, Request, Response, UploadFile
from starlette.datastructures import Headers

from test_partner_approval import state, server
from test_fleet_invitation_delivery import Collection


def sha(token):
    return hashlib.sha256(token.encode()).hexdigest()


def upload(name, data, content_type):
    return UploadFile(filename=name, file=io.BytesIO(data),
                      headers=Headers({"content-type": content_type}))


def draft_body(org="923609016"):
    return server.FleetApplicationDraftRequest(
        company_name="Fixture Fleet", org_number=org, contact_name="Owner",
        contact_email="owner@example.com", contact_phone="+4799999999",
        license_count=1, vehicle_count=1, bank_account="NO9386011117947",
        accepted_terms=True)


# ---- H7: magic bytes + streamed size limit ----

@pytest.mark.parametrize("content_type,data", [
    ("image/jpeg", b"\xff\xd8\xff\xe0rest"),
    ("image/png", b"\x89PNG\r\n\x1a\nrest"),
    ("image/webp", b"RIFF\x04\x00\x00\x00WEBPrest"),
    ("image/heic", b"\x00\x00\x00\x18ftypheicrest"),
    ("image/heif", b"\x00\x00\x00\x18ftypmif1rest"),
    ("application/pdf", b"%PDF-1.7 rest"),
])
def test_magic_bytes_accept_matching_types(content_type, data):
    assert asyncio.run(server._read_uploaded_file(upload("f", data, content_type))) == data


@pytest.mark.parametrize("content_type,data", [
    ("image/jpeg", b"%PDF-1.7 disguised"),
    ("application/pdf", b"\xff\xd8\xff\xe0disguised"),
    ("image/png", b"<html><script>alert(1)</script>"),
    ("image/webp", b"RIFF\x04\x00\x00\x00WAVErest"),
    ("image/heic", b"\x00\x00\x00\x18ftypmp42rest"),
    ("text/html", b"<html></html>"),
])
def test_magic_bytes_reject_mismatch_415(content_type, data):
    with pytest.raises(HTTPException) as caught:
        asyncio.run(server._read_uploaded_file(upload("f", data, content_type)))
    assert caught.value.status_code == 415


def test_upload_read_is_streamed_and_aborts_over_limit(monkeypatch):
    monkeypatch.setattr(server, "MAX_UPLOAD_BYTES", 1000)
    reads = []

    class FakeFile:
        content_type = "application/pdf"
        filename = "big.pdf"

        async def read(self, size=-1):
            reads.append(size)
            return b"%PDF-" + b"x" * 600  # endless-ish; must abort early

    with pytest.raises(HTTPException) as caught:
        asyncio.run(server._read_uploaded_file(FakeFile()))
    assert caught.value.status_code == 413
    assert reads and all(0 < size <= 64 * 1024 for size in reads)
    assert len(reads) <= 3  # aborted, did not buffer the whole stream


# ---- H3/H7: fleet application tokens + bank last4 ----

def test_draft_stores_only_token_hash_and_bank_last4(state):
    raw, db, request = state

    async def run():
        draft = await server.create_fleet_application_draft(draft_body(), request)
        token = draft["upload_token"]
        doc = raw.fleet_applications.find_one()
        assert "upload_token" not in doc
        assert doc["upload_token_hash"] == sha(token)
        assert "bank_account" not in doc
        assert doc["bank_account_last4"] == "7947"
        assert doc["bank_account_registered"] is True
        # Public upload stores hash only and does not echo it.
        result = await server.upload_public(
            request, upload("firmaattest.pdf", b"%PDF-1.7 x", "application/pdf"), token)
        assert "application_token" not in result
        assert "application_token_hash" not in result
        stored = raw.uploaded_files.find_one()
        assert "application_token" not in stored
        assert stored["application_token_hash"] == sha(token)
        assert token not in stored["storage_path"]
    asyncio.run(run())


def test_legacy_plaintext_application_migrates_on_use(state):
    raw, db, request = state
    token = "legacy-plain-token"
    raw.fleet_applications.insert_one({
        "upload_token": token, "company_name": "Legacy", "org_number": "923609016",
        "contact_name": "Owner", "contact_email": "owner@example.com",
        "contact_phone": "+4799999999", "license_count": 1, "vehicle_count": 1,
        "bank_account": "86011117947", "documents": {}, "status": "draft",
        "created_at": datetime.now(timezone.utc).isoformat(),
    })

    async def run():
        docs = {}
        for kind in ("firmaattest", "loyvebevis", "vognkort", "forsikring", "bank"):
            result = await server.upload_public(
                request, upload(kind + ".pdf", b"%PDF-1.7 x", "application/pdf"), token)
            docs[kind] = {"path": result["storage_path"]}
        result = await server.submit_fleet_application(
            server.FleetApplicationSubmitRequest(upload_token=token, documents=docs), request)
        assert result["status"] == "pending"
        doc = raw.fleet_applications.find_one()
        assert "upload_token" not in doc and doc["upload_token_hash"] == sha(token)
        assert "bank_account" not in doc and doc["bank_account_last4"] == "7947"
        assert raw.rate_limit_buckets.count_documents({}) == 0
    asyncio.run(run())


def test_superadmin_application_views_never_leak_token_or_bank(state):
    raw, db, request = state
    raw.fleet_applications.insert_one({
        "upload_token": "plain", "upload_token_hash": sha("plain"),
        "company_name": "Legacy", "org_number": "923609016", "status": "pending",
        "bank_account": "86011117947", "documents": {},
        "submitted_at": datetime.now(timezone.utc).isoformat(),
    })

    async def run():
        listing = await server.superadmin_list_applications(current={"id": str(ObjectId())})
        app = listing["applications"][0]
        detail = await server.superadmin_get_application(app["id"], current={"id": str(ObjectId())})
        for view in (app, detail):
            assert "upload_token" not in view and "upload_token_hash" not in view
            assert view["bank_account"] == "•••• •• 7947"
            assert view["bank_account_last4"] == "7947"
    asyncio.run(run())


def test_fleet_me_masks_legacy_bank_account(state):
    raw, db, request = state
    owner_id, fleet_id = ObjectId(), ObjectId()
    raw.users.insert_one({"_id": owner_id, "role": "fleet_owner", "fleet_id": str(fleet_id)})
    raw.fleets.insert_one({"_id": fleet_id, "name": "Fleet", "bank_account": "86011117947"})
    view = asyncio.run(server.fleet_me(current={"id": str(owner_id), "role": "fleet_owner"}))
    assert view["bank_account"] == "•••• •• 7947"
    assert view["bank_account_last4"] == "7947"


# ---- H7: download headers ----

def test_download_is_attachment_with_nosniff_and_validated_type(state):
    raw, db, request = state

    async def run():
        await server.put_stored_document("misc/x.pdf", b"%PDF-1.7 x", "application/pdf")
        raw.uploaded_files.insert_one({
            "storage_path": "misc/x.pdf", "owner_user_id": "u1", "scope": "misc",
            "content_type": "application/pdf", "original_filename": "../../evil name.pdf",
            "is_deleted": False})
        response = await server.download_file("misc/x.pdf", {"id": "u1", "role": "user"})
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["content-disposition"] == 'attachment; filename="evil_name.pdf"'
        assert response.media_type == "application/pdf"
        # A legacy record with a dangerous type everywhere is downgraded.
        await server.put_stored_document("misc/y.html", b"<html>x</html>", "text/html")
        raw.uploaded_files.insert_one({
            "storage_path": "misc/y.html", "owner_user_id": "u1", "scope": "misc",
            "content_type": "text/html", "original_filename": "y.html",
            "is_deleted": False})
        response = await server.download_file("misc/y.html", {"id": "u1", "role": "user"})
        assert response.media_type == "application/octet-stream"
        assert response.headers["x-content-type-options"] == "nosniff"
    asyncio.run(run())


# ---- H3: driver invite claim ----

def _invite_setup(state, monkeypatch, token="invite-plain", legacy=False, mode="all"):
    raw, db, request = state
    db.driver_invites = Collection(raw.driver_invites)
    fleet_id, vehicle_id = ObjectId(), ObjectId()
    raw.fleets.insert_one({"_id": fleet_id, "name": "Fleet", "active": True})
    raw.fleet_vehicles.insert_one({"_id": vehicle_id, "fleet_id": str(fleet_id),
                                   "car": "Car", "plate": "TEST01", "active": True})
    doc = {"vehicle_id": str(vehicle_id), "fleet_id": str(fleet_id), "car": "Car",
           "plate": "TEST01", "vehicle_type": "ai-first", "vehicle_access_mode": mode,
           "capabilities": [], "note": "", "email": None, "used": False,
           "expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()}
    doc["token" if legacy else "token_hash"] = token if legacy else sha(token)
    raw.driver_invites.insert_one(doc)
    return raw, db, request, fleet_id, vehicle_id


def _accept_body(token, email, prefix):
    return server.DriverSignupRequest(
        token=token, fullName="Driver", email=email, phone="+4799999999",
        password="long-enough-password", accepted_terms=True,
        drivers_license_path=f"{prefix}/drivers_license",
        taxi_license_path=f"{prefix}/taxi_license",
        profile_photo_path=f"{prefix}/profile_photo")


def _seed_docs(raw, token, prefix, legacy=False):
    for kind in ("drivers_license", "taxi_license", "profile_photo"):
        doc = {"storage_path": f"{prefix}/{kind}", "doc_type": kind,
               "scope": "driver-docs", "owner_user_id": None, "is_deleted": False}
        doc["invite_token" if legacy else "invite_token_hash"] = token if legacy else sha(token)
        raw.uploaded_files.insert_one(doc)


def test_legacy_invite_migrates_and_concurrent_accept_claims_once(state, monkeypatch):
    raw, db, request, *_ = _invite_setup(state, monkeypatch, legacy=True)
    _seed_docs(raw, "invite-plain", "a", legacy=True)
    _seed_docs(raw, "invite-plain", "b", legacy=True)

    async def run():
        public = await server.get_driver_invite("invite-plain")
        assert "token" not in public
        stored = raw.driver_invites.find_one()
        assert "token" not in stored and stored["token_hash"] == sha("invite-plain")
        results = await asyncio.gather(
            server.accept_driver_invite(_accept_body("invite-plain", "a@example.com", "a"),
                                        request, Response()),
            server.accept_driver_invite(_accept_body("invite-plain", "b@example.com", "b"),
                                        request, Response()),
            return_exceptions=True)
        wins = [r for r in results if isinstance(r, dict)]
        losses = [r for r in results if isinstance(r, HTTPException)]
        assert len(wins) == 1 and len(losses) == 1
        assert losses[0].status_code in (409, 410)
        assert raw.users.count_documents({"role": "driver"}) == 1
        invite = raw.driver_invites.find_one()
        assert invite["used"] is True and "claim_id" not in invite and "token" not in invite
    asyncio.run(run())


def test_failed_accept_releases_claim_for_retry(state, monkeypatch):
    raw, db, request, *_ = _invite_setup(state, monkeypatch)
    _seed_docs(raw, "invite-plain", "a")
    original_insert = db.users.insert_one
    calls = {"n": 0}

    async def flaky_insert(doc):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("simulated insert failure")
        return await original_insert(doc)

    monkeypatch.setattr(db.users, "insert_one", flaky_insert)

    async def run():
        with pytest.raises(RuntimeError):
            await server.accept_driver_invite(
                _accept_body("invite-plain", "a@example.com", "a"), request, Response())
        invite = raw.driver_invites.find_one()
        assert invite["used"] is False and "claim_id" not in invite
        result = await server.accept_driver_invite(
            _accept_body("invite-plain", "a@example.com", "a"), request, Response())
        assert result["pending_approval"] is True
        assert raw.users.count_documents({"role": "driver"}) == 1
    asyncio.run(run())


# ---- H7: email escaping ----

def test_email_templates_escape_user_input():
    notify = server._fleet_application_notify_html(
        "<script>x</script>", 'a@b.no"><img src=x>', "<b>123</b>")
    assert "<script>" not in notify and "<img" not in notify and "<b>123</b>" not in notify
    reset = server.email_password_reset_html('https://x.no/"><script>', None)
    assert "<script>" not in reset
