# KJAPP Admin API Contract

Stable API contract for the external **KJAPP Admin web app** (`admin.kjappap.no`) consuming the existing FastAPI + MongoDB backend. No new DB, no Supabase, no parallel admin logic — the admin web app calls the same `/api/*` endpoints the customer/driver apps use.

---

## 1. Production API base URL
- **Base URL:** `https://<api-host>/api`  (all routes are prefixed with `/api`; ingress routes `/api/*` → backend :8001)
- The admin frontend calls e.g. `GET {BASE}/admin/overview`.
- **OpenAPI schema:** `GET {BASE_HOST}/openapi.json` · Swagger UI `GET {BASE_HOST}/docs` (FastAPI auto-generated — use for typed client generation).

## 2. Authentication
- Same auth as customer/driver apps: **JWT Bearer** (HS256).
- Login: `POST /api/auth/login` `{email, password}` → `{token, user:{id,email,fullName,phone,role,driver_id}}`.
- Send on every admin request: `Authorization: Bearer <token>`. (Cookies are also set but cross-origin uses the **header**, not cookies.)
- Current identity: `GET /api/auth/me` → full user doc (role included).
- Brute-force protection on login (429 after repeated failures). 2FA: if `twofa_required` is returned, that account must use the web portal 2FA flow.
- **Admin bootstrap:** superadmin is seeded from env `ADMIN_EMAIL` / `ADMIN_PASSWORD`. In production `ADMIN_PASSWORD` must be ≥12 chars and non-default or startup aborts.

## 3. Roles / RBAC (server-enforced — authority)
- Roles: `superadmin`, `admin`, `fleet_owner`, `driver`, `user`.
- Guards: `require_admin` (admin|superadmin), `require_superadmin` (superadmin only), `require_fleet_owner` (fleet_owner|admin|superadmin).
- Errors: **401** missing/invalid/expired token · **403** authenticated but wrong role · **404/400** not found / bad id · **429** rate-limited.
- UI visibility is never the authority — all sensitive reads/writes are guarded server-side.

## 4. CORS
- Middleware: `allow_credentials=False`, `allow_methods=["*"]`, `allow_headers=["*"]` (Bearer header auth, no wildcard+credentials).
- Production origins (strict whitelist): `https://kjappapp.no`, **`https://admin.kjappapp.no` (CONFIRMED admin domain)**, `https://fleet.kjappapp.no`.
- Dev also allows localhost 3000/5173/4173/3001.

## 5. Pagination (standardized this round)
List endpoints accept `?page=<1..>&page_size=<1..200>` and return:
```
{ "items": [...], "page": 1, "page_size": 50, "total": 123, "total_pages": 3, "<legacy_key>": [...] }
```
`<legacy_key>` (e.g. `trips`, `drivers`, `users`, `vehicles`, `documents`, `events`, `tickets`) mirrors `items` for backward compatibility. **Prefer `items` + `total`/`total_pages`.**

## 6. Endpoint table (all under `/api`, all `require_admin` unless noted)

