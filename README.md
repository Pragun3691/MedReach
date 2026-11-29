# MedReach

MedReach is a full-stack healthcare discovery and remote-consultation project. Patients can find doctors, book appointments, and use supported consultation and follow-up features. Doctors manage availability, appointments, verification submissions, and consultation records. The integrated Medicine Marketplace supports catalog browsing, local carts, Razorpay Test Mode checkout and simulated fulfillment; Admins manage doctor verification, medicines, order status and medicine refunds.

This repository contains a React frontend and an Express API backed by PostgreSQL. The application is designed to serve the built frontend and API from one Node.js process in production.

## Project structure and technology

- `client/` — React 19, Vite, React Router 7, and Tailwind CSS 4 frontend.
- `server/` — Node.js ES modules, Express 5 API, PostgreSQL access through `pg`, and migrations managed by `node-pg-migrate`.
- `server/migrations/` — ordered PostgreSQL schema migrations.
- `server/scripts/` — migration, bootstrap, seed, and schema verification commands.
- `docs/doctor-verification.md` — doctor verification design, API, migration, local validation guidance, and explicit Admin bootstrap procedure.

Authentication uses `express-session` with PostgreSQL-backed sessions and Argon2id password hashing. The API uses role and ownership checks. Video consultation is integrated with JaaS through server-issued short-lived tokens; it requires JaaS credentials and has not been verified against a live provider as part of this documentation update.

## Project documentation

Current central-integration security, database recovery and verification evidence: [Central integration verification](docs/CENTRAL-INTEGRATION-VERIFICATION.md). Historical feature-branch test counts and security status are superseded only where that record provides newer evidence. The local `server/.env` now selects the existing development cluster at `127.0.0.1:55459`, database `postgres`, role `medreach_dev`; ordinary `npm start` was verified with that file. Keep test configuration separate: database tests require an explicitly injected `TEST_DATABASE_URL` targeting the dedicated test database and restricted role. Provider settings remain unchanged; local environment files and their backup are ignored by Git.

- [Architecture](docs/ARCHITECTURE.md) — frontend/API/database flow, authentication, and lifecycle overview.
- [Database and migrations](docs/DATABASE.md) — schema relationships, migration order, and database safety notes.
- [API reference](docs/API.md) — route inventory, access rules, and validation notes.
- [Testing](docs/TESTING.md) — package commands, test organization, and safe database-test guidance.
- [Marketplace Test Mode payments](docs/MARKETPLACE-PAYMENT-INTEGRATION.md) — current payment/reservation architecture, actual verification, local database safety and owner-only external acceptance steps.
- [Marketplace polish acceptance](docs/MARKETPLACE-POLISH-ACCEPTANCE.md) — current browser evidence, preserved local data, paid-booking incident/guards, product images and the historical medicine-payment architecture proposal.
- [Central Health Hub integration](docs/CENTRAL-HEALTH-HUB-INTEGRATION.md) — local merge evidence, migration ordering, durable covers, non-login seed authors, 30-minute CDC refresh, actual acceptance and remaining limits.
- [M7.1 review](docs/M7.1-REVIEW.md) — marketplace audit, unresolved security findings, fixture corrections and local verification commands; final acceptance is pending.
- [Doctor verification](docs/doctor-verification.md) — verification workflow, Admin bootstrap, and its historical validation notes.

## Prerequisites

- Node.js 22.12 or later in the 22.x line, or Node.js 24.0 or later. These versions are named in the existing deployment guidance; package manifests do not declare an `engines` field.
- npm compatible with the installed Node.js version.
- A local PostgreSQL database for migrations and database-backed application features.
- Git, if obtaining or updating the source checkout.

## Local setup

From the repository root:

1. Install the locked client and server dependencies:

   ```bash
   npm run install:deps
   ```

2. Copy `server/.env.example` to `server/.env`. Configure the local database connection and a `SESSION_SECRET` of at least 32 characters. Keep real credentials out of source control and chat. The server reads this file for local start and migration commands.

3. Apply local development migrations:

   ```bash
   npm --prefix server run migrate:up
   ```

   This uses the local server environment and applies pending upward migrations. The current repository contains eleven migration files. Never point local setup commands at a production database.

4. Optional: add fictional public discovery data to a disposable development database:

   ```bash
   npm run seed
   ```

   The seed is prohibited in production. Seeded doctors have non-login placeholder hashes; they are discovery fixtures, not usable Doctor accounts. The script also creates a development Admin row with a non-login placeholder hash.

