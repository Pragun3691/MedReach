# Architecture

Canonical integrated implementation, 30 November 2026. Render + Neon is a proposed deployment, not a verified live system.

## Runtime boundaries

React pages in client/src/App.jsx use React Router, shared role-aware PublicHeader/PublicFooter, AuthProvider, LanguageProvider and MarketplaceCartProvider. API requests go through client/src/lib/api.js. Vite proxies /api to loopback port 3000; production Express serves built client/dist and SPA fallback from the same origin. Health Hub routes are lazy-loaded; the larger eager entry chunk remains a build warning.

Express composition is server/src/app.js. Routes declare method, authentication, role, CSRF, rate and body limits. Controllers parse/shape HTTP input/output; services implement ownership, payment/clinical/moderation lifecycles; data-access repositories use parameterized PostgreSQL queries and transactions. Zod schemas, canonical bigint identifiers and decimal/paise money helpers avoid trusting client IDs or totals. app.js mounts raw signed webhooks and binary upload routers before the normal JSON parser.

PostgreSQL stores application records, sessions, private Patient and Doctor credential documents and durable article covers. There is no public static mount for private documents. Medicine and fictional Doctor photos are bundled static assets. Cart source quantities/processed synchronization markers remain browser-local; authoritative orders, stock, prescription allocations and payment holds remain server-side. See [schema](DATABASE.md), [API](API.md) and [diagrams](DIAGRAMS.md).

## Identity and authorization

Argon2id passwords and PostgreSQL sessions support Patient/Doctor/Admin roles. Authentication rechecks enabled account state per request. Google ID tokens are verified for issuer/audience/signature and session-bound durable nonce replay protection, with deliberate linking/onboarding. Password reset/email challenges are hashed, expiring and single-use. Role guards are supplemented by ownership and lifecycle checks; client routes do not authorize data access. Auth responses use canonical decimal-string IDs.

Cross-tab browser auth events refresh/clear account-scoped state. Prescription synchronization preserves user-added quantities, marks processed prescription sources and warns when storage/sync fails. Backend identity fencing and fresh checkout eligibility remain authoritative even if local storage is stale or unavailable.

## Appointments and clinical records

Discovery excludes unapproved/disabled and the reserved author-only Doctor. Approved fictional demo Doctors are explicitly labelled. Availability blocks/rules/exceptions materialize 30-minute slots. Booking checks locked current availability and fee; free booking remains direct. Positive-fee appointments require verified authoritative captured payment, including when the provider is unavailable. Browser callback HMAC alone is insufficient. Cancellation/no-show/rescheduling/share eligibility and consultation start/finish are server lifecycle decisions.

JaaS tokens are short-lived and appointment-specific; UI/media participation does not automatically begin/finish a clinical record. Only assigned authorized Doctors edit consultation notes and prescription items. Patient documents are independently owned and shared only with a particular eligible appointment; revocation and lifecycle changes deny further shared access.

## Payment and Marketplace transactions

Appointment payments reserve a slot and quote before provider creation. Checkout requires a persisted provider order association. Capture verification checks the owner, provider payment ID, order, captured status, amount and currency. A valid capture that cannot book an unavailable slot enters refund reconciliation. Applicable signed webhook events and their state changes commit together. An event that arrives before its payment can be matched receives a retryable response.

Marketplace preview recalculates price, stock and unexpired prescription entitlement. Payment intents reserve stock and entitlement transactionally, lock medicines before prescriptions and preserve idempotency across retries/unknown outcomes. Capture produces exactly one order with product/price snapshots, stock decrement and Rx allocations. Safe cancellation restores stock/releases entitlement and records required refunds. Historical synthetic orders contain no fabricated provider payment records. See [payment integration](MARKETPLACE-PAYMENT-INTEGRATION.md).

## Health Hub, storage and jobs

Eligible Doctors create/version drafts, upload normalized covers and submit for moderation. Pending content locks editing; withdrawal returns to draft. Admin approval/rejection/archive records moderation events; published edits retain revision snapshots and edited markers. Public article/cover visibility also requires active author eligibility. Ten bundled seed articles/covers use PostgreSQL persistence and conservative resumable publication.

server.js starts recurring-availability extension and optional CDC news refresh. RSS fetching is fixed-source, bounded in bytes/time and rejects redirects; cache ingestion is separate from Doctor-authored articles. Advisory locks coordinate job/seed ownership. Timers run only while the process is awake; free-instance suspension is not a scheduling SLA. Final tests disable external refresh.

## Deterministic upload security and ML boundary

Shared validators enforce actual signatures, MIME/extension agreement, 2 MiB documents, selected PDF envelope/active-content checks and strict bounded image decode/re-encode/metadata stripping. Ownership, quota locks, audits and download headers remain separate controls. PDF scanning is incomplete by design and does not guarantee malware-free output. DocSentry is disabled and not imported into upload routes. See [security](SECURITY.md) and [measured assessment](docsentry-feasibility.md).

## Operator-only provisioning

Explicit coordinated seeding reuses existing service/repository boundaries, preserves records, defaults to read-only planning and verifies target/migrations/role/backup before writes. Production-demo provisioning is a separate authorized mode; it does not weaken old local guards. Three dedicated interactive evaluation accounts use secure stdin and existing Argon2id; seeded catalog identities remain non-login. Local medreach_dev privilege review is an observed blocker. No provisioning, migration or reset occurs at startup.