| Endpoint | Method | Role | Purpose | Query params | Response (top-level) | Paginated |
|---|---|---|---|---|---|---|
| `/admin/overview` | GET | admin | Dashboard KPIs | — | `{fleets,drivers,trips,finance,support,as_of}` | no |
| `/admin/live` | GET | admin | Live ops board | — | `{drivers[],trips[],as_of}` | no (poll) |
| `/admin/analytics` | GET | admin | Charts/metrics | `days`(1–90) | `{days,metrics,series[],hours[24],top_drivers[]}` | no |
| `/admin/finance` | GET | admin | Finance totals + series + per-fleet | `days`(1–180) | `{days,totals,series[],fleets[],as_of}` | no |
| `/admin/finance/export` | GET | admin | CSV export | `days` | `text/csv` (;-delimited, BOM) | file |
| `/admin/trips-full` | GET | admin | Rides table | `status`(active\|completed\|cancelled), `q`, `date_from`,`date_to`(YYYY-MM-DD), `payment_status`, `page`,`page_size` | `{items/trips,...page}` | **yes** |
| `/admin/trips/{trip_id}/timeline` | GET | admin | Ride lifecycle events | — | `{trip_id,status,events[]}` | no |
| `/admin/trips/{trip_id}/intervene` | POST | admin (**superadmin** for `in_trip` cancel) | Manual intervention on stuck ride (audited, `reason` ≥3 chars after trim, atomic status guard → 409 on race/invalid transition) | body `{action: cancel_active\|release_driver\|adjust_price, reason, price?}` | `{ok,action,status,...}` | — |
| `/admin/service-areas` | GET | admin | Polygon service areas + enforcement state | — | `{items/service_areas[],total,enforced}` | no |
| `/admin/service-areas` | POST | admin | Create polygon area (audited) | body `{name,polygon:[[lng,lat],...] or GeoJSON Polygon,active?}` | area doc `{id,name,polygon(closed ring),active,created_by/at,updated_by/at}` | — |
| `/admin/service-areas/{id}` | PATCH | admin | Update name/polygon/active (audited) | body `{name?,polygon?,active?}` | area doc | — |
| `/admin/service-areas/{id}` | DELETE | admin | Delete area (audited; prefer `active:false` to keep history) | — | `{ok}` | — |
| `/admin/trips` | GET | admin | Raw trips (legacy) | `limit` | `{trips[]}` | no |
| `/admin/drivers-full` | GET | admin | Drivers table | `status`(approved\|pending\|online), `q`, `fleet_id`, `page`,`page_size` | `{items/drivers,...page}` | **yes** |
| `/admin/drivers` | GET | admin | Raw drivers (legacy) | — | `{drivers[]}` | no |
| `/admin/pending-drivers` | GET | admin | Drivers awaiting approval | — | `{drivers[]}` | no |
| `/admin/drivers/{user_id}/approve` | POST | admin | Approve/unapprove (audited) | body `{approved}` | `{ok}` | — |
| `/admin/drivers/{user_id}/set-status` | POST | admin | Approve/suspend (audited) | body `{approved}` | `{ok}` | — |
| `/admin/driver-invites` | GET/POST | admin | List/create driver invites | — | `{invites[]}` / invite doc | no |
| `/admin/users` | GET | admin | Customers/all users | `q`, `status`(active\|disabled), `page`,`page_size` | `{items/users,...page}` | **yes** |
| `/admin/vehicles` | GET | admin | Vehicles table | `q`, `vehicle_type`, `page`,`page_size` | `{items/vehicles,...page}` | **yes** |
| `/admin/documents` | GET | admin | Compliance docs + expiry status | `scope`, `q`, `page`,`page_size` | `{items/documents,...page,scopes[],summary{VALID,EXPIRING,EXPIRED,PENDING,REJECTED}}` (each doc has `review_status`,`expiry`,`compliance`) | **yes** |
| `/admin/documents/{file_id}/review` | POST | admin | Approve/reject/set expiry (audited) | body `{status(valid\|rejected\|pending),expiry?,reason?}` | `{ok,review_status}` | — |
| `/admin/fleets` | GET/POST | admin | List/create fleet (create audited) | — | `{fleets[]}` / fleet doc | no |
| `/admin/fleets-full` | GET | admin | Fleets table | `status`, `q` | `{fleets[]}` | no (≤300) |
| `/admin/fleets/{fleet_id}` | GET | admin | Fleet detail | — | `{fleet,drivers[],commission_history[],audit[],payouts[]}` | no |
| `/admin/fleets/{fleet_id}/suspend` | POST | admin | Suspend fleet (audited) | body `{reason?}` | `{ok}` | — |
| `/admin/fleets/{fleet_id}/reactivate` | POST | admin | Reactivate (audited) | — | `{ok}` | — |
| `/admin/fleets/{fleet_id}/commission` | POST | admin | Set commission (audited, versioned) | body `{commission_rate,reason?}` | `{ok}` | — |
| `/admin/fleets/attach-driver` | POST | admin | Assign driver→fleet (audited) | body `{fleet_id,driver_user_id}` | `{ok}` | — |
| `/admin/support/tickets` | GET/POST | admin | Support tickets | GET: `status`,`category`,`page`,`page_size` | `{items/tickets,...page}` / ticket | **yes** |
| `/admin/support/tickets/{id}` | PATCH | admin | Update status/priority/note (status audited) | body `{status?,priority?,note?}` | `{ok}` | — |
| `/admin/settings` | GET | admin | Platform settings | — | `{default_commission,ride_classes,features,updated_at}` | no |
| `/admin/settings` | PATCH | **superadmin** | Update settings (audited) | body `{default_commission?,ride_classes?,features?}` | `{ok}` | — |
| `/admin/audit-log` | GET | admin | Audit events | `entity_type`, `page`,`page_size` | `{items/events,...page}` | **yes** |
| `/admin/search` | GET | admin | Global search (NEW) | `q` (≥2 chars) | `{query,trips[],drivers[],customers[],fleets[]}` | no (≤10/group) |
| `/admin/refunds` | GET | admin | List refunds | `status`, `page`,`page_size` | `{items/refunds,...page}` | **yes** |
| `/admin/refunds` | POST | admin | Create refund (idempotent, audited, Stripe if charge exists) | body `{trip_id,amount?,reason}` | refund doc | — |
| `/admin/transactions` | GET | admin | Ledger derived from trips/refunds/payouts | `type`(FARE\|REFUND\|PAYOUT), `date_from`,`date_to`, `fleet_id`, `page`,`page_size` | `{items/transactions,...page}` | **yes** |
| `/admin/bonus-campaigns` | GET/POST/PATCH/DELETE | admin | Driver bonus campaigns | — | campaign docs | no |
| `/admin/bonus-payouts` | GET | admin | Bonus payouts | — | `{payouts[],total_kr}` | no |
| `/admin/payouts` | GET | admin (`finance`) | Admin-wide payout list (fleet+driver) | `scope`(fleet\|driver\|all), `status`, `fleet_id`, `driver_id`, `page`,`page_size` | `{items/payouts,...page}` | **yes** |
| `/admin/payouts/run` | POST | admin (`finance`) | Create payout run for a period — **registers amounts owed, moves no money**. Aggregates completed+paid+non-cash trips per fleet (default) or driver, minus refunds/commission; trips are claimed atomically so overlapping runs cannot double-pay | body `{period_start,period_end,scope?(fleet\|driver),fleet_id?/driver_id?,idempotency_key?}` or `Idempotency-Key` header (default key: scope+period+filter) | `{ok,idempotent_replay,run_id,scope,period_start,period_end,status,payouts[],totals{gross,commission,net,trips,payouts},skipped{}}`; replay of a completed run returns the original result, same key with different params or a run in progress → 409 | — |
| `/admin/payouts/{payout_id}/mark-paid` | POST | admin (`finance`) | Register an externally executed payout as paid — **no transfer is initiated**. Atomic pending/processing → paid | body `{reference (required),scope?}` | `{ok,payout}`; already paid/other state → 409, unknown → 404 | — |
| `/admin/admin-users` | GET | **superadmin** | List admin/superadmin accounts (no secrets) | — | `{users[],available_permissions[]}` | no |
| `/admin/users/invite` | POST | **superadmin** | Invite admin/superadmin: random unknown password, `must_reset_password`, forced 2FA enrolment, one-time hashed setup token (72h, existing password-reset mechanism) sent by e-mail only — never in the response | body `{email,full_name,role?(admin\|superadmin),permissions?}` (admin default permissions: `["operations"]`; superadmin permissions always full/`null`) | `{ok,id,email,role,permissions,must_reset_password,totp_required,setup_email_sent,setup_expires_at}`; duplicate e-mail → 409 | — |
| `/admin/users/{user_id}` | PATCH | **superadmin** | Change admin role/permissions, disable/reactivate (audited, sessions invalidated on role change/disable). Cannot change own role, disable self, or demote/disable the last active superadmin (409) | body `{role?,permissions?,disabled?,full_name?,reason?}` | `{ok,user}` | — |
| `/superadmin/fleet-applications` | GET | **superadmin** | Løyvehaver applications | `status?` | `{applications[]}` | no |
| `/superadmin/fleet-applications/{id}` | GET | superadmin | Application detail | — | application doc | no |
| `/superadmin/fleet-applications/{id}/approve` | POST | superadmin | Approve application | body | `{ok}` | — |
| `/superadmin/fleet-applications/{id}/reject` | POST | superadmin | Reject application | body | `{ok}` | — |