5. Start the API and frontend in separate terminals from the repository root:

   ```bash
   npm run dev:server
   ```

   ```bash
   npm run dev:client
   ```

   Vite proxies `/api` requests to the local API at `127.0.0.1:3000` (`client/vite.config.js`). The server port can be set with `PORT`.

## Environment variable names

The server recognizes these names; values belong in the local environment or deployment secret store, never in this document or client bundle:

- `NODE_ENV`
- `PORT`
- `DATABASE_URL`
- `DATABASE_SSL`
- `DATABASE_SSL_CA` (optional custom CA certificate)
- `SESSION_SECRET`
- `JAAS_APP_ID`
- `JAAS_API_KEY_ID`
- `JAAS_PRIVATE_KEY_BASE64`
- `JAAS_TOKEN_TTL_SECONDS` (optional)

`DATABASE_URL` is needed for database operations. The application requires `SESSION_SECRET` outside tests. External production PostgreSQL connections require verified TLS using `DATABASE_SSL`; `DATABASE_SSL_CA` is optional when a custom CA is required. JaaS variables are needed only for video authorization. See `server/.env.example` and `server/src/config/env.js` for the current names and validation.

`DATABASE_URL` must not include TLS/connection override query parameters. The database configuration rejects `ssl`, `sslmode`, `sslcert`, `sslkey`, `sslrootcert`, `sslnegotiation`, `uselibpqcompat`, and `host`. Configure TLS with `DATABASE_SSL` (`true` or `false`) and, when a private CA is needed, `DATABASE_SSL_CA`; a CA value is accepted only when TLS is enabled. External production database connections require verified TLS, so use `DATABASE_SSL` accordingly. Do not weaken certificate verification to work around connection errors.

## Development commands

These commands are defined by the root and package manifests:

| Task | Command |
|---|---|
| Install client and server dependencies from lockfiles | `npm run install:deps` |
| Run frontend development server | `npm run dev:client` |
| Run API development server | `npm run dev:server` |
| Build frontend | `npm run build` |
| Lint frontend and server | `npm run lint` |
| Run server and client test suites | `npm test` |
| Apply local upward migrations | `npm --prefix server run migrate:up` |
| Verify auth schema against configured database | `npm --prefix server run verify:auth-schema` |
| Verify booking schema against configured database | `npm --prefix server run verify:booking-schema` |
| Verify consultation schema against configured database | `npm --prefix server run verify:consultation-schema` |
| Report clinical record counts from configured database | `npm --prefix server run report:clinical-counts` |

Database integration tests require a disposable PostgreSQL database configured for the test run; without `DATABASE_URL`, some database tests are skipped. Do not use production data for development or test fixtures. These commands are available in the repository; their results are not asserted here.

## Architecture overview

The browser frontend calls JSON endpoints on the Express API. During local development Vite proxies `/api` to Express. In production, Express serves both the API and generated `client/dist` assets (`server/src/app.js`, `server/src/middleware/frontend.js`).

The API is organized around routes, controllers, services, and PostgreSQL data-access modules under `server/src/`. PostgreSQL stores accounts, profiles, verification, availability, appointments, notifications, consultation records, patient medical documents (`bytea`), appointment-scoped document shares, document audit events, and sessions. Migrations under `server/migrations/` define the schema. Authentication uses a `medreach.sid` HttpOnly cookie and PostgreSQL session storage. Authorization checks roles and record ownership or assignment.

### Patient medical documents & sharing limits

- **Account profiles**: Patients (`/profile`) and Doctors (`/doctor/profile`) have dedicated account profile pages; verified Doctor credentials remain read-only on the profile API.
- **File types & quotas**: Patients may upload private PDF, JPEG, or PNG files up to `2 MiB` per file (`10` files and `20 MiB` per patient; `100 MiB` global storage quota) via raw binary upload with `X-Document-Filename`.
- **Appointment-scoped sharing**: Documents are private by default. Patients can opt in to share specific documents during booking or on active/upcoming appointments, and can revoke access at any time. Doctor access expires automatically when an appointment is completed, cancelled, marked no-show, or rescheduled.
- **Upload validation**: New Patient/Doctor PDFs receive bounded structural/selected active-content checks; JPEG/PNG are decoded, dimension-limited and re-encoded without metadata. Existing 2 MiB limits and storage quotas remain. See [upload security review](docs/UPLOAD-SECURITY-REVIEW.md) and [measured DocSentry feasibility](docs/docsentry-feasibility.md).
- **Security limitations**: Malware/antivirus scanning is **not** configured or performed on uploaded files. Downloads use `Content-Disposition: attachment` and `Cache-Control: no-store` (no inline PDF rendering), but once an authorized doctor downloads a file, MedReach cannot revoke or delete copies saved on the user's device.

