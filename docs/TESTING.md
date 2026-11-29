# Testing and verification

This guide describes available package scripts and test organization. **No tests were run while creating this document.** A command being available is not evidence that it passed or that production is ready.

## Commands

Run from the repository root:

| Purpose | Command | Package script source |
|---|---|---|
| All backend and frontend tests | `npm test` | Root `test` calls server tests, then client tests. |
| Backend tests only | `npm --prefix server test` | Server `test` runs `vitest run`. |
| Frontend tests only | `npm --prefix client test` | Client `test` runs `vitest run`. |
| Lint client and server | `npm run lint` | Root script runs client lint, then server lint. |
| Build frontend | `npm run build` | Root script runs the client production build. |

The package scripts do not define a combined build-and-test command. The frontend build does not build the backend.

## Test organization

- `server/test/` contains Vitest tests for API routes, services/repositories, validation/configuration, migration behavior, booking/availability, consultation behavior, and Admin doctor verification. API tests use Supertest. Files named `*.integration.test.js` and selected migration tests exercise PostgreSQL behavior.
- `client/src/` contains Vitest tests alongside pages, components, context, and API helpers. They cover rendering and client behavior in the configured test environment; they are not proof of browser/device/provider behavior in production.
- `server/migrations/` defines schema changes. Migration tests may generate SQL or use PostgreSQL; a unit test that inspects SQL is distinct from applying the migration to a real deployment database.

## PostgreSQL tests: safe setup

Some database-backed tests are skipped when `DATABASE_URL` is absent. When it is present, tests can create temporary schemas and later drop them. The doctor-verification integration test explicitly rejects non-loopback database URLs; that guard is not a substitute for a safe target across the entire suite.

Before running database-backed tests:

1. Use a disposable local PostgreSQL instance/database containing no production or personal data.
2. Set `DATABASE_URL` in the test process to that disposable database. Do not rely on `server/.env` being loaded by Vitest; the package test scripts invoke Vitest directly.
3. Check the tests being run for their setup and teardown behavior. Some create and drop schemas. Do not run tests against production, shared staging, or a database whose contents must be preserved.
4. Keep test connection details and passwords out of logs, command history, documentation, and commits.

No database-provisioning command is supplied here because the repository does not define one. Use an approved local development setup. Test database cleanup behavior is test-specific; inspect it before execution.

## M5.1 Patient marketplace browser acceptance

These manual checks are pending; no browser screenshots, real keyboard walkthrough or live deployment verification is implied by passing automated tests. Use only synthetic accounts and local disposable data.

- [ ] At mobile, tablet and desktop widths, verify navigation wraps without horizontal overflow and all controls have visible keyboard focus.
- [ ] Sign in as Patient, Doctor and Admin; verify only Patients can open `/cart`, `/checkout`, `/orders` and order details. Refresh each implemented route directly.
- [ ] In English and Hindi, check missing/inactive/out-of-stock/Rx-ineligible cart items, quantity correction, removal and clear confirmation.
- [ ] Tab through checkout and cancellation forms. Verify labels, error announcements, native confirmation dialogs, checkbox confirmation and pending/disabled states.
- [ ] Change the cart in another tab while preview loads; confirm the stale preview cannot submit. Verify another Patient account sees only its own cart and order data.
- [ ] Simulate a failed/uncertain order response with a local test fixture: retry must use the same key/payload. Reload must direct to history, not silently create another request. Do not simulate this against remote services.
- [ ] Check explicit price-change reconfirmation, successful cart subtraction with unrelated additions, historical prices, all order statuses and cancellation conflicts.
- [ ] Confirm medicine-order notifications open owned order details and appointment notification navigation still works.

The automated suites exercise these state transitions with synthetic API fixtures and production fallback tests. Actual assistive-technology, browser and PostgreSQL execution results must be reported separately.

## M5.2 prescription integration acceptance

