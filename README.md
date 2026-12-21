# MedReach

MedReach is a college-project telehealth demonstration connecting Doctor discovery, appointments, consultation records, private document sharing, a fictional medicine Marketplace and a moderated Health Hub. It preserves a cream, navy and teal design with broad English/Hindi Patient-facing localization.

**Local integration is implemented and tested. Render + Neon deployment is prepared, not verified live.** Use fictional information only. Demonstration Doctors, qualifications, clinics, medicines and clinical examples are not a real medical/pharmacy service. MedReach is not for emergencies.

## Features by role

| Role | Implemented workflows |
| --- | --- |
| Patient | Authentication/recovery, Google onboarding, profile, approved Doctor discovery, availability, free booking or verified Test Mode appointment payment with checkout recovery, cancellation, private documents, individual/bulk consent-based sharing and revocation during video consultations, consultation/prescription history, medicine cart/entitlement/verified checkout/order recovery, Health Hub and notifications |
| Doctor | Onboarding/profile, credential submission, availability/rules/exceptions, appointment/consultation lifecycle, JaaS token eligibility, active consultation document viewer alongside unsaved notes/prescriptions, article drafts/covers/submission/revisions |
| Admin | Doctor credential review/audits, article moderation/history, medicine inventory and simulated fulfillment, appointment/medicine refund queues with attempt tracking and partial-refund visibility |

See the [feature-status matrix](docs/FEATURE-STATUS.md) for verified, partial and deferred boundaries. Real SMS remains deferred. **DocSentry is a disabled-by-default, synthetic-only local ML prototype** (no upload, consultation or download hooks; never quarantines or approves real files — see [DocSentry prototype](docs/docsentry-local-prototype.md)). Doctor/Admin workspaces retain some English text. Normal paid execution requires Razorpay Test Mode; live-money operations are outside this checkpoint.

## Stack and architecture

React 19, React Router, Vite, Tailwind CSS; Node.js 24.20.0, Express 5, Zod; PostgreSQL 17, pg, ordered node-pg-migrate migrations and database sessions; Argon2id; Sharp; Google Identity/Gmail, Razorpay Test Mode, JaaS and bounded CDC RSS adapters.

```mermaid
flowchart LR
  UI[React browser] --> API[Express routes/controllers]
  API --> S[Services / validation / authorization]
  S --> R[Repositories and transactions]
  R --> DB[(PostgreSQL records / sessions / documents / covers)]
  S -. configured adapters .-> P[Google / Gmail / Razorpay Test Mode / JaaS]
```

