# MedReach

MedReach is a college-project telehealth demonstration connecting Doctor discovery, appointments, consultation records, private document sharing, a fictional medicine Marketplace and a moderated Health Hub. It preserves a cream, navy and teal design with broad English/Hindi Patient-facing localization.

**Local integration is implemented and tested. Render + Neon deployment is prepared, not verified live.** Use fictional information only. Demonstration Doctors, qualifications, clinics, medicines and clinical examples are not a real medical/pharmacy service. MedReach is not for emergencies.

## Features by role

| Role | Implemented workflows |
| --- | --- |
| Patient | Authentication/recovery, Google onboarding, profile, approved Doctor discovery, availability, free booking or verified Test Mode appointment payment, cancellation, private documents/sharing, consultation/prescription history, medicine cart/entitlement/checkout/order recovery, Health Hub and notifications |
| Doctor | Onboarding/profile, credential submission, availability/rules/exceptions, appointment/consultation lifecycle, JaaS token eligibility, clinical notes/prescriptions, article drafts/covers/submission/revisions |
| Admin | Doctor credential review/audits, article moderation/history, medicine inventory and simulated fulfillment, appointment/medicine refund queues |

See the [feature-status matrix](docs/FEATURE-STATUS.md) for verified, partial and deferred boundaries. Real SMS and mandatory DocSentry scanning remain deferred. Doctor/Admin workspaces retain some English text. Normal paid execution requires Razorpay Test Mode; live-money operations are outside this checkpoint.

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

`client/` contains pages, components, contexts/hooks, API helpers, translations, assets and tests. `server/src/` separates routes, controllers, services, validation, security, data access, storage and jobs. `server/migrations/` holds 23 ordered changes. `server/scripts/` holds explicit operator commands. `docs/` contains current guides and preserved dated evidence. See [architecture](docs/ARCHITECTURE.md), [schema](docs/DATABASE.md), [API](docs/API.md) and [ten diagrams](docs/DIAGRAMS.md).

## Local installation and startup

Use Node 24.20.0 (`.node-version`), npm and the owner-provisioned PostgreSQL installation. Never initialize a replacement cluster or restore over existing development. The established Windows environment is `C:\dev\MedReach`, PostgreSQL `127.0.0.1:55459`, development database `postgres`, role `medreach_dev`.

```powershell
npm run install:deps
# Configure server/.env privately using server/.env.example as a reference.
# Preserve an existing .env; never copy the example over its credentials.
```

Keep connection/provider secrets server-side. Keep TEST_DATABASE_URL in a separate test shell. Use PAYMENT_ENFORCEMENT=required normally and verified TLS externally. See [environment configuration](docs/ENVIRONMENT.md).

For a **new approved local installation**, inspect migration SQL, target, effects, backup and recovery first; then use `npm --prefix server run migrate:up`. Existing verified development already has all 23 migrations. Do not repeat migrations/seeds unnecessarily or use down/reset to repair a mismatch. Production migrations require specific owner approval.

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
npm --prefix server test -- --testTimeout=15000
npm --prefix client test -- --testTimeout=15000 --maxWorkers=2
npm run lint
npm run build
git diff --check
```

Server tests do not load normal .env, strip provider credentials and never fall back to development. See [testing](docs/TESTING.md), [actual final evidence](docs/FINAL-RELEASE-READINESS.md) and [mandatory engineering safeguards](AGENTS.md). Passing tests do not certify production readiness.

Private uploads have bounded deterministic validation, ownership/sharing controls and safe download headers. Validated is not guaranteed malware-free. Three moderate migration-tool advisories remain without a compatible upstream fix. See [security](docs/SECURITY.md), [upload review](docs/UPLOAD-SECURITY-REVIEW.md) and [measured disabled DocSentry assessment](docs/docsentry-feasibility.md).

## Synthetic screenshots

Captured from an isolated loopback acceptance server using disposable test data, without personal medical records or external payments.

![Fictional Doctor directory](docs/screenshots/fictional-doctors.jpg)
![Synthetic article moderation](docs/screenshots/synthetic-article-moderation.jpg)
![Synthetic Marketplace order](docs/screenshots/synthetic-marketplace-order.jpg)

## Deployment, handover and team

The [offline deployment runbook](docs/deployment-readiness.md) covers build/start, health, TLS/cookies, owner-approved backup/migration/provisioning and rollback. No deployed hostname is asserted. Never push, access production or deploy without authorization. See [integrations](docs/INTEGRATIONS.md), [maintenance](docs/MAINTENANCE.md), [technical handover/viva](docs/HANDOVER-AND-VIVA.md) and [documentation index](docs/INDEX.md).

Verified Git identities and handoffs support this contribution summary: **Pragun** — central authentication/Doctor discovery, booking/consultations, provider/payment/security work and final integration; **prekshitsharma** — Marketplace catalog/cart/prescription synchronization, inventory and order workflows; **krish bhasin** — Health Hub articles/news/editorial/media workflows. Earlier v0 commits are prototype history, not an invented human contributor. This is a feature-level summary, not attribution of every line or generated asset.

## Limitations and next priorities

Owner work remains for least-privilege database roles, production privacy/clinical/pharmacy policies, real OAuth/mail/video/payment-webhook acceptance, backup restoration drills, monitoring and scheduler behavior on sleeping free instances. A settled retry verified all six requested widths, including actual 1440px, across the recorded role pages. Full assistive-technology and all-role Hindi acceptance are incomplete. The production build warns about a large initial JavaScript chunk. Prioritize these measured gaps and compatible security updates; optional SMS or an advisory ML worker requires deliberate privacy/scope approval.
