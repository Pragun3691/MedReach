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

## Exact manual sequence after owner approval

For the existing ten-migration Neon recovery branch, use the gated backup, restore rehearsal, pending-migration review and role-separation procedure in [PRODUCTION-DATABASE-MIGRATION-PREPARATION.md](PRODUCTION-DATABASE-MIGRATION-PREPARATION.md). That procedure does not authorize contact with the production branch.

1. Review the final local checkpoint, complete outstanding acceptance and inspect all outgoing commits/secrets. If the owner elects to publish this branch, the manual Git command is `git push origin integrate/medreach-final`. Never push backup branches; this command was not executed by the agent.
2. In the owner's chosen hosting accounts, create/review the web service and intended PostgreSQL database. Configure the build/start/health settings above and the exact HTTPS APP_BASE_URL. Inject secrets through the authorized platform store; never paste them into issue bodies or Git. Keep TEST_DATABASE_URL absent from normal application execution.
3. Set NODE_ENV=production, DATABASE_SSL=true, SESSION_SECRET, required Razorpay **Test Mode** policy and approved provider configuration. Remove database URL TLS/query overrides; retain certificate verification. Use ARTICLE_COVER_STORAGE_DRIVER=postgres. Leave DocSentry and live SMS disabled. Configure Google/Gmail/JaaS/webhook requirements from INTEGRATIONS.md.
4. Before each pending migration, inspect SQL/effects, ordering/dependencies, data impact, reversibility and lock/resource needs. Confirm exact target identity, backup/recovery and owner approval for that specific operation. Take a private verified backup and perform a separate disposable restoration drill. Then run `npm run migrate:production` once as an authorized one-off task. Existing database version decides pending work; do not replay migrations manually.
5. For an explicitly populated demonstration, prepare the private production-demo target/backup manifest. After exact owner authorization run `npm --prefix server run provision:demo -- --authorize-demo-provisioning --dry-run`, review, then the same command with --apply. These are separate from local-only seeds and startup. Review any partial module failure and repeat idempotently; never reset. See SYNTHETIC-DATA.md.
6. Provision only the three dedicated evaluation accounts with the secure stdin helper and -AuthorizeDemoProvisioning. Distribute Admin access privately. Do not publish passwords or activate every non-login seed identity.
7. Start the service. Verify health, actual DB identity/migrations, secure cookies behind the exact proxy, deep-link SPA fallback, static photos, document ownership/sharing/download headers and public article covers. Separately authorize provider Test Mode/email/video acceptance. Do not infer a live payment result from a browser callback or use real money.
8. Decide scheduler ownership and verify best-effort refresh after cold start. Capture actual acceptance/results and deployment URL only when observed. Monitor errors, quotas, pending reconciliation/refunds and database capacity.

## Recovery and rollback

Stop affected traffic/provider jobs if an identity, migration or data-integrity issue appears. Preserve logs without secrets/medical content, database state, failed migration information and backup fingerprints. Prefer an additive corrective migration after review. Previous application code may be incompatible with newer schema; assess compatibility before reverting a service image. Never run migration down/reset on production. A restore is a separately approved exact-target destructive recovery operation; test it in a separate disposable database first. Do not restore a backup over development to make a test pass. See MAINTENANCE.md.
