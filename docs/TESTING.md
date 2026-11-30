# Testing and verification

Canonical guide, 30 November 2026. Historical counts in earlier handoffs are dated evidence. [Final release readiness](FINAL-RELEASE-READINESS.md) records the final actual runs; availability of a command does not prove it passed.

## Mandatory database boundary

Use an explicit TEST_DATABASE_URL for a disposable loopback database named medreach_test (or guarded medreach_test_*), with restricted medreach_tester role. Never use DATABASE_URL, development postgres, production, Neon or a replacement development database as a fixture. Confirm actual current_database, current_user, server address/port and role flags before database-dependent tests. The test role must not be superuser, create databases or create roles. Keep credentials in a private environment/secret store, not shell history, source or output.

The established local target is 127.0.0.1:55459/medreach_test. Configure TEST_DATABASE_URL securely in a separate shell. Test setup does not load server/.env, strips real provider credentials, disables email/news and maps only explicit TEST_DATABASE_URL to its database connection. With no explicit test URL, database suites skip rather than fall back; a release regression must report and resolve those skips. Server workers are limited to one because several suites intentionally truncate the disposable test schema. Unique-schema migration/provisioning/browser tests clean up only their own test schema after identity checks.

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

migration-runner.integration.test.js applies all 23 migrations to a fresh unique schema, then tests an upgrade from 22 while checking previous rows and relationships. It also checks repeat migration application is empty. demo-provisioning.integration.test.js installs an isolated schema, runs read-only planning and repeated multi-module provisioning, verifies no fabricated payment rows and verifies three distinct private evaluation password hashes/idempotency. Synthetic PDFs are inert/valid; no malware or real medical documents are test fixtures.

Client Vitest uses jsdom, React act/createRoot and mocked API responses. It covers role routes, forms, cart and prescription synchronization, cross-tab identity handling, checkout recovery, moderation/editor workflows, localization and modal focus behavior. These tests do not prove real browser rendering, assistive-technology behavior or provider delivery.

## Browser acceptance

Build first. With explicit restricted TEST_DATABASE_URL, run `npm --prefix server run test:final:browser`. It binds 127.0.0.1:3002, creates a unique mr_provision_browser_* schema, installs migrations and uses synthetic coordinated data/dedicated evaluation accounts. It never loads normal .env. Node outbound fetch is blocked, JaaS/email/news are not enabled and the Razorpay SDK/provider are local fakes. The fixture-only /__acceptance role-entry form verifies application workflows without publishing passwords; it does not prove the password-login form. This helper is not mounted by normal server.js or included in production startup.

Record actual window.innerWidth, document clientWidth/scrollWidth, page/role and screenshots. Requested viewport dimensions are not proof that a resize took effect. A second browser tab can change which tab receives a browser-scoped override. Close secondary tabs before layout measurements; retain failed requests/retries in evidence. Screenshots may lag a resize, so distinguish settled visual inspection from DOM measurement. The initial rapid resize reported the preceding1280px width; a later separate settled retry measured actual 1440px across the recorded Patient/Doctor/Admin pages. Preserve cream/navy/teal and Patient navigation order.

Close the helper cleanly after acceptance; if Windows process termination prevents signal cleanup, verify the exact owned schema and restricted test identity before dropping only that schema. Never leave a fake provider server running as the normal local API. The normal API uses port 3000, required Test Mode policy and the unchanged existing credentials.

## Practical new regression

Follow existing tests rather than introducing a framework. For a validator change, add a focused case to server/test/document-validation.test.js using the existing inert fixture builder. For example, use a valid synthetic PDF whose declared content type is image/png and assert the real validator rejects it; never use a real Patient document. Run `npm --prefix server test -- test/document-validation.test.js` in the safe test environment, then the affected HTTP/ownership suite and appropriate broader regression. For a database rule, first assert connected test identity and use the project's transaction/fixture helpers.

For a UI change, add a case beside the component/page. Simulate the actual triggering interaction and assert the user-visible outcome (for example focus remains on the selected dialog action after a pending render), rather than testing a duplicated implementation formula.

## Preservation and evidence

Stop only the identified ordinary API when a stable development baseline is needed. Compare every public table's count and stable in-database row hash, including migration rows, before/after destructive tests; retrieve no medical blobs. Compare the actual .env hash without exposing values. Record intentional synthetic acceptance writes separately in the test schema. A hash comparison must use the same empty-table convention (SQL NULL for empty string_agg in this task). Restore ordinary startup only after preservation is verified. Keep raw test reports outside Git; commit only sanitized summaries/evidence.

The older test:marketplace:browser package entry now delegates to the same coordinated :3002 harness. Its former fixed test password is retired from current source; older local Git snapshots remain preserved as historical test-only fixtures. No normal application account uses that password.

The previous detailed dated acceptance log is preserved as [historical evidence](history/TESTING-BEFORE-FINAL-RELEASE.md); it is not an operator runbook.
