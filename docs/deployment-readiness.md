# MedReach Deployment Readiness & Doctor Availability Guide

> **Important:** The Render + Neon production deployment is **planned and not yet verified live**. Never run development seeds or test fixtures against production databases.

---

## 1. Planned Render + Neon Architecture

- **Build command:** `npm run install:deps && npm run build`
- **Pre-deploy / Migration command:** `npm run migrate:production` (runs `node scripts/migrate.js production`, applying all pending forward-only migrations in `server/migrations/`).
- **Start command:** `npm start` (serves both `/api/*` and the compiled `client/dist/` React SPA via `createFrontendRouter`).

### Production Runtime Characteristics Verified in Code

- **Proxy & Cookies (`server/src/app.js`, `server/src/session/session.js`):**
  - `app.set('trust proxy', 1)` is enabled when `NODE_ENV=production`.
  - Session cookies (`medreach.sid`) use `httpOnly: true`, `sameSite: 'lax'`, `secure: env.NODE_ENV === 'production'`, `maxAge: 24h`, backed by PostgreSQL (`connect-pg-simple` on `user_sessions`).
- **Database TLS (`server/src/config/database.js`):**
  - Non-local production hosts require `DATABASE_SSL=true` (`rejectUnauthorized: true`; optional `DATABASE_SSL_CA` PEM).
  - URL query overrides (`sslmode`, `ssl`, etc.) in `DATABASE_URL` are rejected so TLS settings come strictly from `DATABASE_SSL` / `DATABASE_SSL_CA`.
- **Durable Google OIDC Replay Protection (`1791100000000_add-durable-google-nonces.js`):**
  - Google OIDC nonces are hashed (SHA-256) and stored in PostgreSQL (`google_auth_nonces`) and consumed atomically, surviving backend restarts and multi-worker instances.
- **SPA History Routing (`server/src/middleware/frontend.js`):**
  - Serves `client/dist/index.html` for all UI routes including `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/google/onboarding`, `/profile`, `/doctors`, `/doctor/*`, and `/admin/doctor-verifications`.

---

## 2. Required Production Environment Variables

| Variable | Purpose / Requirement |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | Injected by Render (default `3000`) |
| `DATABASE_URL` | Neon PostgreSQL connection string (no `?sslmode=` overrides) |
| `DATABASE_SSL` | `true` for Neon |
| `SESSION_SECRET` | Random secret (`>= 32` characters) |
| `APP_BASE_URL` | Exact HTTPS public origin (e.g. `https://medreach.onrender.com`) for verification/reset links |
| `OTP_HMAC_SECRET` | Random secret (`>= 32` characters) for keyed HMAC mobile OTP hashing |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth Web Client ID (add production origin to Authorized JavaScript Origins) |
| `BREVO_API_KEY` | Brevo Transactional Email API key |
| `BREVO_SENDER_EMAIL` | Verified Brevo sender email |
| `BREVO_SENDER_NAME` | Sender display name (e.g. `MedReach`) |
| `REQUIRE_VERIFIED_EMAIL` | `false` initially; set `true` once Brevo delivery is verified live |
| `REQUIRE_VERIFIED_MOBILE` | `false` until TRAI DLT + SMS OTP provider is configured and verified |
| `JAAS_APP_ID`, `JAAS_API_KEY_ID`, `JAAS_PRIVATE_KEY_BASE64` | JaaS video consultation credentials |

---

## 3. Why Doctors May Be Absent or Unavailable After Deployment

1. **Production databases start empty:** `server/scripts/seed-public-discovery.js` (`npm run seed`) explicitly throws if `NODE_ENV === 'production'`. No doctors exist in a fresh Neon database until doctors register or are onboarded.
2. **Approval gate (`publicDoctorRule`):** Public discovery (`GET /api/doctors`) only returns doctors where `u.role = 'doctor'`, `u.is_enabled = TRUE`, and `dv.status = 'approved'`. Newly registered doctors start in `pending` status and remain hidden until:
   - They upload mandatory credential certificates (`registration_certificate`, `degree_certificate`, and `specialization_certificate` when specializations are listed), and
   - An Admin (bootstrapped via `server/src/services/admin-bootstrap.service.js`) approves them in `/admin/doctor-verifications`.
3. **Future availability slots required:** Approved doctors are still unbookable (`nextAvailableSlot: null`) until they create `availability_blocks` or recurring availability rules (extended by `recurring-availability-extender.job.js`).
4. **Local development seed expiry:** In local development, `npm run seed` (`seed-public-discovery.js`) creates synthetic doctors with `nonLoginSeedHash` and one-time slots at `dayOffset: 1` and `dayOffset: 3`. After 3 days, those synthetic slots expire and doctors appear without upcoming slots unless new blocks are added.
