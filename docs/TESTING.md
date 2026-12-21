# Testing and verification

Historical counts in earlier handoffs are dated evidence. [Final release readiness](FINAL-RELEASE-READINESS.md) records the November 2026 runs. These results predate the stricter test isolation checks.

## Mandatory database boundary

Only the disposable database `medreach_test` on `127.0.0.1:55459` is approved. Both the login and effective role must be `medreach_tester`. The guard rejects alternate ports, names (including suffixes), host aliases, URL options, fragments and inherited PostgreSQL connection overrides. Never use development `postgres`, a replacement development cluster, production or Neon. Keep credentials out of commands, history, files and output.

The [shared guard](../server/src/config/test-database.js) requires one complete server identity row. SUPERUSER, CREATEDB, CREATEROLE, REPLICATION and BYPASSRLS must all be false. No explicit role grant is approved. Rejecting every direct membership also blocks paths to inherited or assumable roles through intermediate groups. Missing metadata, a null server address, ambiguous results and lookup errors stop execution. Do not grant privileges to get past a refusal.

Vitest disables env-file loading, strips real provider credentials, disables email/news and maps only an explicit `TEST_DATABASE_URL` to the application connection. Without it the setup removes inherited `DATABASE_URL` and database suites skip. Report any skips. The test-only pool wrapper verifies the exact client on each checkout, including secondary pools, transaction clients and teardown queries. Direct migration clients must pass the same guard before use and again before cleanup. Always pass a verified client to the migration runner. Do not introduce an independent connection via a runner URL.

For mocked safety coverage only, use a clean shell without database URLs, PostgreSQL overrides or provider credentials and run `npm --prefix server test -- test/test-database-safety.test.js`.

If the existing disposable credentials are unavailable, use the [PostgreSQL 17 Docker lab](POSTGRES-17-DOCKER-TEST.md) after approval. It provides the same connected loopback address and port inside an isolated network namespace.

## Read-only preflight

1. Obtain approval to inspect the existing disposable local instance. Confirm the endpoint and that its contents are disposable with the owner. In a separate clean process supply only `TEST_DATABASE_URL` from private storage and set `NODE_ENV` to `test`. Leave normal database settings, PostgreSQL overrides, provider credentials and env files out of the process.
2. From the repository root use the following PowerShell check. It opens one client, checks identity and compares the ordered public migration ledger with the repository. It prints no connection details. It performs no migration, seed, cleanup or application startup.

```powershell
Push-Location server
try {
  @'
import pg from 'pg'
import { readdir } from 'node:fs/promises'
import { assertSafeTestDatabaseUrl, assertConnectedTestDatabase } from './src/config/test-database.js'
let client
try {
  if (process.env.NODE_ENV !== 'test') throw new Error()
  const { connectionString } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL)
  client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 5000 })
  await client.connect()
  await client.query('BEGIN READ ONLY')
  await assertConnectedTestDatabase(client)
  console.log('Approved test identity and privileges verified')
  const files = (await readdir('migrations')).filter(f => /^\d+_.+\.js$/.test(f)).sort()
  const { rows } = await client.query('SELECT name FROM public.pgmigrations ORDER BY id')
  if (files.length !== 24 || rows.length !== files.length ||
      rows.some((row, i) => row.name !== files[i].slice(0, -3))) throw new Error()
  await client.query('ROLLBACK')
  console.log('All 24 public migration names match in order')
} catch {
  console.error('Preflight failed. Stop before running database tests.')
  process.exitCode = 1
} finally {
  if (client) await client.end().catch(() => { process.exitCode = 1 })
}
'@ | node --input-type=module
  if ($LASTEXITCODE -ne 0) { throw 'Disposable database preflight failed' }
} finally { Pop-Location }
```

3. Stop on a mismatch, missing credentials, inaccessible catalog or missing schema. Confirm the existing restricted account and disposable schema with the owner. Any repair or migration requires a separate review and approval. A matching ledger does not establish the contents are disposable.

## Authorized regression

Only proceed after approval for destructive tests. Several suites truncate public test tables with cascading deletes. Server workers are limited to one. Migration, provisioning and browser tests create and clean up dedicated schemas. A failed identity check may intentionally leave a schema behind. Reverify the target and exact owned schema before any separately approved cleanup.

```powershell
npm --prefix server test -- --testTimeout=15000
npm --prefix client test -- --testTimeout=15000 --maxWorkers=2
npm run lint
npm run build
git diff --check
```

