# Brevo Transactional Email Setup (Local Development)

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

MedReach uses Brevo's REST API (`POST https://api.brevo.com/v3/smtp/email`) via native `fetch` in [delivery-provider.js](../server/src/services/delivery-provider.js) for email verification and password reset emails.

## 1. Configure Brevo

1. Create a Brevo account and verify a sender email address under **Senders, Domains & Dedicated IPs**.
2. Generate a restricted API key with **Transactional Email** permission only.

## 2. Environment Variables (`server/.env`)

Never commit `server/.env` or expose `BREVO_API_KEY`. Add:

```env
APP_BASE_URL=http://localhost:5173
BREVO_API_KEY=your-restricted-brevo-api-key
BREVO_SENDER_EMAIL=your-verified-sender@example.com
BREVO_SENDER_NAME=MedReach
```

When `BREVO_API_KEY` or `BREVO_SENDER_EMAIL` is missing or invalid, MedReach safely falls back to `createUnconfiguredEmailProvider()` (`503 DELIVERY_PROVIDER_UNAVAILABLE`).

## 3. Development-Only Smoke Test

Run explicitly from `server/` (never exposed as an HTTP endpoint and blocked in `NODE_ENV=production`):

```bash
node --env-file-if-exists=.env scripts/smoke-test-brevo.js
```

This sends a single harmless test email to `BREVO_SENDER_EMAIL` and reports whether Brevo accepted the request (`messageId`) or returned a sanitized HTTP status / allowlisted provider error code.

## 4. Morning Troubleshooting Checklist (If Smoke Test Is Rejected with 401 / 403)

1. Run `node --env-file-if-exists=.env scripts/smoke-test-brevo.js` from `server/` to inspect the sanitized `providerDiagnostic` (`providerStatus` and allowlisted `providerCode`).
2. Check **Brevo Security -> Authorized IPs** (either disable strict IP allowlisting for local development or authorize your current public IP).
3. Confirm **Transactional Email** service is activated in your Brevo account (not suspended or pending account validation).
4. Verify `BREVO_API_KEY` is a valid **v3 REST API key** (not an SMTP relay password) with Transactional Email permission.
5. Verify `APP_BASE_URL` uses `http://` or `https://` matching your running frontend (`http://localhost:5173` locally).
6. Send one authorized test message via the smoke-test script and confirm inbox delivery manually.
