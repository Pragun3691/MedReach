# Production database backup and migration preparation

This runbook targets migration 24. Its recorded real restore and role rehearsal below are dated evidence for the earlier 10→23 release. Before any new operation, obtain approval for the exact recovery branch, source migration count, target and operation. Run backup reads against the approved checkpoint branch. Run restoration only on the separately isolated rehearsal instance.

Repository checkpoint reviewed: `2899eb5a43a3c17018b8bb5cf17ba83831afde5f`. PostgreSQL 17.11 `pg_dump`, `pg_restore`, `psql`, `createdb` and `dropdb` remain installed at `C:\Program Files\PostgreSQL\17\bin`; that installation was not upgraded or reconfigured. The owner completed the gated read-only recovery-branch backup. Its archive and verification record are identified below; no further Neon connection is needed for the local rehearsal.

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

The script requires the pinned PEM, its adjacent validation record and the exact approved branch. It accepts the historical branch or a timestamped deployment/provisioning checkpoint via `-ApprovedRecoveryBranch`. Supply `-ExpectedMigrationCount 10`, `23` or `24` according to the verified source state. It requires `neondb` and the exact direct hostname and endpoint ID. The approval phrase names the branch and endpoint ID.

PostgreSQL 17 libpq is required. The script removes service/option/client-certificate/protocol and OpenSSL trust-path overrides, then sets `PGSSLMODE=verify-full`, `PGSSLROOTCERT` to the validated pinned PEM and `PGCHANNELBINDING=require`. It supplies the exact DNS hostname to libpq. The connection must therefore chain to the explicit reviewed CA bundle, match the endpoint hostname and establish SCRAM channel binding; any failure is terminal and reported through a sanitized category without echoing raw endpoint/provider errors. Never change this to `require`, `prefer`, `verify-ca`, `channel_binding=disable/prefer`, a pooled host or an unreviewed root. See Neon's [Windows/libpq trust-store analysis](https://neon.com/blog/postgres-needs-better-connection-security-defaults), curl's [Mozilla CA extract documentation](https://curl.se/docs/caextract.html), and PostgreSQL's [`verify-full`](https://www.postgresql.org/docs/17/libpq-ssl.html), [`PGSSLROOTCERT`/`PGCHANNELBINDING`](https://www.postgresql.org/docs/17/libpq-envars.html) documentation. The branch label itself remains an owner assertion from the Neon UI; the pre-connect technical binding is endpoint ID ↔ direct hostname. If the UI does not show that endpoint on `backup-pre-final-deployment`, stop.

After TLS/authentication, the backup verifies the connected identity and compares every migration name against the requested ordered repository prefix. The private record includes the original relation/schema owners, archive size and SHA-256. A migration-24 archive must contain both the refund ledger definition and table-data entry in `pg_restore --list`. The backup command reads only.

`pg_dump` necessarily takes ordinary `ACCESS SHARE` locks and reads catalog/table contents. `--lock-wait-timeout=10s` makes it fail instead of waiting indefinitely. The backup role supplied by the owner may be privileged, but the scripted source operations remain read-only; a dedicated backup role is preferable when Neon supports the required access. No source credentials are retained.

## Disposable local restoration and migration rehearsal

### PostgreSQL 17.12 attribute-version compatibility gate

The first real restore attempt stopped on `pg_restore: ERROR: unrecognized parameter "pg_attver"`. Read-only inspection found all installed Windows client/server binaries are PostgreSQL **17.11**. The recovery source is PostgreSQL **17.12**. PostgreSQL 17.12 introduced composite-attribute versioning for CVE-2026-6460; the [official PostgreSQL commit notice](https://www.postgresql.org/message-id/E1xQQFr-000000003OT-3txh%40gemulon.postgresql.org) explains that a dump of a patched server made by an older `pg_dump` can contain `ALTER COLUMN ... SET (pg_attver=...)`, which a pre-fix server rejects. Do not edit the archive, strip these statements, disable the protection or ignore the restore error.

Updating only `pg_restore` is not sufficient for this existing archive because the **target server** must understand/ignore the protected internal option. The supported rehearsal target is therefore a separately isolated PostgreSQL 17 server at **17.12 or newer**, with same-major 17.12+ `psql` and `pg_restore`. PostgreSQL recommends using newer dump tools, and does not guarantee loading output into an older server even within compatibility-sensitive cases. See the official [17.12 release notes](https://www.postgresql.org/docs/17/release-17-12.html), [pg_dump compatibility guidance](https://www.postgresql.org/docs/17/app-pgdump.html) and [pg_restore error/transaction behavior](https://www.postgresql.org/docs/17/app-pgrestore.html).

The rehearsal script now requires an explicit PostgreSQL binary directory and isolated port. It rejects the known existing ports 5432 and 55459, verifies both tools are major 17 minor 12+, then connects only to loopback `template1` and verifies the actual server reports `server_version_num >= 170012` **before creating any database**. A mismatched tool or server stops without a create/restore/drop operation. The synthetic Windows PowerShell 5.1 harness proves 17.11 tools are refused before the first database connection.

Historical evidence from 30 November 2026:

- private archive `neon_recovery_pre_final_20261130_135626.dump`: 70,518 bytes; SHA-256 `617035e0902f3e288127f36734c58b499af360eef642c382fbe159b654e7e09d`; size and checksum still match the original verification record;
- the established PostgreSQL 17.11 cluster was restarted from `C:\Users\pragu\AppData\Local\Temp\medreach_browser_pg` with its recorded loopback/55459 options; a read-only `template1` query returned no database matching `medreach_restore_%`, independently verifying cleanup of the failed rehearsal;
- the archive verification record contains exactly the first ten repository migration names in the same order and has `restoreListVerified: true`;
- the installed service binaries/data directory at the normal installation are 17.11 and must not be upgraded or reused for this rehearsal incidentally;
- Docker and Podman are not installed; WSL is present but distribution access was unavailable.

### Prepared isolated PostgreSQL 17.12 runtime

The owner approved EDB's official Windows x64 binary distribution. `postgresql-17.12-2-windows-x64-binaries.zip` was downloaded over HTTPS from EDB's [binary archive page](https://www.enterprisedb.com/download-postgresql-binaries). Its 386,262,342-byte content hashes to `520c8c6f19abb3b31fa83ec5e486e2f769eedd7593d94e60a7cda8a5bfb4df91`, exactly matching EDB's [published SHA-256 file](https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip.sha256). Windows Authenticode reports `Valid` with signer `EnterpriseDB Corporation` for `postgres.exe`, `initdb.exe`, `psql.exe` and `pg_restore.exe`. The verified archive is retained at `C:\dev\pg-rehearsal`; the binaries were extracted to `C:\dev\pg-rehearsal\17.12\pgsql`. Nothing was added to system PATH and no Windows service was registered.

`prepare-isolated-postgres-rehearsal.ps1` was executed once under Windows PowerShell 5.1. It initialized `C:\dev\pg-rehearsal\data-17.12`, generated high-entropy passwords in memory, used a temporary ACL-protected `initdb` password file, removed that file, and stored the two credentials only as current-user/machine DPAPI-encrypted `PSCredential` XML files in `C:\dev\pg-rehearsal\credentials`. That directory grants access only to the owner and SYSTEM. Do not rerun the initializer: it refuses existing data or credential directories.

The new server is PostgreSQL 17.12 and listens exclusively on `127.0.0.1:55460`; `listen_addresses`, actual server address/port and `server_version_num=170012` were queried from `template1`. Host/local authentication is `scram-sha-256`. Local server TLS is off because this instance is loopback-only; this does not alter or weaken the mandatory remote Neon `verify-full` policy. The dedicated admin is a superuser only inside this isolated cluster. `medreach_rehearsal_runner` is a login with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`, and its password login was tested. Only `postgres`, `template0` and `template1` exist. Ports 5432 and 55459 remain separate listeners, and neither their binaries nor data were changed.

### Successful real restoration rehearsal

The owner executed the real archive rehearsal and reported `C:\Users\pragu\medreach_backups\medreach_restore_20261130144313_cea0c879.rehearsal.json`. The report's archive SHA-256 matches the original verification record. It used PostgreSQL 17.12 `psql`/`pg_restore` and server `170012`, started with the exact verified ten migrations and finished with all 23 repository migrations in order. Migration execution took **2,238 ms**. Aggregate counts were unchanged: 5 users, 2 Patients, 3 Doctors, 0 appointments and 0 slots. The report records `sourceDatabaseContacted: false` and `disposableDatabaseDropped: true`.

The original ownership record contains 31 public tables/sequences, all owned by `neondb_owner`; `public` is owned by `pg_database_owner`. The no-owner restore correctly recorded the same 31 objects as owned by `medreach_rehearsal_runner`. The JSON inventory is represented as an object containing `value` and `Count`; consumers must inspect its 31-element `value` collection rather than mistake the wrapper for one catalog object.

After approval, run the restoration rehearsal in a private Windows PowerShell terminal with transcription disabled. The following command selects the historical migration-10 archive. For a migration-23 or migration-24 archive, replace both file paths and pass the exact `-ApprovedRecoveryBranch` and `-ExpectedSourceMigrationCount 23` or `24`.

```powershell
Set-Location C:\dev\MedReach
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\server\scripts\rehearse-neon-restore.ps1 `
  -BackupPath 'C:\Users\pragu\medreach_backups\neon_recovery_pre_final_20261130_135626.dump' `
  -VerificationPath 'C:\Users\pragu\medreach_backups\neon_recovery_pre_final_20261130_135626.verification.json' `
  -ExpectedSourceMigrationCount 10 `
  -RehearsalPostgresBin 'C:\dev\pg-rehearsal\17.12\pgsql\bin' `
  -RehearsalPort 55460 `
  -AdminCredentialPath 'C:\dev\pg-rehearsal\credentials\admin.credential.xml' `
  -RestrictedCredentialPath 'C:\dev\pg-rehearsal\credentials\restricted.credential.xml' `
  -ExecuteDisposableRehearsal
```

The DPAPI files can be decrypted only by the same Windows account on this machine. Omitting both credential-file arguments preserves the original interactive role and hidden-password prompts. Supplying only one file is refused. Never open, copy, print or commit either credential file.

Do not substitute the development database. The script:

1. Restricts both input files to the private backup directory and rechecks archive SHA-256, size, branch/database identity and the requested ordered 10, 23 or 24 names.
2. Imports the prepared same-user DPAPI credentials (or, when both file options are omitted, prompts privately for the two roles/passwords). It verifies the exact explicit loopback port and `template1` maintenance connection, PostgreSQL 17.12+ server version and database-creation authority, then verifies that the restricted role is not superuser and lacks `CREATEDB`/`CREATEROLE`. It never connects to the development database `postgres` and refuses known existing ports 5432/55459.
3. Uses the administrative role on `template1` only to create one unpredictable `medreach_restore_*` database owned by the restricted role.
4. Restores with `--no-owner --no-privileges --exit-on-error` as the restricted role.
5. Compares the restored ledger with the exact source prefix and records core aggregate counts. For a migration-24 archive it records the restored refund ledger count.
6. Clears inherited PostgreSQL target overrides, `NODE_OPTIONS`, `TEST_DATABASE_URL` and the inherited TLS CA. It injects only the generated loopback target for `node server/scripts/migrate.js production` and applies pending files. It requires all 24 names in repository order, unchanged core aggregates and the expected refund ledger count. The ledger starts empty for a 10→24 or 23→24 transition. A 24→24 rehearsal must preserve the restored ledger count.
7. Writes a sanitized private rehearsal report and drops only the exact generated disposable database from `template1` with `WITH (FORCE)`. A cleanup failure is reported as an owner action; never broaden the drop target.

The rehearsal temporarily holds the local password in process memory and a percent-encoded `DATABASE_URL` in that process environment because the application migration runner requires it. It does not load or overwrite `server/.env`, connect to Neon, or connect to/use the development database. Original Neon owners in the backup attestation are explicitly distinct from restored owners: `--no-owner` assigns restored application objects to `medreach_rehearsal_runner`; neither result is represented as the other. The archive contains production-like records and remains sensitive even though the report contains aggregates only.

## Windows PowerShell 5.1 synthetic verification

The repository harness is operator-development evidence only; it never contains real credentials and its fake executables cannot open a database connection. It was executed successfully under `powershell.exe` 5.1 on 30 November 2026:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\server\scripts\test-database-preparation-scripts.ps1
```

The current harness uses local fake executables to cover 10→24, 23→24 and 24→24. It checks checkpoint and TLS guards, archive metadata, ledger entries, ordered history, isolated environment injection and cleanup. Its results verify script orchestration only. Actual migration-24 restoration remains pending.

## Migration history comparison

The approved read-only recovery backup observed exactly ten migration names. They match the required repository prefix, in order:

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

## Review of migrations 11–24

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
| 24 | `1792700000000_harden-booking-payments` | Adds in-flight refund fields and a processed-refund ledger. Expires stale holds, includes uncertain holds in slot uniqueness, and flags legacy partial refunds for review. | Pause writes and run the [migration-24 preflight](DATABASE.md#migration-24-preflight). Existing paid/refunded amounts and appointment rows remain intact. Forward-only. |

The all-or-nothing runner reduces partial-version risk but holds all migration locks until commit. Rehearsal timing and archive size must be recorded before choosing a maintenance window. A failed batch rolls back database changes; it does not make an old application version automatically compatible with a newer successful schema.

## Exact Neon role separation

Do not use `neondb_owner` for Render, migrations after the controlled window, or synthetic provisioning. Three exact scripts now implement the reviewed split:

- `production-create-roles.psql` creates `medreach_migrator`, `medreach_app` and `medreach_provisioner` with hidden `psql` password prompts and `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`;
- `production-prepare-migration-roles.psql` verifies an empty source or the exact migration-10 or migration-23 history. It transfers the reviewed legacy objects only at migration 10, verifies existing migrator ownership at migration 23 and clears broad default grants before creating new tables.
- `production-finalize-database-roles.psql` verifies the exact migration-24 history and migrator ownership. The ledger grants the application `SELECT` and `INSERT`. PUBLIC and the provisioner receive no ledger privileges. Existing application-table and sequence allowlists remain explicit. Finalization disables migrator login and revokes temporary owner access.
- `production-lock-provisioner.psql` checks all 24 ordered names before disabling the provisioning login. Close provisioning sessions before invoking it.

The dated migration-23 rehearsal used a superuser local administrator. Rehearse the revised scripts with the production-shaped role creator before approval. PostgreSQL 17 may preserve an automatic `ADMIN TRUE, SET FALSE, INHERIT FALSE` grant to a non-superuser role creator. It gives administrative authority but no automatic use of the migrator's privileges. The temporary grant must lose both `SET` and inheritance after finalization. [PostgreSQL 17 role attributes](https://www.postgresql.org/docs/17/role-attributes.html)

### Post-finalization read-only checks

Run in the confirmed owner session after finalization. The first result must be true. The ledger ACL must show only its owner and the application grant. In the membership result, any automatic creator entry must have both `inherit_option` and `set_option` false. The provisioner should already be `NOLOGIN` for an upgrade without approved provisioning or after lockdown.

```psql
\i C:/dev/MedReach/server/scripts/production-migration-history.psql
BEGIN READ ONLY;
SELECT array_agg(name::text ORDER BY id) = string_to_array(:'release_migrations', ',')
  AS exact_release_history FROM public.pgmigrations;
\dp public.booking_processed_refunds
SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
  FROM pg_roles WHERE rolname IN ('medreach_migrator','medreach_app','medreach_provisioner')
  ORDER BY rolname;
SELECT m.admin_option, m.inherit_option, m.set_option
  FROM pg_auth_members m
  WHERE m.roleid = 'medreach_migrator'::regrole AND m.member = 'neondb_owner'::regrole;
SELECT count(*) AS provisioning_sessions FROM pg_stat_activity WHERE usename = 'medreach_provisioner';
ROLLBACK;
```

On a disposable rehearsal target, also verify effective access as the actual application/provisioning logins. The application must be able to read/insert the ledger with synthetic foreign keys, inside a rolled-back transaction. Its ledger update/delete/truncate and provisioning-role reads/inserts must be denied. Run the same checks after restoring an archive and reapplying the production grants, since the no-ACL archive does not recreate roles.

## Dependency advisories and remaining blockers

The server audit was rechecked against the npm registry on 30 November 2026 and remains three moderate findings, zero high/critical: `glob` cancellation traversal (`GHSA-3g3m-2fjr-6pw4`), `minimatch` globparts amplification (`GHSA-g3hv-75wg-m249`) and the direct `node-pg-migrate` dependency chain. npm still proposes `node-pg-migrate` 7.6.1 as a semver-major downgrade from installed 9.0.0; that is not an established safe fix. The client audit remains zero findings. Migration tooling is operator-only; the runner fixes the migrations directory and sets `useGlob:false`, which reduces exposed pattern input but does not remove the vulnerable packages. Do not force a downgrade, cross-major override, suppression or `npm audit fix --force`. Explicit owner risk acceptance remains required if deploying with these moderate advisories.

Current blockers before a migration can be approved:

- a new timestamped checkpoint branch must be created from the actual production branch immediately before production role/ownership changes;
- the exact three roles and ownership/grants are locally rehearsed but not yet created on Neon;
- the owner must explicitly accept the three moderate operator-tool advisories or defer deployment pending an upstream fix;
- the verified release commit must be made available to Render through an explicitly authorized push/branch choice;
- production branch remains explicitly out of scope and must never be used for this rehearsal;
- Render environment/origin, provider Test Mode configuration, privacy/retention notices, capacity and final deployed acceptance remain owner decisions; see [deployment readiness](deployment-readiness.md) and [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md).

After the private backup and local rehearsal succeed, report only archive path/checksum/size, migration-name comparison, aggregate preservation, elapsed migration time, cleanup result and sanitized catalog/role findings. Never report credentials, URLs, hostnames or sensitive rows.