`client/` contains pages, components, contexts/hooks, API helpers, translations, assets and tests. `server/src/` separates routes, controllers, services, validation, security, data access, storage and jobs. `server/migrations/` holds 24 ordered changes (including migration 24's transactional webhook deduplication, refund attempt/processed ledger and active slot-reservation index). `server/scripts/` holds explicit operator commands, including least-privilege production role preparation/finalization, Neon backup/restore rehearsal and the standalone synthetic DocSentry demo. `docs/` contains current guides and preserved dated evidence. See [architecture](docs/ARCHITECTURE.md), [schema](docs/DATABASE.md), [API](docs/API.md) and [ten diagrams](docs/DIAGRAMS.md).

## Local installation and startup

Use Node 24.20.0 (`.node-version`), npm and the owner-provisioned PostgreSQL installation. Never initialize a replacement cluster or restore over existing development. The established Windows environment is `C:\dev\MedReach`, PostgreSQL `127.0.0.1:55459`, development database `postgres`, role `medreach_dev`.

```powershell
npm run install:deps
# Configure server/.env privately using server/.env.example as a reference.
# Preserve an existing .env; never copy the example over its credentials.
```

Keep connection/provider secrets server-side. Keep TEST_DATABASE_URL in a separate test shell. Use PAYMENT_ENFORCEMENT=required normally and verified TLS externally. See [environment configuration](docs/ENVIRONMENT.md).

For an approved application database installation, inspect the SQL, target, effects and recovery plan before `npm --prefix server run migrate:up`. The last recorded development check predates migration 24. Use the [isolated test lab](docs/POSTGRES-17-DOCKER-TEST.md) for fresh and upgrade testing. Production migrations require specific owner approval and the [deployment runbook](docs/deployment-readiness.md).

```powershell
# Separate development terminals:
npm run dev:server
npm run dev:client
# Build frontend; ordinary backend startup:
npm run build
npm start
```

Vite serves port 5173 and proxies /api to port 3000. A deliberately configured production process serves client/dist and SPA history fallback through Express. `/api/health` reports liveness, not database/provider readiness.

## Synthetic demonstration data

The coordinated workflow preserves fourteen fictional bookable Doctors and verification examples, thirteen medicine fixtures/photos and ten English/Hindi article fixtures/covers. It prepares synthetic Patients, free clinical records, documents/shares and simulated historical orders without fabricated captured payments. Fourteen bundled AI-generated fictional portraits are explicitly labelled in discovery.

`npm run seed -- --dry-run` requires a reviewed non-secret target manifest and defaults to read-only planning. Writes require --apply, actual target checks and fresh backup confirmation. Production demo provisioning is a **separate** explicitly authorized TLS-only command. Legacy local-only guards remain intact. The current development role has elevated privileges and is deliberately refused by the new provisioner; owner privilege/ownership review is required before local write provisioning. Do not weaken this guard.

A secure stdin helper prepares one dedicated Patient, one additional approved fictional evaluation Doctor and one private Admin account. It hashes passwords with Argon2id, preserves existing accounts/passwords and never enables every seed account. No passwords are published. See [provisioning and role workflows](docs/SYNTHETIC-DATA.md).

## Testing and security

```powershell
# Securely configure TEST_DATABASE_URL for local medreach_test / medreach_tester.
# Verify actual identity and restricted role before destructive tests.
# Or use the isolated Docker PostgreSQL 17.12 lab (docs/POSTGRES-17-DOCKER-TEST.md).
npm --prefix server test
npm --prefix client test
npm run lint
npm run build
git diff --check
```

Verified release-candidate checks (all external providers mocked; isolated synthetic PostgreSQL 17.12 Docker lab for backend integration tests):

- **2,312 passing tests, 0 failed, 0 skipped**:
  - Backend: **91/91 files, 1,443/1,443 tests** (`192.69s`, fresh 24-migration install).
  - Frontend: **63/63 files, 869/869 tests** (`75.77s`).
- `npm run lint`: **0 warnings, 0 errors**.
- `npm run build`: succeeded (`2.15s`; existing `>500 kB` chunk-size notice).
- Migration `23 → 24` upgrade and fresh `0 → 24` install both verified with restricted roles (`medreach_app`, `medreach_migrator`, `medreach_provisioner`), append-only `booking_processed_refunds` grants, `pg_dump -Fc` and `pg_restore`.
- Phase 6C browser acceptance verified registration, login, doctor discovery, dismissed checkout recovery (same provider order), mocked medicine checkout, PDF upload/individual & bulk sharing/revocation/denied download, mocked live video room with unsaved draft persistence, responsive layouts (`360–1440 px`), keyboard focus and Admin queues.

Server tests do not load normal `.env`, strip provider credentials and never fall back to development. See [testing](docs/TESTING.md), [isolated Docker lab](docs/POSTGRES-17-DOCKER-TEST.md), [actual final evidence](docs/FINAL-RELEASE-READINESS.md) and [mandatory engineering safeguards](AGENTS.md). Passing automated tests do not certify production readiness.

### DocSentry synthetic-only prototype

DocSentry is implemented strictly as an **offline, disabled-by-default, synthetic-only local prototype** (`npm --prefix server run docsentry:local` with explicit `DOCSENTRY_LOCAL_ENABLED=true` and trusted local checkouts). It has **no hook into MedReach uploads, video consultations or downloads**, accepts no user file arguments, and never approves, rejects, quarantines or shares real files. A harmless synthetic text PDF produced a high-risk false alert (`0.9808`), and each cold subprocess takes ~15–21 s and ~177–210 MiB peak RSS. Real-file scanning remains deferred pending privacy/review workflow approval, OS-enforced isolation and Linux container benchmarking.

Private uploads rely on bounded deterministic validation, ownership/sharing controls and safe download headers. Validated is not guaranteed malware-free. After patching `cross-spawn` (`7.0.6 → 7.1.2`, critical resolved) and `react-router` / `react-router-dom` (`7.18.3 → 7.18.8`, high resolved; client now has 0 vulnerabilities), **2 moderate** migration-tool advisories remain in `server` (`glob@13.0.7` and `minimatch@10.2.6` via `node-pg-migrate@9.0.0`, invoked with `useGlob: false`). See [security](docs/SECURITY.md), [upload review](docs/UPLOAD-SECURITY-REVIEW.md), [DocSentry local prototype](docs/docsentry-local-prototype.md) and [measured feasibility assessment](docs/docsentry-feasibility.md).

## Synthetic screenshots

Captured from an isolated loopback acceptance server using disposable test data, without personal medical records or external payments.

![Fictional Doctor directory](docs/screenshots/fictional-doctors.jpg)
![Synthetic article moderation](docs/screenshots/synthetic-article-moderation.jpg)
![Synthetic Marketplace order](docs/screenshots/synthetic-marketplace-order.jpg)

## Deployment, handover and team

The [offline deployment runbook](docs/deployment-readiness.md) covers build/start, health, TLS/cookies, owner-approved backup/migration/provisioning and rollback. No deployed hostname is asserted. Never push, access production or deploy without authorization. See [integrations](docs/INTEGRATIONS.md), [maintenance](docs/MAINTENANCE.md), [technical handover/viva](docs/HANDOVER-AND-VIVA.md) and [documentation index](docs/INDEX.md).

Verified Git identities and handoffs support this contribution summary: **Pragun** — central authentication/Doctor discovery, booking/consultations, provider/payment/security work and final integration; **prekshitsharma** — Marketplace catalog/cart/prescription synchronization, inventory and order workflows; **krish bhasin** — Health Hub articles/news/editorial/media workflows. Earlier v0 commits are prototype history, not an invented human contributor. This is a feature-level summary, not attribution of every line or generated asset.

## Limitations and next priorities

Render + Neon deployment is prepared, not verified live. Owner work remains for applying least-privilege database roles in production, live Razorpay Test Mode webhook and JaaS provider acceptance, production privacy/clinical/pharmacy policies, backup restoration drills on the target host, monitoring and scheduler behavior on sleeping free instances. Remaining dependency exposure is limited to 2 moderate `node-pg-migrate@9.0.0` transitive advisories (`glob` / `minimatch`, migration-CLI-only with `useGlob: false`). The production build emits a chunk-size notice (`>500 kB`). Real SMS delivery and real-file DocSentry scanning remain deferred. Full assistive-technology and all-role Hindi acceptance are incomplete.
