# Synthetic data and dedicated evaluation access

All demo identities, qualifications, clinics, medicines and clinical records are fictional. They are unsuitable for real care. The directory labels seeded Doctors explicitly; Health Hub's author-only account remains non-bookable. The fourteen bookable seed Doctors remain non-login accounts. Their fourteen AI-generated 512 × 512 WebP photographs are bundled in `client/public/images/doctors/`; provenance/prompts are in `evidence/doctor-portrait-prompts.json`. The thirteen original medicine WebP photographs are unchanged.

## Coordinated provisioning

`npm run seed` now delegates to `server`'s `seed:demo`, replacing the older public-discovery entry point. It defaults to **read-only dry-run** and requires a reviewed manifest via `DEMO_PROVISION_MANIFEST`. Existing legacy local-only seed guards remain intact. No seed runs at application startup.

Copy `server/demo-provision.local.example.json` outside the repository, review the fixed local target, and set `DEMO_PROVISION_MANIFEST` to that private file path. Do not place a connection string or password in the manifest. The normal `server/.env` provides the existing development connection; do not overwrite it.

```powershell
# Run from the repository; manifest contains non-secret target/backup metadata.
npm run seed -- --dry-run
# Only after reviewing the plan and creating/verifying a fresh backup:
npm run seed -- --apply
```

The CLI checks the URL against host, port, database and role; rejects query/fragment and PostgreSQL environment overrides; verifies actual connected database, role, port, schema, restricted privileges and all 23 migrations. Local mode permits only the established `127.0.0.1:55459/postgres` development endpoint and `medreach_dev`. Writes require a non-empty backup file whose SHA-256 matches a target-bound confirmation less than 24 hours old, with `restoreListVerified: true`. This is an operator attestation of backup provenance/readability, not proof of restoration. Do a separate disposable restoration drill before production.

Modules execute sequentially under a coordinator lock:

1. Insert missing thirteen catalog fixtures; preserve matching renamed/inactive products, prices and stock.
2. Create fourteen approved Doctors, pending/rejected/incomplete examples and five Patients. Preserve existing identities; mismatched role/name/non-login hash causes rollback. Use valid visibly synthetic PDFs, credential examples and dynamic availability. Expired finite recurring rules can receive a new future window; existing active or open-ended rules are preserved.
3. Create ten articles, PostgreSQL cover objects and moderation history through existing article services. Preserve edited/withdrawn/archived records; resume unfinished seed publication conservatively. The collection includes English and Hindi articles, not ten translation pairs.
4. Add two clearly keyed historical **simulated** medicine orders for the fictional primary Patient, using transactional stock and Rx entitlement logic. Create no Razorpay/provider IDs or payment rows. Successful online payment is never claimed for these examples.

Each module owns its transaction; publication uses the existing resumable service workflow. A later failure can leave earlier completed modules. Review the failure and safely repeat; never reset to retry. Read-only coordinator dry-run performs no inserts and does not advance sequences. The older low-level clinical seed's rollback-based dry-run can advance sequences and is not the canonical operator command.

Existing older malformed seed documents and older future-dated completed records are **preserved**, not silently repaired in development. New installations get the corrected fixtures. Existing expired prescriptions are not extended or overwritten to force an order; a refusal requires explicit review.

## Protected deployment demonstration provisioning

Prepared, **not executed against a remote service**. It is separate from local seeding. Make a private manifest with `mode: "production-demo"`, the exact intended host/port/database/restricted role, `schema: "public"`, and fresh verified backup metadata. Use securely injected `DATABASE_URL`, `DATABASE_SSL=true`, `NODE_ENV=production`. Remove connection query overrides; certificate verification remains enabled. A non-secret example hostname must never be interpreted as a deployed endpoint.

The exact production role is `medreach_provisioner`, created/finalized by the reviewed scripts in [production database preparation](PRODUCTION-DATABASE-MIGRATION-PREPARATION.md). The manifest must use the fresh migration-23 `backup-pre-provisioning-YYYYMMDD-HHmm` checkpoint archive and must be applied within the existing 24-hour guard. After coordinated data and the three evaluation accounts succeed, the owner runs `production-lock-provisioner.psql` so this role is `NOLOGIN`.

After owner approval of that exact target and backup, the manual commands are:

```powershell
npm --prefix server run provision:demo -- --authorize-demo-provisioning --dry-run
npm --prefix server run provision:demo -- --authorize-demo-provisioning --apply
```

Do not run these during local stabilization. Do not relax legacy seed guards or point tests at production. Test-mode provisioning requires `NODE_ENV=test`, explicit local `TEST_DATABASE_URL`, a restricted test role and an isolated `mr_provision_*` schema. Remote authorization parsing is tested without making a remote connection.

## Three private interactive accounts

Prepare coordinated data first. From PowerShell, use the same reviewed target/backup manifest and run:

```powershell
./server/scripts/provision-evaluation-accounts.ps1
# Only after explicit owner authorization of the production demo target:
./server/scripts/provision-evaluation-accounts.ps1 -AuthorizeDemoProvisioning
```

The helper prompts without echo and passes JSON through stdin directly to Node. Passwords never become command arguments or files. The Node CLI bounds stdin to 16 KiB, accepts exactly Patient/Doctor/Admin passwords, requires distinct 12–128-character values and hashes with the application's Argon2id implementation. Plaintext necessarily exists transiently in process memory; JavaScript/PowerShell strings cannot guarantee zeroization. Use a trusted private terminal, no transcript, and a password manager for distribution.

The Patient and Doctor addresses are `evaluation.patient@medreach.example.test` and `evaluation.doctor@medreach.example.test`. The Admin identifier is returned privately by the provisioning command and must be distributed only to its reviewer. These are reserved fictional evaluation identities, not deliverable email addresses. No password or Admin sign-in bundle is published. Existing matching accounts retain their original passwords; collisions or unexpected Doctor approval state fail without promotion/reset. Only these dedicated accounts are provisioned for interaction, never all seed accounts. Disable/remove evaluation access deliberately before any real clinical operation; use existing owner-controlled administration, not a reset script.

The dedicated approved evaluation Doctor is an additional fictional profile, separate from the fourteen catalog Doctors, with synthetic credentials and two free slots tomorrow in India time. Repeating account provisioning does not restock, change passwords, reapprove profiles or refresh its availability. Use the Doctor availability UI for additional windows. Admin access must be distributed privately to a reviewer, never listed with credentials in a public README.

## Evaluation workflows

Patient: sign in → discover the fictional free evaluation Doctor → book a free slot → upload a synthetic PDF → share only with that appointment → review a completed seed record via the intended fixture account in isolated acceptance → browse/cart OTC and eligible prescription medicines → exercise local mock checkout/recovery, never external payment here.

Doctor: sign in → inspect synthetic approval/credentials → create availability → inspect booked appointments → exercise ready/room/clinical lifecycle only with synthetic fixtures and mocked media → draft a health article, add a cover and submit.

Admin: sign in privately → review pending/incomplete Doctor examples → inspect moderation/revisions → review catalog/orders/refund states. Real credential verification, payment/refund execution and clinical approval are separate owner-controlled operations.

## Verification boundary

`demo-provisioning.integration.test.js` builds all 23 migrations in a unique restricted local test schema, verifies dry-run writes nothing, provisions all modules twice, checks ten published articles/covers and zero fabricated payment rows, verifies dedicated password hashes, preserves them on repeat and checks an incorrect target refusal. It cleans up only its own disposable schema. This does not establish remote provisioning or production readiness.

## Local-only privilege limitation

The existing medreach_dev development role was found to have superuser/create-database/create-role privileges during final verification. The provisioner deliberately refuses it, including local planning, rather than weakening its least-privilege guard. No local role, credential or development data was changed. Restricted test provisioning passes in disposable schemas. Production no longer depends on copying this role: exact `medreach_migrator`, `medreach_app` and `medreach_provisioner` ownership/grant scripts have been locally rehearsed. Local write provisioning remains refused until a separate owner-approved local role change.

Private JSON stdin is assembled as bounded bytes and strictly decoded once as UTF-8, so multibyte passwords survive arbitrary stream chunk boundaries. Raw temporary byte buffers are cleared after parsing; managed strings still have the documented memory limitation.

The legacy seed:public-discovery command also delegates to the protected local coordinator. Its former NODE_ENV-only write path is retired; direct use of that old entry cannot bypass target/role/backup checks or silently seed a remote database. A missing manifest is refused before any database connection.