Automated coverage is in `client/src/components/PrescriptionMarketplace.test.jsx`, `client/src/lib/prescription-cart.test.js`, the clinical workspace tests and API helper tests. It covers catalog search/pagination, stale responses, manual/catalog switching, linked draft hydration, explicit quantity boundaries, inactive links, mixed CSRF-protected save payloads, completed-record immutability, scoped/aggregate eligibility, expiration, duplicate references, OTC products, partial bulk additions, cart capacity, fresh cross-tab quantities, account isolation, API errors and English/Hindi controls. UI expiry tests pin their clock; pure entitlement tests receive an explicit clock.

- [ ] In a local synthetic Doctor consultation, verify keyboard search, product selection and manual switching at mobile/desktop widths. Confirm authorized quantity is a selling-unit count and dosage instructions survive mode changes.
- [ ] Verify inactive linked draft handling and that a completed consultation offers no editing controls.
- [ ] In a completed Patient record, check expiry and entitlement, individual/bulk additions, partial skip feedback, another tab's cart edits and account switching in English/Hindi.
- [ ] Check focus visibility, input labels and status/error announcements with keyboard and assistive technology. Automated DOM tests are not browser acceptance evidence.

## M6.1 Admin medicine inventory acceptance

Automated tests in `client/src/pages/AdminMedicinesPage.test.jsx`, `client/src/lib/admin-medicine.test.js` and `client/src/lib/admin-medicine-api.test.js` exercise the actual App route, role rejection, active/inactive catalog filtering, stale list responses, required fields and numeric boundaries, safe image paths, exact money/string IDs/microsecond tokens, CSRF requests, referenced identity restrictions, activation, duplicate submissions, conflict review, preservation of untouched stock, repeated concurrent conflicts, draft preservation, account switches and English/Hindi UI. Header tests verify role-specific inventory navigation and localization. Server frontend tests cover the exact SPA route and rejection of unfinished Admin routes.

- [ ] In a local synthetic Admin session, verify search/filter/pagination and inactive records at mobile and desktop widths. Confirm existing Doctor verification remains accessible and no Admin order-management link appears.
- [ ] Use keyboard only to create/edit a fictional medicine; check input labels, validation focus, focus visibility, status announcements, Hindi content and decimal/stock limits.
- [ ] Use two local Admin tabs (or synthetic test fixtures) to reproduce an inventory conflict. Verify no automatic retry, preserved draft, latest comparison, review checkbox and explicit retry. Confirm a price-only retry preserves newer checkout/cancellation stock.
- [ ] Verify newly referenced identity locks, explicit identity reconciliation, deactivation/reactivation conflicts, ambiguous-create catalog review and account-switch cleanup. Do not use real clinical data.
- [ ] Check layout and conflict-table scrolling, language switching, image fallback and direct refresh of `/admin/medicines`. No live-browser or assistive-technology acceptance is implied by Vitest.

## M7 final verification backlog

These existing fixture risks must be resolved before final project acceptance; they are not covered by the M5.1 exception-file correction:

- [ ] `server/test/recurring-availability-repository.integration.test.js`: “materializes through a future exception while the overlay remains authoritative” uses fixed 17 December 2026 slots in public discovery and booking. Its positive restoration assertion expires with PostgreSQL's real clock. Keep rolling-horizon, weekday, exception and injected-clock fixtures coherent when correcting it.
- [ ] The same file's “does not reveal stopped recurring availability when its exception is removed” uses 21 September 2026. Its empty public-slot assertion can pass because the slots are past. Require a genuinely future precondition while preserving the stopped-rule assertion.
- [ ] Complete the M5.1 browser/keyboard checklist above and the M5.2 checklist; no real-browser, deployment or assistive-technology acceptance is implied by Vitest.

## Manual browser and external-service checks

Vitest tests are not end-to-end browser tests. No Playwright, Cypress, or browser E2E script is defined in the package manifests. Manual checks should use a local or explicitly approved non-production environment and fictitious accounts/data. Depending on the change, check registration/login, role-protected pages, doctor verification, discovery and slots, booking lifecycle, availability, notifications, consultation records, and video with configured JaaS credentials.

Do not report a manual check as passed unless it was performed. Live Render/Neon deployment, production database state, and live JaaS calls remain unverified by this document. Historical doctor-verification validation notes are in [doctor-verification.md](doctor-verification.md); they are historical records, not results of this task.
