# MedReach — Authentication, Verification & Doctor Onboarding Morning Handoff

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

**Branch:** `feat/auth-onboarding`

---

## 1. Implemented

### Phase C2.1 — Brevo Transactional Email Adapter (`a2d1bf0`)
- Added `createBrevoEmailProvider` (`server/src/services/delivery-provider.js`) using native `fetch` to `POST https://api.brevo.com/v3/smtp/email` with an `8000ms` `AbortController` timeout, `APP_BASE_URL` HTTP/HTTPS validation, and sanitized `providerDiagnostic` codes (`ALLOWED_BREVO_ERROR_CODES`).
- Added `server/scripts/smoke-test-brevo.js` and `docs/brevo-email-setup.md`.

### Phase C2.2 & C2.3 — Email Verification & Password Recovery (`b47d917`)
- Added staged enforcement flags `REQUIRE_VERIFIED_EMAIL` and `REQUIRE_VERIFIED_MOBILE` (both default `'false'`) in `server/src/config/env.js`, `server/.env.example`, and `server/src/middleware/authorize-roles.js`.
- Added best-effort initial verification email dispatch on registration (`sendInitialEmailVerificationIfConfigured`), matching-email `email_verified_at` update on explicit Google linking, and `ContactVerificationCard` in `PatientProfilePage` and `DoctorAccountProfilePage`.
- Added `<meta name="referrer" content="no-referrer" />` in `client/index.html` and URL `?token=` stripping via `window.history.replaceState` in `VerifyEmailPage.jsx` and `ResetPasswordPage.jsx`.

### Phase C3 — Mobile Ownership Verification Preparation (`47ea559`)
- Added keyed HMAC-SHA256 OTP hashing (`resolveOtpHmacSecret`, `hashOtpSecret`) using `OTP_HMAC_SECRET` in `server/src/security/contact.js`, `account-verification.service.js`, and `account-verification.repository.js`.
- Added English & Hindi Mobile OTP UI (`Send OTP`, 6-digit OTP input, `Verify OTP`, verified/unverified badges, safe `503` unavailable handling) to `ContactVerificationCard.jsx`.
- Added `docs/sms-otp-setup.md` documenting TRAI DLT requirements (`₹5,000 + 18% GST`), provider options (MSG91, Twilio Verify, AWS SNS), `OTP_HMAC_SECRET`, and `REQUIRE_VERIFIED_MOBILE=false`.
- **Decision:** No SMS provider was purchased or mocked; `createUnconfiguredSmsProvider()` remains active and fails closed with `503 DELIVERY_PROVIDER_UNAVAILABLE`.

### Phase D — Mandatory Doctor Credentials & Concurrency Protection (`895a55a`)
- Enforced server-side mandatory credential documents (`registration_certificate`, `degree_certificate`, and `specialization_certificate` when `doctor_specializations` exist) in `verification.repository.js` before `submit` and `approve`, while allowing `reject` for incomplete requests and preserving existing approved legacy doctors without retroactive backfill.
- Bumped `doctor_verifications.version` atomically inside `upload` and `deleteForDoctor` in `doctor-credential.repository.js` (with `FOR UPDATE OF u, p` lock ordering) so concurrent document edits invalidate stale admin approvals with `409 VERIFICATION_CONFLICT`.
- Updated `DoctorVerificationPage.jsx` and `AdminDoctorVerificationsPage.jsx` with English & Hindi required-certificate checklists and missing-document feedback.

### Phase E — Security Hardening (`d55a6f5`)
- Added forward-only migration `server/migrations/1791100000000_add-durable-google-nonces.js` (`google_auth_nonces` table) and moved Google OIDC nonce issuance/consumption to PostgreSQL (`SHA-256` hashed, atomic `UPDATE ... WHERE consumed_at IS NULL ... RETURNING`) so replay protection survives backend restarts and concurrent requests.
- Bounded `createRateLimiter` bucket map growth (`server/src/middleware/rate-limit.js`) and added `registerLimiter` on `/api/auth/register/patient` and `/api/auth/register/doctor` (`server/src/routes/auth.routes.js`).

### Phase F — Deployment Readiness (`ff4bbbf`)
- Added missing `/google/onboarding` route to `createFrontendRouter` (`server/src/middleware/frontend.js`) for production SPA history fallback.
- Added `docs/deployment-readiness.md` explaining Render + Neon configuration and why deployed environments start with zero doctors or zero upcoming slots.

---

## 2. Verification Status

### Automated Tests & Checks
- `npm run lint` (client `oxlint` + server `oxlint`): **0 warnings, 0 errors**.
- `npm run build` (`vite build`): **passed**.
- `npm --prefix client test` (`vitest`): **22 test files, 195 tests passed**.
- `npm --prefix server test -- --maxWorkers=1` on fresh disposable PostgreSQL 17 (`127.0.0.1:55459`): **42 test files, 722 tests passed** (includes `16` applied migrations, durable Google nonce restart test, HMAC OTP & staged enforcement tests, and mandatory doctor credential lifecycle tests).
- Incremental migration `1791100000000` applied cleanly on top of existing `15`-migration local demo PostgreSQL 17 (`postgres` database), and fresh `16`-migration `migrate:up` verified on disposable databases.
- `git diff --check`: **clean**.

### Manually / Browser Verified (Local Dev Environment)
- Local PostgreSQL 17 (`127.0.0.1:55459/postgres`), backend (`http://localhost:3000`), and frontend (`http://localhost:5173`) remain running with all 16 migrations applied.
- Verified `/login` (Google button on Patient tab only, hidden on Doctor tab), `/forgot-password`, and `/register` in the browser without personal accounts or real email/SMS delivery.

### External Integrations Not Verified / Blocked
- **Brevo live email delivery:** Earlier smoke test returned HTTP `401`/`403` (`DELIVERY_PROVIDER_UNAVAILABLE`). Live email delivery is **not verified**. See `docs/brevo-email-setup.md`.
- **Google OAuth personal account sign-in:** Not executed by agent per instructions; owner confirmed earlier manual login/linking worked prior to overnight changes.
- **SMS OTP delivery:** No Indian DLT entity or SMS provider configured (`createUnconfiguredSmsProvider` active).
- **Render + Neon production deployment:** Planned only; not verified live.

---

## 3. Morning Action Items for Project Owner

1. **Brevo API key:** Verify/regenerate the Brevo Transactional Email API key in `server/.env` (`BREVO_API_KEY` + verified `BREVO_SENDER_EMAIL`) and run `node --env-file=server/.env server/scripts/smoke-test-brevo.js <test-recipient>` to confirm live email delivery.
2. **Manual Google sign-in check:** Test Patient Google sign-in, linking, and `/google/onboarding` on `http://localhost:5173` (now backed by durable PostgreSQL `google_auth_nonces`).
3. **Optional staged enforcement:** Keep `REQUIRE_VERIFIED_EMAIL=false` and `REQUIRE_VERIFIED_MOBILE=false` until Brevo and TRAI DLT + SMS OTP are live.
4. **Next branch (`feat/booking-payments`):** Once satisfied with `feat/auth-onboarding`, proceed to `feat/booking-payments`.
