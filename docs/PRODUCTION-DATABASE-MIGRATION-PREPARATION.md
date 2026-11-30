# Production database backup and migration preparation — 30 November 2026

This is an **offline preparation record**, not evidence that Neon was contacted or that a deployment/migration occurred. The approved source is only Neon project `medreach-db`, recovery branch `backup-pre-final-deployment`, database `neondb`. The production branch is excluded. Render service `medreach` is currently outside this task and must not be changed.

Repository checkpoint reviewed: `2899eb5a43a3c17018b8bb5cf17ba83831afde5f`. PostgreSQL 17.11 `pg_dump`, `pg_restore`, `psql`, `createdb` and `dropdb` are installed at `C:\Program Files\PostgreSQL\17\bin`. A PostgreSQL 17 client is compatible with the reported PostgreSQL 17.12 server for this rehearsal; the actual remote endpoint and archive remain unverified until the owner performs the gated backup.

## Private recovery-branch backup gate

Do not paste a connection string, hostname, role or password into chat, Git, a command, a transcript or a checked-in file. These scripts support **Windows PowerShell 5.1 and PowerShell 7+** and refuse an older engine. They use .NET APIs for BOM-free UTF-8 and SHA-256 rather than PowerShell-version-specific encodings/cmdlets. In a private Windows PowerShell 5.1 window with transcription disabled, open the recovery branch's **direct/non-pooler** Connect dialog and run exactly:

```powershell
Set-Location C:\dev\MedReach
if ($PSVersionTable.PSVersion -lt [Version]'5.1') { throw 'Windows PowerShell 5.1 or newer is required.' }
$caBundlePath = 'C:\Users\pragu\medreach_backups\mozilla-cacert-427c064216761a1e.pem'
& .\server\scripts\backup-neon-recovery.ps1 `
  -CaBundlePath $caBundlePath `
  -ExecuteApprovedRecoveryBackup
```

The script separately prompts for the exact branch, Neon endpoint ID, direct host, port, database and role, then accepts the password with a hidden `SecureString` prompt. Do not use the self-test-only parameters documented in source; they require an explicit synthetic harness gate and are not an operator credential path. The real password is supplied to PostgreSQL tools only through the temporary process environment, is never a command argument/URL/file, and the unmanaged conversion buffer is zeroed afterward. Managed PowerShell strings/process memory cannot provide a perfect zeroization guarantee, so use a trusted private terminal.

The first owner attempt stopped safely with `certificate verify failed`: Neon documents that the EDB Windows libpq/OpenSSL build may not load Windows roots for `sslrootcert=system`. Neon uses standard public PKI certificates from Let's Encrypt; `require` without authentication is not an acceptable fallback. The replacement trust input is curl's CA extract from Mozilla, dated 5 November 2026. It was downloaded with HTTPS together with curl's published checksum, verified as SHA-256 `427c064216761a1e72a8b30f0d954d08cb6e4435a82091fb865afd20c8497285`, parsed as 118 X.509 roots, and confirmed to contain currently valid ISRG Root X1/X2. The PEM and a BOM-free validation record are private files outside Git:

- `C:\Users\pragu\medreach_backups\mozilla-cacert-427c064216761a1e.pem`
- `C:\Users\pragu\medreach_backups\mozilla-cacert-427c064216761a1e.pem.verification.json`

The script requires that explicit PEM path, pins its full SHA-256 and certificate count, re-parses all certificates, rechecks valid ISRG Root X1/X2, and requires the adjacent source/checksum validation record. It refuses a pooler/IP/non-Neon host, any database other than `neondb`, a branch name other than `backup-pre-final-deployment`, or an incorrect explicit owner-approval phrase. Before the first connection, the direct hostname's first DNS label must exactly equal the recovery branch endpoint ID copied separately from Neon; pooled hostnames therefore fail. The approval phrase includes both branch and endpoint ID.

