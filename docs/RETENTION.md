# Retention policy (P2)

Defined deletion windows for personal data. The automated purge
(`run_retention_purge` in `backend/server.py`, daily loop in lifespan) only
touches clearly ephemeral collections. Records with legal/accounting or
safety value are **not** auto-deleted; they need a reviewed manual process.

## Automated purge

| Data | Window | Mechanism |
|---|---|---|
| Driver last position (`users.last_lat/lng/heading`, `last_location_at`) | 24 h stale | Cleared, driver forced offline |
| Trip messages (`trip_messages`) | 730 days | Daily purge |
| AI chat messages (`chat_messages`) | 180 days | Daily purge |
| Translation cache (`translation_cache`) | 7 days | Daily purge (hash-keyed, no raw text) |
| Admin broadcasts (`admin_broadcasts`) | 730 days | Daily purge |
| Client errors (`client_errors`) | `expires_at` TTL | Mongo TTL index + purge |
| Refresh tokens (`refresh_tokens`) | 30 days (env `REFRESH_TOKEN_TTL_DAYS`) | Mongo TTL index on `expires_at` |
| Trip share links (`trip_share_tokens`) | 24 h | Mongo TTL index; revocable via `DELETE /trips/{id}/share-link` |
| Login attempts / rate-limit buckets / OTP challenges / password-reset tokens | 1 h / bucket window / challenge expiry | Mongo TTL indexes |

## Kept longer — manual/legal process required

| Data | Why | Suggested review |
|---|---|---|
| Trips, payment transactions, receipts, payout runs | Norwegian bookkeeping (bokføringsloven) typically 5 years | Annual review; anonymise passenger/driver identifiers after the accounting period |
| Safety events + linked support tickets | Incident investigation, insurance, legal claims | Review per case; do not bulk-delete |
| Support tickets (non-safety) | Customer-service history | Close + anonymise after 3 years (manual job to be built) |
| Driver documents (licences etc.) | Regulatory requirement while driver is active | Delete on driver offboarding via GDPR erasure flow |
| Audit events | Security accountability | Keep; contains no message bodies |

## One-time cleanups (no longer run on every boot)

- `LEGACY_DRIVERS_PURGE=true` — deletes the legacy `drivers` collection once.
- `PURGE_SYNTHETIC_ON_STARTUP=true` — deletes synthetic/demo trips and users
  once. Reads are already protected by `_real_trip_filter` regardless.

Set the flag, deploy once, verify, then unset it.
