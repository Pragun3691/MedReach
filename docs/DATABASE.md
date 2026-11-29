# Database and migrations

This document summarizes schema definitions in `server/migrations/`; the migration files remain the authoritative schema source. No production database was inspected for this document.

Current local cluster discovery, dedicated test-role verification, backup evidence and fresh/upgrade migration results are in [CENTRAL-INTEGRATION-VERIFICATION.md](CENTRAL-INTEGRATION-VERIFICATION.md). Its dated evidence supersedes historical statements below that no local backup or database had been inspected. No production backup/restore procedure has been verified.

## Main entities and relationships

- `users` stores identity, password hash, role, and enabled state. The application creates `patient_profiles` for Patients and `doctor_profiles` for Doctors; each profile points to its user. The schema allows `patient`, `doctor`, and `admin` roles.
- `doctor_profiles` belongs to a Doctor user. `doctor_specializations` joins Doctor profiles to `specializations`; `specialization_search_terms` stores search aliases for specializations.
- `doctor_verifications` belongs to a Doctor profile and records credential/status/review fields. Migration 1790400000000 defines `doctor_verification_reviews`; actual target application is environment-specific and unverified here.
- `availability_blocks` belong to Doctor profiles. Each block has `slots`. Recurring rules can generate blocks; blocks can reference a recurring rule. `availability_exceptions` records Doctor time off and may group all-day date ranges.
- `appointments` link a Patient profile to a slot. Rescheduling is represented by an appointment self-reference. The assigned Doctor is derived through slot -> availability block -> Doctor profile.
- `consultations` are associated one-to-one with appointments. `consultation_prescription_items` are associated with a consultation and ordered by position. Notes and optional follow-up fields live on consultations.
- `patient_medical_documents` stores patient-owned PDF/JPEG/PNG binary payloads (`bytea`), sanitized filenames, MIME types, and byte sizes. `appointment_document_shares` links owned documents to specific appointments with explicit patient consent and revocation timestamps. `document_access_events` records upload, share, revoke, download, and deletion audit events.
- `notifications` belong to a recipient user. Appointment-related events can create notification messages, but the notification table stores message/action snapshots and has no appointment foreign key. `user_sessions` stores Express session records; its schema is designed for `connect-pg-simple`.

- `medicines` stores bilingual catalog content, exact numeric(10,2) prices, stock, activation and timestamps. Active product identity has a partial unique index. Marketplace bigint IDs serialize as strings; Admin edits and stock changes advance microsecond update tokens monotonically.
- `consultation_prescription_items` also has nullable `medicine_id` and `authorized_quantity`. Both are absent for manual entries and present with positive authorization for catalog entries; the clinical API limits authorization to 1–1000 selling units. Completed clinical rows are immutable through application workflows.
- `medicine_orders` belongs to a Patient, with unique Patient/idempotency-key pairs, canonical payload hashes, exact totals and lifecycle/cancellation fields. `medicine_order_items` preserves historical identity/classification/price snapshots.
- `medicine_prescription_allocations` links order items to exact prescription items, records positive quantities and release timestamps, and retains history on cancellation. Aggregate authorization and order-total consistency also depend on application transactions. Marketplace references restrict deletion.
- There is no database cart, synchronization-marker table or payment table. Cart quantities/source counts/processed markers remain browser-local. Order notifications reuse `notifications`: confirmation, shipment, delivery and cancellation emit events; placement and processing do not.

Constraints and indexes (including role/status checks, slot uniqueness, date/time rules, and foreign-key deletion behavior) are defined in the migrations, not duplicated here.

## Migration history in this worktree

The runner executes migration files in timestamp/name order. This integrated branch contains nineteen files:

| Order | File | Main change |
|---:|---|---|
| 1 | `server/migrations/1788175200000_create-public-discovery-schema.js` | Users, Doctor profiles, specializations/search terms, initial verification, availability blocks, and slots. |
| 2 | `server/migrations/1788175300000_create-authentication-schema.js` | Patient profiles, PostgreSQL session table, and authentication-related constraints. |
| 3 | `server/migrations/1788175400000_create-appointment-booking-schema.js` | Appointments and in-app notifications with booking constraints/indexes. |
| 4 | `server/migrations/1788775500000_create-consultation-lifecycle.js` | Appointment room-open timestamp and one consultation per appointment. |
| 5 | `server/migrations/1789375600000_add-consultation-clinical-workspace.js` | Consultation notes/follow-up fields and ordered prescription items. |
| 6 | `server/migrations/1790000000000_add_search_aliases.js` | Inserts specialization search aliases. |
| 7 | `server/migrations/1790100000000_add-recurring-availability-rules.js` | Recurring availability rules and a link from generated blocks to rules. |
| 8 | `server/migrations/1790200000000_add-availability-exceptions.js` | Doctor availability exceptions and supporting constraints/indexes. |
| 9 | `server/migrations/1790300000000_add-availability-exception-groups.js` | Group UUID for all-day exception ranges. |
| 10 | `server/migrations/1790400000000_secure-doctor-verification.js` | Adds `missing_credentials`, verification versioning and credential checks, backfills Doctors lacking verification rows, and creates review history. Forward-only rollback policy. |
| 11 | `server/migrations/1790500000000_add-patient-medical-documents.js` | Adds `patient_medical_documents`, `appointment_document_shares`, and `document_access_events` with ownership/size/share constraints. |
| 12 | `server/migrations/1790700000000_add-account-verification-and-recovery.js` | Adds account verification challenges and password reset tokens. |
| 13 | `server/migrations/1790800000000_add-google-identity.js` | Adds Google OIDC subject linking and onboarding fields. |
| 14 | `server/migrations/1790900000000_add-doctor-credential-documents.js` | Adds doctor credential document storage and review linkage. |
| 15 | `server/migrations/1791000000000_add-profile-state-columns.js` | Adds patient and doctor profile state/location columns. |
| 16 | `server/migrations/1791100000000_add-durable-google-nonces.js` | Persists consumed Google OIDC nonces in PostgreSQL. |
| 17 | `server/migrations/1792100000000_add-booking-payments.js` | Adds `booking_payments` and `payment_webhook_events` (forward-only). |
| 18 | `server/migrations/1792100000100_add-payment-refund-tracking.js` | Adds partial/pending/failed refund tracking columns (forward-only). |
| 19 | `server/migrations/1792200000000_create-medicine-marketplace-schema.js` | Creates `medicines`, `medicine_orders`, `medicine_order_items`, and `medicine_prescription_allocations`; adds catalog authorization columns to `consultation_prescription_items` (re-timestamped from `1790600000000` for `checkOrder: true` compatibility after migration 18). |