Fleet-owner–scoped (role `fleet_owner`, self fleet only): `/fleet/me`, `/fleet/overview`, `/fleet/drivers`, `/fleet/payouts`, `/fleet/export/monthly`, `/fleet/driver-invites`.

## 7. Ride status enum (single source of truth — same record for customer/driver/admin)
`searching` → `booking` → `driver_on_way` → `at_pickup` → `in_trip` → `arrived` → (`completed`|`rated`); cancellations: `cancelled` (by customer/system), `cancelled_by_driver`.
- **Active** = `searching,booking,driver_on_way,at_pickup,in_trip`.
- **Completed/earning** = `arrived,completed,rated`.
Do **not** define a second admin status model. Timeline timestamps: `created_at`, `driver_route_started_at`, `at_pickup_at`, `trip_started_at`, `arrived_at`, `rated_at`, `cancelled_at`.

## 8. Driver online-state source of truth
`users` doc fields on driver: `online` (bool), `last_lat/last_lng/last_heading`, `last_location_at`, `online_at`. Set by driver app via `POST /api/driver/online` and `POST /api/driver/location`. Online duration is derived from `driver_sessions`. Admin markers: derive AVAILABLE/ON_TRIP/OFFLINE from `online` + presence of an active trip in `/admin/live`.

## 9. Finance source of truth (backend computes; admin must NOT recompute)
- **GMV**: sum of `trips.price` for finished trips.
- **KJAPP commission/revenue**: `price * platform_commission` (platform_settings.default_commission, default 0.10).
- **Driver earnings**: `price * (1 - commission)`.
- **Fleet commission**: per-fleet `fleets.commission_rate` (versioned in `commission_rules`).
- Tips/refunds/failed/authorized/captured: see Blockers — no dedicated transactions ledger endpoint yet.
Collections: `trips`, `fleets`, `commission_rules`, `fleet_payouts`, `driver_payouts`, `bonus_payouts`, `payment_transactions`, `payment_methods`.

