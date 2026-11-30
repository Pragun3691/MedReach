# Technical handover and viva guide

This guide explains the integrated repository; actual execution and remaining blockers are in FINAL-RELEASE-READINESS.md. It does not claim a deployed clinical service.

## Start here

| Location | Responsibility |
| --- | --- |
| client/src/App.jsx | Public/protected route composition and lazy Health Hub loading |
| client/src/components/PublicHeader.jsx / PublicFooter.jsx | Shared role-aware navigation, greeting, language and footer links |
| client/src/context | Authentication/language/cart state and synchronization boundaries |
| client/src/lib/api.js | Fetch/CSRF/error contracts and server API calls |
| client/src/pages/AppointmentDetailPage.jsx | Ready/room/consultation actions and Patient/Doctor detail |
| client/src/components/ClinicalWorkspace.jsx | Doctor clinical notes and prescription workspace |
| client/src/pages/CheckoutPage.jsx | Server preview, payment attempt/recovery and original-account fencing |
| client/src/components/PrescriptionAutoSync.jsx | Optional local cart synchronization from completed prescriptions |
| client/src/pages/DoctorArticleEditorPage.jsx | Draft/version/cover/submission workflow |
| server/src/app.js | Middleware/router composition, raw webhook ordering, SPA production serving |
| server/src/routes / controllers | HTTP contracts, request validation, access/body/rate guards |
| server/src/services | Authentication, payments, appointments, documents, articles and business rules |
| server/src/data-access | Parameterized SQL, transactions, row-lock ordering and persistence |
| server/src/security / validation | Passwords/CSRF/upload/token/signature boundaries and schemas |
| server/src/storage/article-cover.storage.js | Durable bounded PostgreSQL cover adapter |
| server/src/jobs | Recurring availability and bounded news refresh scheduling |
| server/src/seed / scripts | Explicit protected fixtures, provisioning and operator commands |
| server/migrations / test | Ordered schema and local isolated regression evidence |

Important functions include createApp (composition/injection), createAuthenticationMiddleware (enabled-session recheck), hashPassword/verifyPassword (Argon2id), validateBinaryDocumentUpload (shared format validation), validateAndNormalizeCoverImage (strict decoder/normalizer), executeMedicineCheckout (caller-owned stock/Rx transaction), createArticleService (versioned author/moderation lifecycle), provisionDemo (verified sequential module provisioning) and provisionEvaluationAccounts (three private role accounts with password preservation).

## Database and transaction explanation

There are44 public tables including migration bookkeeping and62 foreign keys. Users/profiles/verification are separate; slots belong to availability blocks; appointments link Patients to slots; consultations/prescriptions link to appointments; shares reference existing private documents. Payment reservations are separate from confirmed clinical/order records. Medicines/orders/items/allocations preserve historical snapshots and entitlement usage. Article categories/content/revisions/moderation/covers are separate from cached news. Sessions/tokens/nonces support identity lifecycle. See DATABASE.md, schema-inventory.json and the complete FK diagram; foreign keys alone do not authorize access.

## Auth and external integration explanation

A password login verifies Argon2id and regenerates a server session. Protected requests recheck enabled account/role and business ownership; authenticated mutations require CSRF. Google signs identity tokens, verified by the backend with issuer/audience/nonce and deliberate linking; it does not automatically approve Doctors. Gmail sends only when configured, with hashed expiring verification/reset tokens. JaaS signs short-lived room tokens; video presence is separate from clinical start/finish. Payment HMAC is necessary but capture must also be verified authoritatively for order/amount/currency/owner. CDC ingestion is fixed-source and bounded. DocSentry is disconnected and experimental.

## Engineering incidents and integration decisions