The root npm test runs both suites but still requires the explicit safe test environment. Never add --env-file=.env to tests. Do not change tests to hide failures or weaken identity/authorization checks.

## Coverage organization

Server Vitest tests under server/test use unit stubs, Supertest HTTP contracts and actual local PostgreSQL transactions/constraints. Focused areas include auth/roles/CSRF/ownership, Google nonce replay, verification/recovery, booking/payment capture/refunds/idempotency, clinical/document sharing, upload validation/resources/quotas/headers, catalog money/stock/Rx concurrency, Health Hub moderation/revisions/covers, RSS security and provisioning guards.

migration-runner.integration.test.js applies all 24 migrations to a fresh unique schema and tests an upgrade from 23 while checking prior rows and relationships. It also checks repeat migration application is empty. demo-provisioning.integration.test.js installs an isolated schema, runs read-only planning and repeated multi-module provisioning, verifies no fabricated payment rows and verifies three distinct private evaluation password hashes/idempotency. Synthetic PDFs are inert/valid; no malware or real medical documents are test fixtures.

Client Vitest uses jsdom, React act/createRoot and mocked API responses. It covers role routes, forms, cart and prescription synchronization, cross-tab identity handling, checkout recovery, moderation/editor workflows, localization and modal focus behavior. These tests do not prove real browser rendering, assistive-technology behavior or provider delivery.

## Browser acceptance

Build first. With explicit restricted TEST_DATABASE_URL, run `npm --prefix server run test:final:browser`. It binds 127.0.0.1:3002, creates a unique mr_provision_browser_* schema, installs migrations and uses synthetic coordinated data/dedicated evaluation accounts. It never loads normal .env. Node outbound fetch is blocked, JaaS/email/news are not enabled and the Razorpay SDK/provider are local fakes. The fixture-only /__acceptance role-entry form verifies application workflows without publishing passwords; it does not prove the password-login form. This helper is not mounted by normal server.js or included in production startup.

Record actual window.innerWidth, document clientWidth/scrollWidth, page/role and screenshots. Requested viewport dimensions are not proof that a resize took effect. A second browser tab can change which tab receives a browser-scoped override. Close secondary tabs before layout measurements; retain failed requests/retries in evidence. Screenshots may lag a resize, so distinguish settled visual inspection from DOM measurement. The initial rapid resize reported the preceding1280px width; a later separate settled retry measured actual 1440px across the recorded Patient/Doctor/Admin pages. Preserve cream/navy/teal and Patient navigation order.

Close the helper cleanly after acceptance. Cleanup verifies the connection before dropping the browser schema and attempts to close the pool even if verification or deletion fails. If cleanup fails or Windows terminates the process before signal handling, verify the exact owned schema and restricted test identity before dropping only that schema. Keep the fake provider server separate from the normal local API on port 3000.

## Practical new regression

Follow existing tests rather than introducing a framework. For a validator change, add a focused case to server/test/document-validation.test.js using the existing inert fixture builder. For example, use a valid synthetic PDF whose declared content type is image/png and assert the real validator rejects it; never use a real Patient document. Run `npm --prefix server test -- test/document-validation.test.js` in the safe test environment, then the affected HTTP/ownership suite and appropriate broader regression. For a database rule, first assert connected test identity and use the project's transaction/fixture helpers.

For a UI change, add a case beside the component/page. Simulate the actual triggering interaction and assert the user-visible outcome (for example focus remains on the selected dialog action after a pending render), rather than testing a duplicated implementation formula.

## Preservation and evidence

Stop only the identified ordinary API when a stable development baseline is needed. Compare every public table's count and stable in-database row hash, including migration rows, before/after destructive tests; retrieve no medical blobs. Compare the actual .env hash without exposing values. Record intentional synthetic acceptance writes separately in the test schema. A hash comparison must use the same empty-table convention (SQL NULL for empty string_agg in this task). Restore ordinary startup only after preservation is verified. Keep raw test reports outside Git; commit only sanitized summaries/evidence.

The older test:marketplace:browser package entry now delegates to the same coordinated :3002 harness. Its former fixed test password is retired from current source; older local Git snapshots remain preserved as historical test-only fixtures. No normal application account uses that password.

The previous detailed dated acceptance log is preserved as [historical evidence](history/TESTING-BEFORE-FINAL-RELEASE.md); it is not an operator runbook.