The main frontend routes are defined in `client/src/App.jsx`; API routers are mounted in `server/src/app.js`. Keep the production frontend page fallback in `server/src/middleware/frontend.js` aligned when routes change.

## API overview

All routes are under `/api`. The route definitions are the source of truth; this overview is not a complete request/response reference.

- Health: `GET /api/health`
- Public discovery: `GET /api/specializations`, `GET /api/doctors`, `GET /api/doctors/:doctorId`, `GET /api/doctors/:doctorId/slots`
- Authentication: patient and doctor registration, login, logout, session identity, and CSRF token endpoints under `/api/auth`
- Doctor verification: doctor submission/status under `/api/doctors/me/verification`; Admin review under `/api/admin/doctor-verifications`
- Availability: Doctor-owned availability blocks, recurring rules, and exceptions under `/api/doctors/me/availability`
- Appointments and consultations: booking, lists, details, cancellation, patient rescheduling, consultation lifecycle, clinical workspace, and video authorization under `/api/appointments`; Doctor appointment list under `/api/doctors/me/appointments`
- Notifications: list and mark read under `/api/notifications`

For verification states, review roles, migration details, and the documented Admin bootstrap procedure, see [Doctor verification](docs/doctor-verification.md).

## Feature status

These statuses describe code found in this repository, not production readiness. **No feature below is verified in a running deployed environment by this README.**

| Status | Features |
|---|---|
| Implemented in code | Patient and Doctor registration/login; public doctor search; Doctor availability and recurring rules/exceptions; appointment booking, cancellation, and patient rescheduling; Admin doctor verification; in-app notifications; consultation lifecycle; Doctor notes and structured prescriptions; follow-up recommendations and finished Patient records; medicine catalog; Doctor catalog picker; Patient cart, preview, simulated checkout/orders; Admin inventory/order lifecycle management; automatic prescription-to-cart synchronization; marketplace English/Hindi localization. |
| Partial | JaaS video integration (requires credentials and live-provider validation); medical records (limited to finished MedReach consultation content); recovery of uncertain checkout after losing its memory-only retry payload (new checkout fails closed pending operator reconciliation). Shared security remediation remains OPEN. |
| Not implemented | Email/SMS notifications; patient uploads; polished history-sharing/consent UI; follow-up progress notes; live-money payments; reviews; content extras; AI medical functionality; automated medical-license verification or registry integration. |
| Not verified in a running environment | Deployment behavior, live video calls, production database state, and end-to-end feature behavior. Passing tests alone does not establish production functionality. |

Doctor verification approval is a human decision; submitted credentials are not independently validated by an external registry. The Admin review UI does not grant access to clinical records. The bootstrap command and local validation instructions are documented in [docs/doctor-verification.md](docs/doctor-verification.md).

Current coordination boundaries, outstanding-file classification and safe final verification/restart commands are in [the marketplace integration handover](docs/MARKETPLACE-INTEGRATION-HANDOVER.md). Latest executed M7.3A results on 29 November 2026: server 722 passed / 253 skipped (975 total), client 612 passed; linters/build passed. These do not establish database-backed or browser acceptance. A configured full server run can touch public demonstration sessions; use the handover's two-pass verification. SEC-01–SEC-05 remain OPEN release blockers. Razorpay is not implemented and belongs to the central owner.

### Important behavior and limits