- The owner reported a prior development database deletion incident. The repository does not contain a complete forensic record establishing the initiating command/actor/date; do not invent one. Resulting safeguards include explicit TEST_DATABASE_URL, no DATABASE_URL fallback, loopback/test-name and actual-identity checks, a restricted test role, provider stripping, backups and before/after development fingerprints. The local development role remains privileged and must be reviewed; tests use the separate restricted role.
- A paid appointment appeared booked without Razorpay during prior local acceptance configuration. The integrated fix makes positive-fee direct booking fail closed regardless of disabled/auto overrides and checks paid replacement coverage. The observed appointment was preserved; no payment record was fabricated. Prior incident/evidence is in MARKETPLACE-POLISH-ACCEPTANCE.md and Git.
- Central Health Hub integration resolved eleven conflicts, ordered its migrations after central Marketplace work, switched covers to bounded PostgreSQL persistence and retained Doctor/Patient/payment safety. Earlier feature-branch filesystem-only and discovery claims are historical.
- Upload hardening replaced shallow fixture/signature acceptance with shared deterministic PDF/raster validation and bounded resources. Valid fixtures were corrected instead of relaxing the validator. Raw keyword/PDF checks remain limited; harmless synthetic reports exposed DocSentry false positives, so mandatory ML was rejected for this checkpoint.
- Final completeness work repaired footer routes, stabilized dialog focus through pending renders and retained one consistent navigation indicator. New seed fixtures use valid visibly synthetic PDFs, safe identity collisions/locks, past completed slots and proper missing-credential status.
- Synthetic provisioning is an explicit resumable operator action, never startup behavior. It does not restock edited records, activate all seed identities, invent Razorpay captures or weaken legacy local guards.

Git and handoffs attribute central work to Pragun, Marketplace workflows to prekshitsharma and Health Hub workflows to krish bhasin. Consult commit history for exact line-level changes; no invented contributor or deployed URL is necessary.

## How tests work and how to add one

Server tests combine pure service/validator cases, mocked Supertest HTTP contracts and actual restricted local PostgreSQL integration. Client tests render with jsdom/React act and mocked API. The release run must supply the isolated test target, strip providers and report skips honestly. Fresh/upgrade migration tests use unique schemas; seed tests verify repeat behavior; payment tests mock signed/authoritative provider responses. Browser checks add actual layout/workflow evidence and cannot be inferred from test counts.

A practical new test: add a spoofed-MIME case beside document-validation.test.js, import its existing valid synthetic PDF fixture, call the real validator with contentType image/png and assert rejection. Run `npm --prefix server test -- test/document-validation.test.js`, then affected API/ownership and broader suites with the safe test environment. Do not use a real medical file or mirror the implementation with a trivial constant test. TESTING.md has full commands and fixture cleanup. MAINTENANCE.md contains read-only SQL and a rolled-back synthetic edit exercise.

## Likely viva questions

| Question | Accurate answer |
| --- | --- |
| Why separate controllers/services/repositories? | HTTP parsing, business/authorization rules and persistence have separate responsibilities and can be tested/injected independently. |
| Is the browser total authoritative? | No. Server decimal/paise calculation, stock and Rx eligibility determine checkout; expected prices detect stale previews. |
| Why payment intent before order? | It preserves idempotency and bounded reservations across uncertain provider outcomes without claiming a confirmed order early. |
| Is a valid HMAC enough to book? | No. Authoritative capture, amount/currency/order/owner and slot lifecycle checks must also pass. |
| How is overselling prevented? | Transactions, deterministic row-lock order, stock reservations and authoritative final decrements; browser storage is not inventory. |
| Can a Doctor view all Patient documents? | No. Only specifically shared documents for the assigned eligible appointment; revocation/lifecycle changes deny further downloads. |
| Why PostgreSQL for covers/documents? | Durable bounded storage survives ephemeral web-instance filesystems and permits ownership/quota/audit transactions. |
| Is DocSentry an antivirus? | No. It is an experimental static PDF statistical classifier with false positives/negatives and resource/privacy constraints; normal scanning is disabled. |
| Why not just trust MIME? | Browser MIME is untrusted; signatures, extension agreement, envelope/decoder checks and resource limits are separate controls. |
| Are all test passes production readiness? | No. Live provider, deployment/proxy/TLS/capacity/privacy/restore and accessibility acceptance remain distinct. |
| What does the free scheduler guarantee? | Only best-effort execution while the process is awake, not a 30-minute SLA on a sleeping instance. |
| How did deletion safety improve? | Explicit test target/no fallback, actual identity/restricted-role checks, unique-schema isolation, backups and development fingerprints. |
| Can demonstration approval prove real licensure? | No. Fixtures are clearly fictional and evaluation approval is not real medical verification. |