## 10. Fleet / licence-holder relationship model
- `fleets` = licence holder/fleet (this backend treats them as one). Fields: `name, org_number, owner_user_id, commission_rate, status(active|suspended), created_at`.
- Driver→fleet link: `users.fleet_id` (string = fleet `_id`).
- Fleet owner user: `users.role="fleet_owner"`, `users.fleet_id` set.
- Applications intake: `fleet_applications` (public submit → superadmin review).

## 11. Realtime strategy for Live Ops
- No WebSocket/SSE. `/admin/live` and `/admin/overview` are **read snapshots** with an `as_of` timestamp.
- **Recommended polling:** `/admin/live` every **5s**, `/admin/overview` every **30s**, tables on demand. Use `as_of` to show freshness. Do not fake realtime.

## 12. Known missing endpoints / backend blockers
- **Payouts management:** implemented (`GET /admin/payouts`, `POST /admin/payouts/run`, `POST /admin/payouts/{id}/mark-paid`, finance permission). Limitations: register-only — no bank/Stripe transfer is initiated, and card fares already settle via Stripe Connect destination charges, so a run must be reconciled against Stripe before paying through another rail; one recipient scope (fleet *or* driver) per run; cash trips are excluded (already collected by the driver); a run that crashes mid-way stays `processing` with its claimed trip ids on the `payout_runs` document and needs manual recovery (release `trips.payout_run_id` claims / delete the run doc) before the same key can retry. Legacy `/admin/control/payouts` (Stripe payout visibility) and `/admin/control/admin-users` (create/list/update) remain available.
- **Admin user management:** implemented (`GET /admin/admin-users`, `POST /admin/users/invite`, `PATCH /admin/users/{id}`, superadmin only; env-seeded superadmin via `ADMIN_EMAIL`/`ADMIN_PASSWORD` remains the bootstrap). Limitations: the setup link points at `{ADMIN_SETUP_WEB_BASE|PASSWORD_RESET_WEB_BASE|https://kjappapp.no}/reset-password/{token}` (existing reset page/flow); if the invite e-mail fails (`setup_email_sent:false`) the account exists and the invitee must use forgot-password — there is no resend-invite endpoint yet.
- **Pricing versioning UI:** pricing lives in `platform_settings` (ride_classes multipliers + default_commission), commission changes are versioned in `commission_rules`. Polygon service areas now exist (see below); pricing-area circles in `pricing.areas` remain a separate pricing-override mechanism.
- **Service areas (polygon):** collection `service_areas` (`{name, polygon:[[lng,lat],...] closed ring, active, created_by/at, updated_by/at}`), CRUD under `/admin/service-areas` (require_admin, audited as `service_area.create/update/delete`). Validation: ≥3 unique points, lng −180..180 / lat −90..90, finite numbers, ≤500 points, area > 0, ring auto-closed, GeoJSON Polygon/Feature accepted (holes rejected), boundary counts as inside. **Enforcement is opt-in and OFF by default:** superadmin toggles `PATCH /admin/settings {"features":{"service_areas_enforced":true}}`. When on **and** ≥1 active area exists, `POST /trips/estimate` and `POST /trips/request` reject pickups outside all active areas with **422**; when off or no active areas, flow is unchanged. This is independent of the legacy Oslo radius gate (`KJAPP_SERVICE_AREA_ENFORCE`, `GET /service-area` also reports `polygon_enforced`/`active_polygon_areas`). Admin-web: simple list + coordinate-textarea create form at `/service-areas` (no map editor).
- **Manual ride intervention:** `POST /admin/trips/{trip_id}/intervene` with `action=cancel_active|release_driver|adjust_price`, mandatory `reason` (≥3 chars after trim → 422), audit (`trip.operator_cancel`/`trip.release_driver`/`trip.adjust_price`), push to customer/driver. `cancel_active` allowed from `payment_authorizing,searching,booking,driver_on_way,at_pickup` (any admin); cancelling `in_trip` is **superadmin-only** (403 for admin) and sets `requires_manual_settlement` without auto-releasing the card hold — other cancels release the reservation and the driver's `active_trip_id` lock. `release_driver` only from `driver_on_way,at_pickup` with a driver; trip returns to `searching` with a fresh bounded search window (`search_deadline_at` in response) and the released driver excluded via `offer_history`. All transitions are atomically guarded on observed status+driver; invalid/racing transitions → **409**.
- **Vipps:** not configured (`features.vipps=false`). Stripe keys present in env (test mode); per-trip charges are not currently captured, so refunds default to audited back-office records (`provider:"manual"`) unless a `stripe_payment_intent`/`charge_id` is stored on the trip.
- **Hostname:** CONFIRMED `admin.kjappapp.no` (double p). CORS locked to it. Frontend deploy/DNS/SSL/Vercel happens **outside this backend workspace** — not deployed/verified here.