- Public discovery exposes only enabled Doctors with approved verification. Search supports name, specialization, problem, date, fee, and experience filters. Booked slots are excluded from public availability.
- Booking and patient rescheduling use database transactions and slot locks to prevent competing active bookings from taking the same slot. Patient check-in opens 15 minutes before a slot; a Doctor can open the room from five minutes before the slot. No-show is a manual Doctor action from 15 minutes after the start, with no upper time limit. Patient cancellation and rescheduling close at that 15-minute-after-start boundary and are unavailable after a consultation begins.
- A consultation begins only through the Doctor workflow and may continue after the scheduled slot ends until the Doctor explicitly finishes it. Finishing marks the appointment completed.
- The Doctor's clinical draft contains plain-text notes, structured prescription items, and an optional follow-up interval. Drafts are explicitly saved, not autosaved. Patients can read the record only after the consultation is finished; the Admin verification workflow has no clinical-record access.
- Video uses JaaS at `8x8.vc`. The server authorizes the assigned Doctor or owning Patient and signs a short-lived token; the browser does not receive the private signing key. Valid JaaS environment variables are required for live video. Leaving the video room does not finish the MedReach consultation.
- Notifications are in-app stored messages. Email and SMS delivery are not implemented.

## Medicine marketplace frontend foundation (M4)

Authenticated Patients, Doctors and Admins can browse `/medicines` and open `/medicines/:medicineId`. Search uses English/Hindi names and manufacturer; category, prescription classification, stock filters and pagination use the existing catalog API. Product names/descriptions prefer optional Hindi content when Hindi is selected, with English fallback. All products and purchasing behavior are fictional college-project simulations, not medical advice or actual dispensing.

Patients can add OTC products from catalog cards and eligible catalog products from details. Prescription-only details read current eligibility and expiry; quantity controls account for existing cart contents, stock, authorization and the 1000-unit limit. These checks are advisory; backend order placement remains authoritative. Doctors/Admins have no purchasing controls. Admin medicine inventory and simulated order management are implemented below.

Shared cart state uses `medreach.marketplace.cart.<patientId>` with canonical medicine ID strings and integer quantities (maximum 50 unique medicines, 1000 units each). Legacy arrays remain readable. Prescription auto-sync upgrades this key to a version-2 envelope containing items, processed consultation/prescription ID pairs and automatic-unit source counts, written together. No notes, instructions, prices or credentials are stored. Supported browsers serialize cart writes with Web Locks; auto-sync fails closed without those locks, while manual shopping remains available. Switching accounts/logout remounts isolated cart state. Storage events synchronize tabs; edits re-read storage first. Manual writes can fall back to memory with a warning; automatic writes require durable storage. Stock/prices/eligibility remain server-authoritative. Browser-local markers survive removal, clearing and purchasing; clearing browser storage or changing devices can suggest an eligible prescription again. See [prescription cart synchronization](docs/PRESCRIPTION-CART-SYNC.md) for trigger, compatibility, concurrency and acceptance limits.

### Prescription shopping (M5.2)

The assigned Doctor's existing consultation editor supports explicit manual entry or searchable active catalog selection. Catalog rows display product identity, selling unit and prescription classification. Authorized quantity is an explicit integer of 1–1000 selling units, independent of dosage/frequency/duration. Existing linked drafts retain their exact medicine IDs and quantities; clinical instructions remain unchanged. Switching explicitly to manual removes catalog authorization from the save payload. An unavailable linked product retains its recorded name and quantity and displays replacement/manual-entry guidance; the backend may reject saving that inactive link. Completed records remain immutable.

Completed Patient consultation records show current catalog details, the recorded authorized quantities, prescription expiry and remaining eligibility. Individual additions and Add All Eligible Medicines reuse the shared Patient cart; neither action places an order. Duplicate medicine references are grouped and entitlement rows are deduplicated by prescription item ID. Prescription-only quantities are bounded by both appointment-scoped and aggregate entitlement, current stock, existing cart quantities, the 1000-unit limit and 50-medicine capacity. Because the cart stores no prescription provenance, existing units conservatively count against this record's remaining allowance. OTC additions do not consume prescription entitlement. Manual entries never authorize purchases or match products by name.

Shopping fetches authenticated eligibility for the current appointment and across prescriptions, plus current product details. Cart edits re-read browser storage; server preview/order placement remains authoritative for expiry, stock, authorization and concurrent changes. English/Hindi messages report skipped/unavailable products and partial bulk additions. Expiry display uses Asia/Kolkata; automatic and manual prescription shopping use validated server evaluation time with monotonic elapsed time instead of the browser wall clock. Prescription contents and entitlement are never stored in the cart.

Authenticated navigation shows Medicines plus Patient-only Cart and My Orders links, or Admin inventory and medicine-order links. Order notifications link to the implemented Patient order details with localized semantic titles/descriptions; appointment notifications retain their existing behavior. Production SPA fallback covers medicine pages and the implemented Patient/Admin routes below.

