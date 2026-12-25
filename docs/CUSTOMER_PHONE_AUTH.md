# Customer phone authentication

Customer phone login uses Twilio Verify in the existing FastAPI/MongoDB backend.
Driver remains invite-only with no public OTP registration or social signup.

## Configuration

QA uses only these dedicated variables:

- `QA_CUSTOMER_OTP_ENABLED=true`
- `QA_CUSTOMER_OTP_SIGNUP_ENABLED=true` when registration is ready for QA
- `QA_TWILIO_ACCOUNT_SID`
- `QA_TWILIO_AUTH_TOKEN`
- `QA_TWILIO_VERIFY_SERVICE_SID`

Production uses the same names without `QA_`. Keep the QA Verify service
separate from production. Never commit their values. Configure Norway delivery,
provider fraud protection and account spending limits before real SMS testing.

`GET /api/auth/customer/otp/config` reports whether login and signup are enabled
and supplies the current legal version. Both features remain off when provider
credentials are absent. Signup has an additional explicit feature flag.

## Flow and account ownership

Old clients send only a phone number and can log in to an existing, unique
Customer account. They do not create accounts for unknown numbers.

New clients can explicitly select phone registration, provide a name/email and
accept the current terms. These details are stored in a five-minute challenge;
no account or login session is created until Twilio approves the bound code.
An existing phone logs into its original Customer account without overwriting
name/email. An unknown phone creates only role `user`. Existing email accounts
are not silently linked or taken over. Email remains unverified by SMS.

`phone_e164` is the canonical verified login number. A partial unique index
protects Customer phone identities, while legacy formatting is supported until
the first successful verification. Editing a display phone does not replace a
verified login number. Concurrent signup, duplicate legacy phones, replayed or
expired challenges, disabled accounts and second-factor requirements are checked.

## Validation before enabling

Run `backend/tests/test_customer_otp.py` and
`scripts/customer-phone-signup-ui.test.cjs`. Tests isolate the provider and never
send SMS. After provider setup, test a permitted phone with a controlled SMS
budget, verify signup and an existing account, and check that invalid codes and
replays fail. SMS config flags alone do not prove real delivery.

## Authenticated phone verification (#189)

Separate from login/signup above, a signed-in user can verify ownership of a
phone number (`backend/twilio_verify.py`, same Twilio Verify service):

- `POST /api/auth/phone/send-otp` (auth) `{phone}` ->
  `{ok, challenge_id, phone, expires_in: 600, channel}`. Numbers are
  normalized to E.164 (bare Norwegian numbers get `+47`).
- `POST /api/auth/phone/verify-otp` (auth) `{phone, code, challenge_id?}` ->
  `{ok, phone, phone_verified: true, phone_verified_at}` and sets `phone`,
  `phone_e164`, `phone_verified`, `phone_verified_at` on the user. A number
  already verified on another account returns 409.

Production/staging/QA require `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and
`TWILIO_VERIFY_SERVICE_SID` (QA: `QA_`-prefixed names, separate Verify
service). Without them the endpoints fail closed (503) outside
development/test, where an internal fallback returns a `dev_code` (SHA-256
hashed at rest, 10-minute TTL, max 5 attempts, never logged). `dev_code` is
never returned in production/staging/QA. Sends/verifies are rate-limited per
IP, per user and per phone; expired, exhausted or replayed challenges fail
closed. Tests: `backend/tests/test_phone_otp.py` (Twilio HTTP mocked).
