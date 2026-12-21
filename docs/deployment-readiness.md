# Offline deployment readiness and owner runbook

**Render + Neon deployment is planned, not verified live.** No account, host, database or deployment service was contacted for this preparation. No actual hostname is asserted. The owner must review current platform plans, Node support, resource limits, service sleep behavior and migration-command availability before deployment; this document is not a claim about a purchased plan.

## Proposed service settings

| Setting | Repository-supported value / condition |
| --- | --- |
| Runtime | Node 24.20.0 locally verified; .node-version pins it. Confirm selected platform supports it |
| Repository root | Root containing client/ and server/ |
| Install/build | npm run install:deps && npm run build |
| Start | npm start; Express serves API plus client/dist when NODE_ENV=production |
| Health check | /api/health, liveness only; independently verify database/migration/provider readiness |
| Migration | Owner-approved one-off npm run migrate:production before traffic, never a startup reset/seed |
| Database | Chosen restricted PostgreSQL application role, verified external TLS, bounded pool and plan capacity |
| Sessions | PostgreSQL user_sessions; HttpOnly/Secure/SameSite=Lax production cookie, trust proxy 1 |
| Persistent binary data | PostgreSQL private documents/credentials and bounded article_cover_objects; no reliance on ephemeral local disk |
| Public assets | Built static medicine and fictional Doctor WebP files |
| Scheduler | Enable CDC refresh only on designated instance; recurring availability extender also runs while process is awake |

Sleeping free web instances cause cold starts and missed interval opportunities; a 30-minute in-process timer is not a reliable scheduled worker. Do not purchase hosting or silently add a separate service. Decide explicitly whether best-effort cached news is sufficient for the college demo. Budget application/decoder memory, PostgreSQL blob quotas and backup size; DocSentry's measured 200–283 MiB pipeline must not be silently co-located.

## Preconditions

Resolve or explicitly accept the remaining two moderate migration-tool advisories (`glob` / `minimatch` via `node-pg-migrate@9.0.0`, invoked with `useGlob: false`) and the Vite initial-chunk warning. Review [feature status](FEATURE-STATUS.md), [security](SECURITY.md), [environment](ENVIRONMENT.md) and [integrations](INTEGRATIONS.md). Review real privacy/retention, consent, clinical/pharmacy/legal notices and public demonstration limitations. Never use real medical records for public evaluation.

The existing local medreach_dev role is privileged (superuser/create-database/create-role). Do not reproduce that configuration remotely. The protected provisioner refuses privileged roles; arrange a least-privilege role/ownership/recovery plan deliberately. Existing local credentials and role were preserved. Restricted local test provisioning is verified; remote provisioning is not.

## Exact shortest safe deployment sequence

The recorded PostgreSQL 17.12 rehearsal covered the earlier 10→23 release. Before approving migration 24, run the [isolated fresh and upgrade tests](POSTGRES-17-DOCKER-TEST.md), restore the chosen checkpoint on a disposable target and rehearse the revised grants. [Production database preparation](PRODUCTION-DATABASE-MIGRATION-PREPARATION.md)

1. **Freeze the release inputs.** Confirm Render has no deploy in progress; wait for or cancel any older `release/medreach-demo` deployment before changing the database. Review the final clean checkpoint and accept or defer the three moderate migration-tool advisories. Publishing remains a separate owner decision. When explicitly approved, publish the verified branch with `git push origin integrate/medreach-final`; do not merge or push from an agent implicitly.