### Admin medicine catalog and inventory (M6.1)

`/admin/medicines` is Admin-only, with links from the existing verification workspace and authenticated marketplace navigation. This single page contains search, category/classification/stock/activation filters, pagination and inline creation/editing. Unfiltered Admin listings include inactive medicines; there is no medicine deletion. All new interface text supports English/Hindi, with fictional-product simulation messaging.

Forms follow the existing medicine schema: English/optional Hindi names and descriptions, manufacturer, strength, dosage form, category, selling unit, prescription classification, exact decimal price, whole stock (0–2147483647), activation and optional image path. API, Admin form and public renderer accept the same supported asset grammar under `/images/medicines/`: nonempty alphanumeric/underscore/hyphen path segments and svg/png/webp/jpg/jpeg filenames. Traversal, encoding, empty segments and external paths are rejected. There is no image uploading or external hosting. Referenced medicines lock exactly the six identity fields protected by the backend; localized content, category, descriptions, price, stock, image and activation remain editable. Deactivation replaces deletion.

Updates retain the server's exact `updatedAt` string, including microseconds, and send it as `expectedUpdatedAt` with only explicitly edited fields. Conflicts preserve the draft, fetch the latest values and require review/confirmation before retry. Untouched fields, especially stock changed by checkout or cancellation, are omitted from the retry. If a product becomes referenced during editing, the Admin can explicitly use its latest protected identity while retaining other edits. Duplicate in-page submissions are guarded. Ambiguous create failures block blind retry and require inspecting the refreshed catalog.

The existing Admin API has no detail endpoint. Conflict lookup scans unfiltered Admin listing pages by exact string ID, including renamed/inactive products. This can require multiple requests for a large catalog; concurrent reordering can also require another lookup. Any subsequent race is checked by the backend token before writing. No clinical records or Patient prescription contents are requested by this interface. Real-browser, keyboard and assistive-technology checks remain tracked in `docs/TESTING.md`.

### Admin simulated order management (M6.2)

- `/admin/medicine-orders`: Admin-only list with the existing status filter, pagination, manual refresh, historical medicine summaries, exact totals, placement timestamps and minimal buyer ID/name. It preserves the backend's `created_at DESC, id DESC` ordering and adds no unsupported search/buyer filter.
- `/admin/medicine-orders/:orderId`: historical snapshots, selling units and quantities, exact unit/line/order prices, buyer ID/name, lifecycle timeline and cancellation information. Catalog prices are never substituted. Admin timestamps display in Asia/Kolkata; existing Patient timeline timezone behavior is preserved.

Only the next step of `placed → confirmed → processing → shipped → delivered` is offered. Every change requires a confirmation checkbox and explicit submission. Cancellation requires a nonblank reason of at most 1000 characters and is offered only for placed/confirmed/processing orders when the API also permits it. Delivered/cancelled orders expose no mutation actions. Fulfillment remains simulated. New medicine checkout uses Razorpay Test Mode; cancellation of a captured order separately records a required refund. Historical simulated orders have no invented payment records.

Actions use the existing Admin endpoints and fresh session CSRF tokens. An immediate in-page guard prevents duplicate submissions; the UI does not update status optimistically. Success reloads server details. State conflicts, ambiguous network/5xx results and authorization failures invalidate stale actions and reload server state without automatically resubmitting. Cancellation reasons remain in memory through recoverable errors; reopening a confirmation requires new acknowledgment. Navigation/account changes abort requests and ignore late responses. Stock restoration, prescription release and notifications remain entirely backend-controlled, with no client cart/inventory mutation.

The UI reads only order snapshots and minimal buyer fields; it requests no clinical records, prescriptions, allocations or current catalog data. Unknown statuses and mismatched order IDs are rejected as invalid responses before displaying actions. Both routes participate in English/Hindi Admin navigation and production SPA fallback. Actual browser refresh, keyboard, responsive and assistive-technology acceptance remains pending in `docs/TESTING.md`.

### Patient purchasing workflow (M5.1)

- `/cart`: current catalog details, quantities, explicit removal/clear confirmation, stock and entitlement issues, exact estimated money. Missing/inactive items stay visible until the Patient removes them.
- `/checkout`: CSRF-protected server preview and explicit simulated-order confirmation. Preview responses are invalidated by cart/account changes; old asynchronous responses cannot re-enable submission.
- `/orders`: owned history, all lifecycle status filters, pagination and historical summaries.
- `/orders/:orderId`: historical snapshots and exact prices, simulated lifecycle timeline, backend-controlled cancellation eligibility, optional reason and explicit cancellation confirmation. Cancellation never restores inventory locally.

