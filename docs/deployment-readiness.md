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

Resolve or explicitly accept the three moderate migration-tool advisories and initial-chunk warning. Review [feature status](FEATURE-STATUS.md), [security](SECURITY.md), [environment](ENVIRONMENT.md) and [integrations](INTEGRATIONS.md). Review real privacy/retention, consent, clinical/pharmacy/legal notices and public demonstration limitations. Never use real medical records for public evaluation.

The existing local medreach_dev role is privileged (superuser/create-database/create-role). Do not reproduce that configuration remotely. The protected provisioner refuses privileged roles; arrange a least-privilege role/ownership/recovery plan deliberately. Existing local credentials and role were preserved. Restricted local test provisioning is verified; remote provisioning is not.

## Exact shortest safe deployment sequence

The real local 10→23 restoration rehearsal passed in 2.238 seconds with unchanged aggregate counts and verified cleanup. Exact ownership/grant SQL was separately rehearsed on PostgreSQL 17.12; see [production database preparation](PRODUCTION-DATABASE-MIGRATION-PREPARATION.md). These results remove the need for more application development, but do not authorize production writes.

1. **Freeze the release inputs.** Confirm Render has no deploy in progress; wait for or cancel any older `release/medreach-demo` deployment before changing the database. Review the final clean checkpoint and accept or defer the three moderate migration-tool advisories. Publishing remains a separate owner decision. When explicitly approved, publish the verified branch with `git push origin integrate/medreach-final`; do not merge or push from an agent implicitly.

2. **Create the pre-migration recovery checkpoint in Neon.** In the Neon dashboard, create a child branch from the current `production` branch head, named with the current local timestamp:

   ```powershell
   $deploymentCheckpoint = 'backup-pre-deployment-' + (Get-Date -Format 'yyyyMMdd-HHmm')
   $deploymentCheckpoint
   ```

   Select that new branch's direct/non-pooler Connect dialog and run the existing private backup gate. It still requires exact endpoint-ID/hostname binding, `verify-full`, the pinned CA and `channel_binding=require`:

   ```powershell
   Set-Location C:\dev\MedReach
   & .\server\scripts\backup-neon-recovery.ps1 `
     -ApprovedRecoveryBranch $deploymentCheckpoint `
     -ExpectedMigrationCount 10 `
     -CaBundlePath 'C:\Users\pragu\medreach_backups\mozilla-cacert-427c064216761a1e.pem' `
     -ExecuteApprovedRecoveryBackup
   ```

   Stop unless its verification record reports the exact first ten migrations, a readable restore list, non-empty archive and SHA-256. Keep the child branch and independent archive until deployed acceptance is complete. Neon branches are copy-on-write checkpoints; consult Neon's [branching workflow](https://neon.com/branching) and current plan/retention limits.

3. **Create the three production roles through a private direct `psql` session as `neondb_owner`.** Do not place the host, URL or password in Git/history. In the connected session run:

   ```psql
   \i C:/dev/MedReach/server/scripts/production-create-roles.psql
   \set expected_database neondb
   \set expected_owner neondb_owner
   \set migration_role medreach_migrator
   \set application_role medreach_app
   \set provisioning_role medreach_provisioner
   \i C:/dev/MedReach/server/scripts/production-prepare-migration-roles.psql
   ```

   The first script prompts invisibly for three distinct generated passwords. Save them only in the owner secret store. The second script refuses anything except migration 10 and transfers only the 31 reviewed public tables/sequences; it does not use `REASSIGN OWNED`.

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
     Remove-Item Env:TEST_DATABASE_URL,Env:PGHOST,Env:PGDATABASE,Env:PGUSER,Env:PGPORT,Env:PGSERVICE,Env:PGSERVICEFILE,Env:PGOPTIONS -ErrorAction SilentlyContinue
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

   Verify 23 ordered migrations, all non-extension public relations/sequences owned by `medreach_migrator`, no `pg_auth_members` row granting the migrator to `neondb_owner`, migrator `NOLOGIN`, application/provisioner no schema `CREATE`, and application no `pgmigrations` privilege. Stop on any mismatch.

6. **Create a fresh post-migration/pre-provisioning checkpoint.** Create another child of the now-migrated production branch named `backup-pre-provisioning-YYYYMMDD-HHmm`, then repeat the backup command with that branch and `-ExpectedMigrationCount 23`. Use this second verification JSON/archive—not the pre-migration archive—in the provisioning manifest. The manifest stays outside Git and contains: version 1, mode `production-demo`, the exact production direct host/port/database, role `medreach_provisioner`, schema `public`, and `backup` fields copied from the fresh verification (`confirmedTarget`, `path`, `sha256`, `createdAt`, `restoreListVerified: true`). Never include a password or URL.

7. **Provision only the approved synthetic demo.** Privately inject the direct `medreach_provisioner` URL, `DATABASE_SSL=true`, `NODE_ENV=production` and `DEMO_PROVISION_MANIFEST`. Run dry-run, review its counts, then apply once:

   ```powershell
   npm --prefix server run provision:demo -- --authorize-demo-provisioning --dry-run
   npm --prefix server run provision:demo -- --authorize-demo-provisioning --apply
   .\server\scripts\provision-evaluation-accounts.ps1 -AuthorizeDemoProvisioning
   ```

   Passwords are entered only through the helper's hidden prompts. After success, return to the owner `psql` session and run `\i C:/dev/MedReach/server/scripts/production-lock-provisioner.psql`; verify `medreach_provisioner` is `NOLOGIN`.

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

10. **Perform bounded deployed acceptance.** Verify `/api/health`, 23 migrations and `medreach_app` identity/flags without printing its URL, secure session cookies behind the proxy, SPA deep links, 14 fictional Doctor portraits, 13 medicines, 10 articles/covers, dedicated account sign-in and document authorization/download headers. Provider acceptance (Google, email, JaaS, Razorpay Test Mode webhook/refund) requires separate explicit authorization; never use live money. Keep the two recovery branches/archives until acceptance is recorded, then apply the owner's retention policy rather than deleting them ad hoc.

## Recovery and rollback

Stop affected traffic/provider jobs if an identity, migration or data-integrity issue appears. Preserve logs without secrets/medical content, database state, failed migration information and backup fingerprints. Prefer an additive corrective migration after review. Previous application code may be incompatible with newer schema; assess compatibility before reverting a service image. Never run migration down/reset on production. A restore is a separately approved exact-target destructive recovery operation; test it in a separate disposable database first. Do not restore a backup over development to make a test pass. See MAINTENANCE.md.