### Doctor-verification migration status

Historical supplied evidence listed only the first nine production migration names and omitted `1790400000000_secure-doctor-verification`. That historical list is not current production verification and also does not establish marketplace migration application. No Neon or other database was inspected for this documentation update. Applied deployment history remains unknown; an authorized central operator must establish it before planning migration work.

The migration modifies `doctor_verifications`, inserts a `missing_credentials` row for Doctor profiles that lack one, and creates `doctor_verification_reviews`. It preserves existing verification rows in its backfill. Its `down()` intentionally throws; it is forward-only. See [doctor verification](doctor-verification.md) for more detail.

## Safe development migrations

For final marketplace verification preserving demonstration data, use the environment-only guards and two-pass commands in [MARKETPLACE-INTEGRATION-HANDOVER.md](MARKETPLACE-INTEGRATION-HANDOVER.md). Do not repeat migrations/seeds as a restart step. The generic commands below load .env and must not be used during a task forbidding .env access.

Use only a local disposable development database. From the repository root, configure `server/.env` with that local connection and run:

```bash
npm --prefix server run migrate:up
```

The package script loads `server/.env` when present and invokes `server/scripts/migrate.js up`. The wrapper uses `public.pgmigrations`, checks ordering, enables the migration lock, and applies pending upward migrations in a single transaction. It reports how many it applied. Read the migration files before applying them. Never use this command with a production connection.

The development `migrate:down` script exists, but rollback can lose schema/data and is not an automatic recovery plan. Production runner mode accepts upward migrations only.

The marketplace migration follows clinical and verification definitions. Its down operation drops allocations, order items, orders, catalog authorization columns and medicines in dependency order; marketplace data is lost. Written migration tests assert preservation of pre-existing manual clinical rows. The earlier forward-only verification migration prevents treating a full-chain rollback as routine recovery. M7.3 added no migrations; do not renumber or independently regenerate committed migrations during integration.

## Test schemas versus browser demonstration data

Reviewed PostgreSQL integration suites create random schemas, apply migration definitions there, insert synthetic data, delete/reset fixture tables and drop only their own schemas. Pool search_path options or per-connection SET search_path scope business-data operations. No reviewed test intentionally resets public medicines/orders/accounts. Interrupted runs can leave test schemas; no broad schema cleanup is authorized.

A full server run with DATABASE_URL additionally enables PostgreSQL session storage in HTTP tests that do not inject a store (for example auth-api.test.js). That store can insert/update/delete public session rows and prune expired sessions. A configured full run therefore cannot be claimed to preserve browser demonstration sessions. Run the complete server suite without DATABASE_URL, then all twelve database-backed files with the guarded local connection. The handover provides exact commands and central test-store isolation requirements. This source review did not connect to a database or prove runtime preservation.

## Production migration precautions

The root script `npm run migrate:production` invokes the server production migration command. Production mode forces `NODE_ENV=production`, requires injected connection/TLS settings, does not load a local `.env`, checks the migration directory, and applies pending upward migrations under a lock and one transaction. The runner uses `public.pgmigrations` and checks ordering. Do not run this command without a reviewed migration plan, confirmed target, operator authorization, and recovery plan.

The secure verification migration depends on the existing `users`, `doctor_profiles`, and `doctor_verifications` tables and specifically named verification constraints. These are prerequisites in the earlier migrations. Repository order is valid, but live schema drift and the actual production history are unknown.

## Backups and recovery limits

This repository contains no documented database backup/restore command, retention policy, point-in-time recovery configuration, or recovery rehearsal. A migration transaction protects the migration batch from a partial commit on SQL failure; it is not a backup and does not reverse a committed migration. The verification migration is forward-only. The database provider's backup, restore, and point-in-time recovery procedures and recovery objectives must be confirmed outside this repository before production changes. Do not invent or assume them.