## 13. Changes made (backend hardening)
Round 1:
- Standardized pagination (`items/page/page_size/total/total_pages`) + `page`/`page_size` on: `trips-full`, `drivers-full`, `users`, `vehicles`, `documents`, `audit-log`, `support/tickets`.
- New filters: trips-full `date_from`/`date_to`/`payment_status`; drivers-full `fleet_id`; vehicles `vehicle_type`; support `category`; users `q`/`status`.
- New `GET /admin/search` global search (RBAC admin+).
- Audit added: `driver.approve`/`driver.suspend`, `driver.fleet_assign`, `fleet.create`.
- CORS + admin dev origins.

Round 2 (next action items):
- **Refunds:** `POST /admin/refunds` (idempotent — tracks `trips.refunded_total`/`refund_status`, prevents double/over-refund, attempts Stripe if a charge/intent is stored, else audited `manual` record) + `GET /admin/refunds`. Audit `refund.create`. New collection `refunds`.
- **Transactions ledger:** `GET /admin/transactions` — unified FARE/REFUND/PAYOUT rows derived from real `trips` + `refunds` + `fleet_payouts`/`bonus_payouts`, with `type`/date/fleet filters + pagination (default last 30 days).
- **Document compliance:** `GET /admin/documents` now returns per-doc `review_status`/`expiry`/`compliance` (VALID/EXPIRING(≤30d)/EXPIRED/PENDING/REJECTED) + a `summary` count object; new `POST /admin/documents/{file_id}/review` (audit `document.review`).
- **CORS locked** to confirmed `admin.kjappapp.no`.

## 14. Authenticated phone OTP (#189)
- `POST /api/auth/phone/send-otp` (auth) `{phone}` -> `{ok, challenge_id, phone (E.164, +47 default), expires_in: 600, channel}`; `dev_code` only for the internal fallback in development/test.
- `POST /api/auth/phone/verify-otp` (auth) `{phone, code, challenge_id?}` -> `{ok, phone, phone_verified, phone_verified_at}`; sets `phone`/`phone_e164`/`phone_verified`/`phone_verified_at`. 409 if the number is verified on another account.
- Env (production/staging; QA uses `QA_` prefix): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`. Missing config fails closed (503) outside development/test. Distinct from unauthenticated customer login OTP (`/api/auth/customer/otp/*`). See `docs/CUSTOMER_PHONE_AUTH.md`.
