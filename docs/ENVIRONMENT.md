# Environment and local runtime

Normal application configuration lives in ignored `server/.env` locally and an authorized secret store when deployed. Never copy credentials into docs, commands, client code, manifests or screenshots. This stabilization task preserves the existing `.env` byte-for-byte. `server/.env.example` is a template, not a replacement for configured credentials.

| Variable group | Actual purpose / safe policy |
| --- | --- |
| `NODE_ENV`, `PORT` | Development locally; production only for a deliberate built-app run. Server defaults to 3000. |
| `DATABASE_URL` | Existing development target: 127.0.0.1:55459, database postgres, role medreach_dev. Keep the complete secret URL private. |
| `DATABASE_SSL`, `DATABASE_SSL_CA` | false for approved local endpoint; true and certificate verification for external production PostgreSQL. Optional PEM CA, never disable certificate verification. Remove URL TLS overrides. |
| `TEST_DATABASE_URL` | Separate test shell only. Use `medreach_test` at `127.0.0.1:55459` as `medreach_tester` with no elevated flags or explicit role memberships. Follow the [read-only preflight](TESTING.md#read-only-preflight). No fallback to DATABASE_URL. |
| `SESSION_SECRET` | Random private secret of at least 32 characters. PostgreSQL sessions, 24-hour cookies. |
| `APP_BASE_URL` | Exact browser origin; localhost:5173 during Vite development, chosen HTTPS origin for deployment. Verification/reset links derive from it. |
| `GOOGLE_CLIENT_ID` | Google Web Client identity. Retrieved by the client through runtime API configuration; no client secret in Vite assets. |
| `EMAIL_PROVIDER` | gmail, brevo or disabled. Template defaults disabled to avoid accidental delivery; existing actual configuration is preserved. |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER_EMAIL`, `GMAIL_SENDER_NAME` | Gmail OAuth mail adapter. Credentials and refresh-token lifecycle are owner operations. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` | Optional alternative email adapter; not an additional required service. |
| `REQUIRE_VERIFIED_EMAIL` | Enable only after owner verifies real email delivery/recovery. |
| `REQUIRE_VERIFIED_MOBILE`, `OTP_HMAC_SECRET` | Mobile verification scope; real SMS delivery intentionally deferred. Keep requirement false until a real provider is approved and verified. |
| `PAYMENT_PROVIDER`, `PAYMENT_ENFORCEMENT` | razorpay / required for normal execution. Provider unavailability must fail closed for paid appointments. Never use a browser acceptance override as normal startup configuration. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Private Test Mode setup. Browser receives only the public key ID. Keep live keys out of this project checkpoint. Webhook secret is independent of API key secret. |
| `JAAS_APP_ID`, `JAAS_API_KEY_ID`, `JAAS_PRIVATE_KEY_BASE64`, `JAAS_TOKEN_TTL_SECONDS` | Server-side short-lived consultation token signing; private RSA key never reaches the browser. Default token duration 600 seconds. |
| `ARTICLE_COVER_STORAGE_DRIVER`, `ARTICLE_COVER_MAX_STORAGE_BYTES` | postgres for durable production covers; aggregate default 67,108,864 bytes. Local/memory storage is unsuitable for persistent hosted data. |
| `ARTICLE_COVER_LOCAL_DIR` | Local storage adapter only, not required for PostgreSQL covers. |
| `MEDICAL_NEWS_SYNC_ENABLED`, `MEDICAL_NEWS_SYNC_INTERVAL_MS` | Explicit scheduler enablement on a designated instance, default off and 1,800,000 ms. No uptime guarantee on a sleeping host. |
| `DOCSENTRY_URL`, `DOCSENTRY_AUTH_TOKEN` | Intentionally unset. Experimental client is not imported into normal upload routes. |
| `DEMO_PROVISION_MANIFEST` | Private non-secret reviewed target/backup manifest for explicit provisioning only; not a startup requirement. |

Node **24.20.0** is the local verified runtime and is recorded in `.node-version`. Install the lockfiles with `npm run install:deps`, then `npm run build`. Package scripts, rather than ad-hoc commands, are the supported entry points. Vite proxies `/api` to port 3000; use `npm run dev:server` and `npm run dev:client` in separate terminals. Production serves the compiled SPA and API from `npm start` with deliberately injected production environment.

Changing an environment file does not update an existing process. Stop only the identified task-owned API, restart with the ordinary package command, check `/api/health`, and verify the effective policy/database identity without dumping secrets. Never kill unrelated Node processes or replace `.env` to resolve a mismatch. Keep test/acceptance listeners on separate loopback ports and close them afterward.

## Observed local privilege blocker

The existing medreach_dev development role was found to have superuser/create-database/create-role privileges during final verification. The new provisioner deliberately refuses it, including local planning, rather than weakening its least-privilege guard. No role, credential or development data was changed. Restricted medreach_tester provisioning passes in disposable schemas. Before local write provisioning or deployment, the owner must review database ownership/recovery and arrange an approved restricted role; do not copy the local privileged role configuration to production. This is an observed blocker, not a failed seed requiring reset.
