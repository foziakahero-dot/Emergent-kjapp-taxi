# SNAR App Store Release Readiness

Status: audit in progress. This document is a release checklist, not evidence that the app is production-ready.

## Working rules
- Work only on `chore/snar-appstore-release-readiness` until changes are reviewed.
- Do not merge into the QA or production branch without explicit approval.
- Do not change live Stripe mode, production secrets, DNS, hosting, or Apple release settings during this audit.
- Never commit API keys, certificates, provisioning profiles, private customer data, or other secrets.
- Preserve the existing SNAR brand, app architecture, and backend.

## Known repository context
- QA base branch: `qa/snar-v10-phase5-staging-e2e`
- QA base commit: `f38211ceeafd1365e7cceea10f7fedbd7692710b`
- Draft PR #187 contains newer customer, driver, admin, and backend updates. It explicitly requires validation before merge.
- PR #190 concerns beta registration; it is not the iOS app release itself.

## Release gates

### 1. App identity and build configuration
- [ ] Confirm customer and driver app entry points and package structure.
- [ ] Confirm iOS bundle identifiers, app names, icons, splash screens, version/build numbers.
- [ ] Confirm Expo SDK, React Native versions, EAS configuration and build profiles.
- [ ] Confirm production API base URL is explicit and does not point to QA.
- [ ] Confirm environment variables are documented by name only; no secret values committed.

### 2. Customer app
- [ ] Sign-up, login, logout, password/OTP flows as implemented.
- [ ] Location permission, map loading, pickup/dropoff selection.
- [ ] Fare estimate, category selection, booking and cancellation.
- [ ] Booking status updates and driver tracking.
- [ ] Trip sharing and emergency/support entry points.
- [ ] Accessibility, localization, empty/error/loading states.

### 3. Driver app
- [ ] Driver authentication and invited-driver restrictions.
- [ ] Driver profile and document status.
- [ ] Availability and incoming trip offers.
- [ ] Accept/decline, navigation handoff, pickup and trip completion.
- [ ] Earnings and trip history.
- [ ] Permission handling and background behavior.

### 4. Backend, payments and operations
- [ ] Validate customer-to-driver booking lifecycle end to end in QA.
- [ ] Validate 12% platform fee calculation and configurable overrides.
- [ ] Validate Stripe Connect test-mode charge, transfer, refund and reconciliation behavior.
- [ ] Confirm idempotency, webhook signature verification and duplicate-event handling.
- [ ] Confirm role-based access control, admin 2FA and audit logging.
- [ ] Confirm rate limiting, input validation, logging redaction and backup/restore.
- [ ] Confirm no test data, demo credentials or QA endpoints leak into production.

### 5. Privacy and App Review
- [ ] Privacy policy and support URLs are live and accurate.
- [ ] App privacy disclosures match actual SDKs, permissions and data flows.
- [ ] Account deletion flow and data-retention process are documented and tested.
- [ ] Permission prompts explain purpose and are requested in context.
- [ ] App Review notes and reviewer test account are ready through a secure process.
- [ ] Store screenshots, description, keywords, age rating and category are prepared.
- [ ] Confirm any transport, driver or operator claims are accurate and compliant.

### 6. Release validation
- [ ] Automated tests and static checks pass.
- [ ] Physical-device TestFlight test completed for customer and driver apps.
- [ ] Crash-free smoke test and full booking lifecycle passed.
- [ ] Production build signed through EAS with correct Apple credentials.
- [ ] App Store Connect metadata and compliance questions completed.
- [ ] Submit for review only after all release gates are signed off.

## Immediate next actions
1. Inspect monorepo structure, package manifests, app config and EAS profiles.
2. Inspect GitHub Actions workflows and current CI results.
3. Review draft PR #187 and validate its required checks; do not merge automatically.
4. Produce a blocker list with file paths and evidence before making code changes.