PostgreSQL 17 libpq is required. The script removes service/option/client-certificate/protocol and OpenSSL trust-path overrides, then sets `PGSSLMODE=verify-full`, `PGSSLROOTCERT` to the validated pinned PEM and `PGCHANNELBINDING=require`. It supplies the exact DNS hostname to libpq. The connection must therefore chain to the explicit reviewed CA bundle, match the endpoint hostname and establish SCRAM channel binding; any failure is terminal and reported through a sanitized category without echoing raw endpoint/provider errors. Never change this to `require`, `prefer`, `verify-ca`, `channel_binding=disable/prefer`, a pooled host or an unreviewed root. See Neon's [Windows/libpq trust-store analysis](https://neon.com/blog/postgres-needs-better-connection-security-defaults), curl's [Mozilla CA extract documentation](https://curl.se/docs/caextract.html), and PostgreSQL's [`verify-full`](https://www.postgresql.org/docs/17/libpq-ssl.html), [`PGSSLROOTCERT`/`PGCHANNELBINDING`](https://www.postgresql.org/docs/17/libpq-envars.html) documentation. The branch label itself remains an owner assertion from the Neon UI; the pre-connect technical binding is endpoint ID ↔ direct hostname. If the UI does not show that endpoint on `backup-pre-final-deployment`, stop.

After TLS/authentication, a read-only transaction verifies the connected database, role and PostgreSQL 17 major version. A second read-only transaction requires exactly the first ten repository migration names in order; fixed-length element-by-element comparison handles null/empty output safely under StrictMode. Original public catalog relation/sequence owners and the public schema owner are recorded separately in the private verification JSON before the custom-format, compressed, no-owner/no-ACL `pg_dump`. The script creates a timestamped archive and sanitized verification JSON only in the existing private `medreach_backups` directory outside Git. `pg_restore --list`, non-empty entry count, byte length and SHA-256 are verified. It does not run a migration or SQL write against Neon.

`pg_dump` necessarily takes ordinary `ACCESS SHARE` locks and reads catalog/table contents. `--lock-wait-timeout=10s` makes it fail instead of waiting indefinitely. The backup role supplied by the owner may be privileged, but the scripted source operations remain read-only; a dedicated backup role is preferable when Neon supports the required access. No source credentials are retained.

## Disposable local restoration and migration rehearsal

After the backup script succeeds, review the two private paths it reports and run, again in a private terminal:

```powershell
Set-Location C:\dev\MedReach
& .\server\scripts\rehearse-neon-restore.ps1 `
  -BackupPath '<private dump path>' `
  -VerificationPath '<private verification JSON path>' `
  -ExecuteDisposableRehearsal
```

Do not substitute the development database. The script:

1. Restricts both input files to the private backup directory and rechecks archive SHA-256, size, branch/database identity and ten migration names.
2. Prompts privately for the local administrative password and restricted `medreach_tester` password. It verifies the exact local `127.0.0.1:55459/template1` maintenance connection and database-creation authority, then verifies that the restricted role is not superuser and lacks `CREATEDB`/`CREATEROLE`. It never connects to the development database `postgres`.
3. Uses the administrative role on `template1` only to create one unpredictable `medreach_restore_*` database owned by the restricted role.
4. Restores with `--no-owner --no-privileges --exit-on-error` as the restricted role.
5. Compares the restored `pgmigrations` names/order with repository migrations 1–10 and captures only aggregate counts for users, Patients, Doctors, appointments and slots.
6. Clears inherited PostgreSQL service/host/database/user/port overrides, `NODE_OPTIONS` and `TEST_DATABASE_URL`; replaces `DATABASE_URL` with a percent-encoded URL containing only the restricted credentials and generated loopback database; and sets local TLS false. It invokes `node server/scripts/migrate.js production`, the exact Node command declared by `migrate:production`, without npm, `--env-file` or `server/.env`. The runner therefore cannot inherit a configured development/remote target. It requires all 23 names in repository order and unchanged core aggregate counts.
7. Writes a sanitized private rehearsal report and drops only the exact generated disposable database from `template1` with `WITH (FORCE)`. A cleanup failure is reported as an owner action; never broaden the drop target.

The rehearsal temporarily holds the local password in process memory and a percent-encoded `DATABASE_URL` in that process environment because the application migration runner requires it. It does not load or overwrite `server/.env`, connect to Neon, or connect to/use the development database. Original Neon owners in the backup attestation are explicitly distinct from restored owners: `--no-owner` assigns restored application objects to `medreach_tester`; neither result is represented as the other. The archive contains production-like records and remains sensitive even though the report contains aggregates only.

## Windows PowerShell 5.1 synthetic verification

The repository harness is operator-development evidence only; it never contains real credentials and its fake executables cannot open a database connection. It was executed successfully under `powershell.exe` 5.1 on 30 November 2026:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\server\scripts\test-database-preparation-scripts.ps1
```

The harness compiled local fake `psql`/`pg_dump`/`pg_restore`/`node` executables in a unique Windows temporary directory, exercised both scripts end to end, then validated and removed only that directory. Passing cases covered the pinned CA/checksum/X.509 validation, effective `verify-full` + explicit PEM + `channel_binding=require` environment, archive/attestation creation, restoration, migrations 10→23, aggregate preservation, ownership provenance and cleanup. Refusal cases covered endpoint-ID/hostname mismatch before any tool call, a sanitized synthetic TLS certificate failure, an empty migration list under StrictMode, and a backup outside the private directory before any tool call. It also injected development-shaped `DATABASE_URL`/`TEST_DATABASE_URL`, production-shaped `PGHOST`/`PGDATABASE`/`PGSERVICE`, `NODE_OPTIONS` and untrusted OpenSSL CA overrides; the fake processes proved they were cleared/replaced with only the pinned CA and generated loopback database. UTF-8 output was verified BOM-free and archive SHA-256/size were rechecked. This validates orchestration and guards, not real Neon TLS, authentication, archive semantics or migration compatibility with the actual recovery data.

## Migration history comparison

Reported remote state says ten migrations are applied, but their **actual names have not yet been observed**. That comparison is deliberately blocked until the approved recovery backup operation. The required repository prefix is:

1. `1788175200000_create-public-discovery-schema`
2. `1788175300000_create-authentication-schema`
3. `1788175400000_create-appointment-booking-schema`
4. `1788775500000_create-consultation-lifecycle`
5. `1789375600000_add-consultation-clinical-workspace`
6. `1790000000000_add_search_aliases`
7. `1790100000000_add-recurring-availability-rules`
8. `1790200000000_add-availability-exceptions`
9. `1790300000000_add-availability-exception-groups`
10. `1790400000000_secure-doctor-verification`

Any missing, extra, reordered or renamed entry stops the backup workflow. Do not fake `pgmigrations` or manually replay files.

## Review of pending migrations 11–23

The project runner uses the fixed repository directory, `useGlob:false`, order checking, advisory locking and one transaction for the entire pending batch. All pending work is upward-only in production. Most migrations intentionally refuse `down`; even the Marketplace migration that defines `down` must not be used for production rollback. Recovery is an owner-approved restore or reviewed forward correction.

| # | Migration | Dependencies and data effect | Compatibility/lock review |
| --- | --- | --- | --- |
| 11 | `1790500000000_add-patient-medical-documents` | Requires appointments, Patient profiles and users. Adds an appointment `(id, patient_id)` unique constraint plus private document/blob, appointment-share and audit tables. No row backfill. | Brief `ACCESS EXCLUSIVE` on appointments for constraint creation; scans/validates the existing table. Existing appointment PK makes duplicate `(id, patient_id)` impossible, but rehearsal must prove catalog/ownership compatibility. Forward-only. |
| 12 | `1790700000000_add-account-verification-and-recovery` | Adds nullable verification/mobile fields to users, an E.164 check/partial unique mobile index, verification challenges and reset tokens. Existing rows receive NULL fields; no identity is verified or reset. | User table locks and index build. Since the mobile column is new/NULL, existing rows should satisfy uniqueness. Forward-only. |
| 13 | `1790800000000_add-google-identity` | Adds non-null `onboarding_required DEFAULT false`; creates external Google identity table/FKs. | Existing users receive false. PostgreSQL 17 can use a constant missing value without a full data rewrite, but an `ACCESS EXCLUSIVE` schema lock is still needed. Forward-only. |
| 14 | `1790900000000_add-doctor-credential-documents` | Requires Doctor profiles/users. Adds credential blob and audit tables; no existing Doctor status/content changes. | New objects/FKs/indexes only. Future blobs affect storage/backup size, not this migration. Forward-only. |
| 15 | `1791000000000_add-profile-state-columns` | Adds nullable Patient state and Doctor clinic-state columns. | Short schema locks; no backfill and no existing address transformation. No explicit down function. |
| 16 | `1791100000000_add-durable-google-nonces` | Adds durable Google nonce table/index. | New object only; no existing login/session migration. Forward-only. |
| 17 | `1792100000000_add-booking-payments` | Requires Patients, Doctors, slots and appointments. Adds appointment payment and webhook tables with Test-Mode-only/status/amount/FK/partial-unique constraints. | No fabricated payment rows or booking transformations. New objects only. Forward-only. |
| 18 | `1792100000100_add-payment-refund-tracking` | Requires migration 17. Adds refund columns/default, then replaces payment status/refund checks to include uncertain/pending/failure/partial states. | Payment table is newly introduced in the same pending batch and should be empty on a ten-migration source. Table locks are held in the single transaction. Forward-only. |
| 19 | `1792200000000_create-medicine-marketplace-schema` | Requires Patients, users and clinical prescription items. Adds medicines/orders/order-items/Rx allocations; adds nullable `medicine_id` and `authorized_quantity` to existing prescription items with a both-null-or-valid-pair check. | Existing prescriptions remain valid with both new columns NULL; no catalog matching or medicine seed occurs. Locks the prescription-items table for columns/constraint/index. Defines a destructive down path but production policy prohibits using it. |
| 20 | `1792300000000_create-health-articles-schema` | Requires Doctor profiles/users. Creates categories, articles, immutable revisions and moderation events; inserts exactly ten fixed category rows. | First deliberate data insert, limited to the new category table. Composite FKs enforce same-article revisions. No Doctor/profile transformation. Forward-only. |
| 21 | `1792400000000_create-medical-news-schema` | Creates news sources/items and inserts two fixed CDC source rows. | Second deliberate data insert, limited to the new source table; it does not fetch the network or ingest news during migration. Down exists but production rollback remains restore/forward-fix only. |
| 22 | `1792500000000_create-article-cover-objects` | Requires article metadata only operationally; creates bounded PostgreSQL cover-blob table. | New table/check only, no conversion of old cover paths/bytes. Forward-only. |
| 23 | `1792600000000_add-medicine-payments` | Requires Marketplace medicines/orders and clinical prescription items. Adds medicine payment, inventory/Rx reservation and webhook-event tables. Historical simulated orders intentionally remain without payment rows. | New constrained tables/FKs/indexes only; no provider calls, stock changes, payment fabrication or backfill. Forward-only. |

The all-or-nothing runner reduces partial-version risk but holds all migration locks until commit. Rehearsal timing and archive size must be recorded before choosing a maintenance window. A failed batch rolls back database changes; it does not make an old application version automatically compatible with a newer successful schema.

## Neon role separation for owner review

Do not use `neondb_owner` for the running application or synthetic provisioning. Its reported `CREATEDB` and `CREATEROLE` make it an administrative recovery role. Passwords must be generated/injected in Neon/Render secret controls, never embedded in SQL files or shell commands.

Prepare three `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS` roles:

- **migration role** — used only by the one-off migration job. It needs `CONNECT`, `USAGE/CREATE` on `public`, ownership (not merely grants) of all existing application relations/sequences it must alter, and ownership of objects it creates. Before changing ownership, inventory every object/extension and rehearse the exact ownership transfer on the restored database. Do not grant it membership in the privileged owner role as a shortcut.
- **application role** — long-lived Render runtime role. It needs `CONNECT`, `USAGE` on `public`, ordinary `SELECT/INSERT/UPDATE/DELETE` on application tables and `USAGE/SELECT` on their sequences, but no schema `CREATE`, object ownership or role/database creation. Configure migration-role default privileges so future tables/sequences receive these grants.
- **synthetic provisioning role** — separate, temporary login with the same non-privileged flags and only the table/sequence DML needed by the reviewed provisioning modules. It must pass the existing target/privilege/migration/backup guards. Rotate or revoke login after the approved demo provisioning. It must not own schema objects or run migrations.

The owner/admin must retain recovery ability. Because the ten existing objects are reportedly owned through a privileged Neon owner, final ownership/grant SQL cannot be safely prescribed before the restored catalog is inventoried. Blind `REASSIGN OWNED`, blanket role membership, database-owner promotion or public-schema grants are prohibited. Capture `pg_class`/`pg_namespace` ownership and extension membership in the local rehearsal, then prepare exact object-scoped SQL and test application/provisioning denial of DDL before any remote role change.

## Dependency advisories and remaining blockers

The server audit was rechecked against the npm registry on 30 November 2026 and remains three moderate findings, zero high/critical: `glob` cancellation/path traversal, `minimatch` pattern amplification and the transitive `node-pg-migrate` chain. npm currently proposes `node-pg-migrate` 7.6.1 as a semver-major change from the installed 9.0.0; that downgrade is not an established safe fix for this repository. Migration tooling is operator-only; the runner fixes the migrations directory and sets `useGlob:false`, which reduces exposed pattern input but does not remove the vulnerable packages. Do not force a migration-tool downgrade, cross-major override, suppression or `npm audit fix --force`. Recheck upstream/audit immediately before deployment and obtain explicit owner risk acceptance if unresolved.

Current blockers before a migration can be approved:

- no independent recovery-branch archive/checksum/restore listing yet;
- actual remote migration names/order not yet observed;
- no restored ten-migration catalog/ownership inventory or successful 10→23 rehearsal yet;
- no measured migration duration/lock window from the recovered dataset;
- migration/application/provisioning roles and exact object ownership/default privileges not yet created or denial-tested;
- production branch remains explicitly out of scope and must never be used for this rehearsal;
- Render must remain unchanged; deployment/provider/operational blockers in [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) still apply.

After the private backup and local rehearsal succeed, report only archive path/checksum/size, migration-name comparison, aggregate preservation, elapsed migration time, cleanup result and sanitized catalog/role findings. Never report credentials, URLs, hostnames or sensitive rows.