Checkout copies preview prices/total to the order's expected values. Each confirmed attempt receives a cryptographic idempotency key and freezes its request in memory. Network/5xx uncertainty retains that exact request across later authentication/CSRF failures; it never automatically selects a new key. A separate account-specific `medreach.marketplace.checkout.pending.<patientId>` localStorage entry stores only the key (no prices or prescription data). Losing the in-memory payload on navigation/reload blocks new submission until operator reconciliation. History acknowledgment cannot clear the marker: the list does not prove that a delayed request failed. Checkout is blocked if the marker cannot be stored. A marker also remains when confirmed success cannot persist cart cleanup or arrives after account/navigation changes. Current checkout and synchronization send an additional Patient identity header to reject shared-cookie account changes; synchronization responses also bind their canonical Patient ID to the locked cart operation. This containment does not close shared authentication findings. See [M7.3A remediation](docs/M7.3A-DEFECT-REMEDIATION.md) for recovery limits and actual verification.

Web Locks, where supported, serialize same-account submissions across tabs; a pending marker and immediate in-page guard also prevent ordinary duplicate submissions. LocalStorage has no atomic compare-and-set, so the cross-tab fallback on browsers without Web Locks is best effort. Patients must not start a new attempt in another tab while a request is unresolved. After a definitive price/stock/eligibility rejection, a fresh preview and explicit confirmation are required. Confirmed success subtracts purchased quantities from the latest cart, preserving unrelated additions where possible. Same-product concurrent edits cannot be perfectly attributed without a versioned cart protocol; no such backend redesign was introduced.

All purchasing labels, validation/error messages, statuses and confirmations support English/Hindi. Prices and IDs remain strings; estimated arithmetic uses BigInt paise. No shipping address or dispensing information is collected. Test Mode payment details are handled by the Razorpay checkout; the application stores payment references and authoritative outcomes. Browser/keyboard acceptance checks are tracked in [Testing](docs/TESTING.md); automated tests do not replace those checks.

Manual local verification (using synthetic accounts and the approved local database only): sign in as each role, open `/medicines`, switch English/Hindi, search/filter/page results, open a product, and refresh the detail URL. As a Patient, check OTC/Rx limits, cart badge persistence, another browser tab, logout and a second Patient account. Check missing images, inactive products and offline API behavior. These steps are instructions, not a claim that browser verification has been completed. Automated commands are `npm.cmd --prefix client run test`, `npm.cmd --prefix server run test`, package lint scripts and `npm.cmd --prefix client run build`.

## Production serving

The production server serves the API and built frontend from one Express process. The package scripts provide:

```bash
npm run install:deps && npm run build
npm start
```

Configure production environment variables in the hosting provider. Keep `server/migrations/`, `server/scripts/`, server production dependencies, and generated `client/dist` available to the service. Do not run migrations during the frontend build or on every web-process startup. The production migration command is `npm run migrate:production`; it uses injected environment variables, applies pending upward migrations, and refuses production down migrations. Review the migration files and deployment plan before running it.

## Planned Render + Neon deployment

**Planned, not live or verified:** the intended deployment is a Render web service at `medreach.onrender.com` backed by Neon PostgreSQL. This repository contains no Render service configuration and does not confirm that the hostname is reserved, the service is created, or the database is provisioned.

The repository provides candidate commands, not verified Render settings:

- Build: `npm run install:deps && npm run build`
- Start: `npm start`
- Upward migration command: `npm run migrate:production`, run as a separately reviewed deployment step before serving code that depends on the new schema.

Before deployment, confirm Render's supported migration/pre-deploy workflow for the selected service, Node runtime, health check, and environment configuration. These settings are not established by repository files. Neon connection details must be supplied securely through the hosting environment; external production connections require verified TLS (`DATABASE_SSL`). Do not paste connection strings or secrets into documentation, commits, logs, or the frontend. Never run development seeds against Neon production.

The older Railway-specific guidance has been removed because it does not describe the planned Render + Neon target. Actual deployment settings, successful migrations, and the live status of `medreach.onrender.com` remain unverified.