2. **Pause application writes and verify the source.** For a database at migration 23, review the [read-only preflight](DATABASE.md#migration-24-preflight). For an existing source at migration 10 or 23, create a child branch from the paused production head, named with the current local timestamp. For a genuinely empty fresh database, record verified emptiness and the initial recovery checkpoint before creating roles.

   ```powershell
   $deploymentCheckpoint = 'backup-pre-deployment-' + (Get-Date -Format 'yyyyMMdd-HHmm')
   $deploymentCheckpoint
   ```

   Select that new branch's direct/non-pooler Connect dialog and run the existing private backup gate. It still requires exact endpoint-ID/hostname binding, `verify-full`, the pinned CA and `channel_binding=require`:

   ```powershell
   Set-Location C:\dev\MedReach
   $sourceMigrationCount = 23 # Set to 10 only if that is the verified source.
   & .\server\scripts\backup-neon-recovery.ps1 `
     -ApprovedRecoveryBranch $deploymentCheckpoint `
     -ExpectedMigrationCount $sourceMigrationCount `
     -CaBundlePath 'C:\Users\pragu\medreach_backups\mozilla-cacert-427c064216761a1e.pem' `
     -ExecuteApprovedRecoveryBackup
   ```

   Set `$sourceMigrationCount` to the verified source count, 10 or 23. Require the exact ordered prefix, verified restore list, archive and SHA-256. Rehearse restoration with `-ExpectedSourceMigrationCount` set to the same value. Keep the checkpoint and independent archive through acceptance. [Neon branching workflow](https://neon.com/branching)

3. **Prepare the restricted roles through a private direct `psql` owner session.** Use the verified source count in the first line below. Run role creation only on the approved empty or migration-10 source when the three roles are absent. For migration 23, reuse those roles and confirm that the existing migrator already owns the application relations.

   ```psql
   \set expected_source_migration_count 23
   \set expected_database neondb
   \set expected_owner neondb_owner
   \set migration_role medreach_migrator
   \set application_role medreach_app
   \set provisioning_role medreach_provisioner
   \i C:/dev/MedReach/server/scripts/production-prepare-migration-roles.psql
   ```

   For the role-creation path, set the actual value to `0` or `10`, then run `\i C:/dev/MedReach/server/scripts/production-create-roles.psql` before preparation. Save its three distinct passwords only in the owner secret store. Preparation transfers legacy objects at migration 10, or enables the existing migrator at migration 23. It removes broad default grants before the ledger can be created.

4. **Run the one-off production migration with the direct migrator URL.** Use a private PowerShell window with transcription disabled. Enter the complete URL only at the hidden prompt; it must contain no query string:

   ```powershell
   Set-Location C:\dev\MedReach
   $secureUrl = Read-Host 'Direct medreach_migrator DATABASE_URL (hidden; no query string)' -AsSecureString
   $pointer = [IntPtr]::Zero
   try {
     $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
     $env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
     $env:DATABASE_SSL = 'true'
     $env:NODE_ENV = 'production'
     Remove-Item Env:TEST_DATABASE_URL,Env:PGHOST,Env:PGHOSTADDR,Env:PGDATABASE,Env:PGUSER,Env:PGPORT,Env:PGSERVICE,Env:PGSERVICEFILE,Env:PGOPTIONS,Env:NODE_OPTIONS,Env:NODE_PG_FORCE_NATIVE -ErrorAction SilentlyContinue
     npm run migrate:production
     if ($LASTEXITCODE -ne 0) { throw 'Production migration failed; stop before deployment or provisioning.' }
   } finally {
     Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
     if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
     $secureUrl = $null
   }
   ```

5. **Finalize least privilege.** In the still-private `neondb_owner` `psql` session, retain the variables from step 3 and run:

   ```psql
   \i C:/dev/MedReach/server/scripts/production-finalize-database-roles.psql
   ```

   Verify 24 ordered migrations, migrator ownership of non-extension public relations and sequences, migrator `NOLOGIN`, and removal of the owner's temporary `SET`/inherit membership. Verify application/provisioner have no schema `CREATE`, the application cannot read `pgmigrations`, and refund-ledger access matches the [role checks](PRODUCTION-DATABASE-MIGRATION-PREPARATION.md#post-finalization-read-only-checks). Stop on any mismatch.

6. **Create a migration-24 recovery checkpoint.** Create a child of the migrated production branch named `backup-pre-provisioning-YYYYMMDD-HHmm` if provisioning is approved, then repeat the backup with `-ExpectedMigrationCount 24`. For the private provisioning manifest, copy `path`, `sha256`, `createdAt`, `restoreListVerified` and `migrationNames` from the verified archive record. After independently verifying the child's production provenance, set `backup.confirmedTarget` to the exact production `host:port/database` named in the manifest. This field is the owner's target attestation. Keep passwords and URLs out of the manifest.

7. **Provision only if separately approved.** An upgrade can leave the provisioner locked and skip this step. Privately inject the direct `medreach_provisioner` URL, `DATABASE_SSL=true`, `NODE_ENV=production` and `DEMO_PROVISION_MANIFEST`. Run dry-run, review its counts, then apply once:

   ```powershell
   npm --prefix server run provision:demo -- --authorize-demo-provisioning --dry-run
   npm --prefix server run provision:demo -- --authorize-demo-provisioning --apply
   .\server\scripts\provision-evaluation-accounts.ps1 -AuthorizeDemoProvisioning
   ```

   After success, close provisioning processes and connections. Run `\i C:/dev/MedReach/server/scripts/production-lock-provisioner.psql` as owner and verify `medreach_provisioner` is `NOLOGIN` with no sessions.
   If a separately approved provisioning window starts with that role locked, the owner must explicitly enable its existing login after verifying the migration-24 checkpoint and role. Use `ALTER ROLE medreach_provisioner LOGIN;` in the verified owner session, then close and lock it immediately after the approved work.

8. **Configure Render, but save without deploying until all database steps pass.** Use Render's secret environment editor and choose **Save only**. Render documents that environment changes do not reach the service until a deploy; a manual specific-commit deploy is then explicit ([environment variables](https://render.com/docs/configure-environment-variables), [manual deploys](https://render.com/docs/deploys)). Use:

   - build: `npm run install:deps && npm run build`; start: `npm start`; health: `/api/health`; no recurring pre-deploy migration command;
   - `NODE_VERSION=24.20.0`, `NODE_ENV=production` and the platform-provided `PORT`;
   - `DATABASE_URL`: direct `medreach_app` URL without TLS/query overrides; `DATABASE_SSL=true`; optional reviewed `DATABASE_SSL_CA` only when supplying a full PEM;
   - a generated `SESSION_SECRET` of at least 32 characters and exact HTTPS `APP_BASE_URL`;
   - `ARTICLE_COVER_STORAGE_DRIVER=postgres`, `ARTICLE_COVER_MAX_STORAGE_BYTES=67108864`;
   - `PAYMENT_PROVIDER=razorpay`, `PAYMENT_ENFORCEMENT=required`; supply only Razorpay **Test Mode** key/secret/webhook secret when the owner is ready for paid-flow acceptance. Missing/unavailable provider must leave paid bookings fail-closed;
   - initially `EMAIL_PROVIDER=disabled`, `REQUIRE_VERIFIED_EMAIL=false`, `REQUIRE_VERIFIED_MOBILE=false`, `MEDICAL_NEWS_SYNC_ENABLED=false` unless each corresponding integration/awake scheduler has been separately accepted;
   - keep `TEST_DATABASE_URL`, `DEMO_PROVISION_MANIFEST`, `DOCSENTRY_URL`, `DOCSENTRY_AUTH_TOKEN` and `ARTICLE_COVER_LOCAL_DIR` absent;
   - add Google, Gmail/Brevo, JaaS and `OTP_HMAC_SECRET` only for integrations deliberately configured and accepted per [integrations](INTEGRATIONS.md). Never expose server secrets as Vite/client variables.

9. **Deploy one verified commit manually.** In Render choose **Manual Deploy → Deploy a specific commit** and select the published final checkpoint. Keep auto-deploy disabled. If build/start/health fails, Render retains the previous successful deployment; do not rerun migrations or reset data merely to make a deploy green.

10. **Perform bounded deployed acceptance.** Verify `/api/health`, the 24-migration schema, `medreach_app` identity and ledger privileges, secure session cookies, SPA deep links, retained demo assets and document authorization. Provider acceptance requires separate approval. Keep the verified recovery checkpoints through acceptance.

## Recovery and rollback

Stop affected traffic/provider jobs if an identity, migration or data-integrity issue appears. Preserve logs without secrets/medical content, database state, failed migration information and backup fingerprints. Prefer an additive corrective migration after review. Previous application code may be incompatible with newer schema; assess compatibility before reverting a service image. Never run migration down/reset on production. A restore is a separately approved exact-target destructive recovery operation; test it in a separate disposable database first. Do not restore a backup over development to make a test pass. See MAINTENANCE.md.
