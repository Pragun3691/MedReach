# Automatic prescription-to-cart synchronization

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

## M7.3A corrections — current behavior

Current coordination, file classification and preservation-oriented verification are in [MARKETPLACE-INTEGRATION-HANDOVER.md](MARKETPLACE-INTEGRATION-HANDOVER.md). Use its two-pass commands instead of the older configured full-server command below: default HTTP session stores can write/prune public demonstration sessions. The original table/commands below remain historical evidence/instructions, not newly executed verification.

See [M7.3A-DEFECT-REMEDIATION.md](M7.3A-DEFECT-REMEDIATION.md) for reproductions, complete correction file list and latest results: server 722 passed / 253 skipped / 975 total, client 612 passed. The original verification table below is historical.

Every response page now includes canonical `patientId` alongside `evaluatedAt`. Both must validate and belong to the current cart owner; identity is checked again inside the protected provider operation. Current synchronization and checkout requests also carry `X-Marketplace-Patient` as a server-checked identity fence. This does not repair shared authentication or older clients.

Automatic and manual prescription shopping use validated server evaluation instants advanced by monotonic elapsed time. Missing/malformed evaluations write no automatic markers; future-looking candidates are deferred without marking. Browser wall-clock disagreement alone cannot permanently process a candidate. Checkout remains authoritative. After uncertain submission, later 401/403/CSRF errors retain the frozen request/key. History acknowledgment no longer unlocks a lost-payload attempt; reload/navigation recovery fails closed pending operator reconciliation. No reconciliation endpoint was added.

## Implementation and contract

This optional simulated marketplace feature adds eligible catalog-linked medicines to the signed-in Patient's browser cart. It never purchases, reserves stock, consumes authorization or changes a consultation. Existing manual prescription shopping controls remain available.

`GET /api/marketplace/prescription-sync?limit=50&after=<prescriptionItemId>` is authenticated, Patient-only, strictly validated, parameterized, bounded and `Cache-Control: no-store`. The cursor is an exact decimal bigint string; limit is 1–50. The response contains `patientId`, `evaluatedAt`, `advisory`, `items`, `hasMore`, and `nextAfter`. Each item contains only consultation/appointment/prescription/medicine IDs, authorized quantity, completion/expiry timestamps, availability, stock, classification and remaining item/aggregate quantities. No clinical notes, diagnosis, dosage, credentials or prices are returned. See [API.md](API.md).

Candidates belong to completed consultations owned by the authenticated Patient and fall inside the existing 720-hour demonstration window. Manual prescription entries are excluded. Existing eligibility calculations supply exact prescription-item remainder and aggregate medicine entitlement. These ceilings are not added together. Inactive, unavailable and exhausted items can be returned with zero allowance so the browser can give once-only skipped feedback. Checkout remains authoritative if availability changes after the advisory read.

Requests run on Patient login/mount, navigation, returning focus/visibility/pageshow, reconnection and existing notification-change events. Requests are coalesced, never interval-polled, and at most 100 pages are collected before a single merge. Failed or malformed pagination commits nothing. Doctor/Admin sessions never request synchronization. Account changes abort/discard stale responses. Strict Mode cleanup allows a replacement request while preventing the aborted request from committing or clearing its replacement's state.

## Cart storage, concurrency and opt-out

The existing account-specific cart key is retained. Legacy arrays are read without losing their contents and upgraded when synchronization first writes. A synthetic version-2 example is:

```json
{"version":2,"items":[{"medicineId":"101","quantity":4}],"processed":["201:301"],"automatic":{"101":3},"autoBlocked":false}
```

The processed key is `consultationId:prescriptionItemId`. Automatic source quantities are separate from the one logical cart quantity; the example has three automatic units and one manual unit. Metadata contains identifiers/counts only. Items and processed markers are written together with one localStorage `setItem`, so a failed write publishes neither an automatic addition nor its marker.

All supported cart writers use the same account-scoped native Web Lock. Automatic synchronization acquires the existing checkout lock first, then the cart lock, and rereads storage before committing. It rechecks account, visibility/editing state and pending checkout markers under the lock. Checkout waits for queued cart edits before freezing its existing payload, then retains its established idempotency and ambiguous-retry protections. Background additions defer on the checkout page or while a pending attempt exists. No order API is invoked by synchronization.

Automatic additions account for existing manual quantities and automatic source quantities, stock, prescription-item and aggregate entitlement, 50 unique products and 1,000 selling units per product. Duplicate prescription references are counted once. A mixed medicine appears once, in the prescription section, with both source quantities shown; checkout still receives one line. Source badges are descriptive and do not prove current eligibility.

Every newly considered eligible-window prescription item is recorded as processed, including unavailable, exhausted, capacity-limited and partially added items. Removing, clearing or buying medicines preserves processed markers. Increasing quantities is manual; decreases remove manual units first, while confirmed purchase consumption removes automatic units first. Existing manual prescription controls can intentionally add eligible items again.

Corrupt synchronization metadata preserves valid cart items but blocks new automatic additions instead of discarding duplicate-prevention history. Storage failures leave automatic additions unapplied. Native Web Locks are required for automatic writes; unsupported browsers keep manual shopping and show a localized notice. The metadata ceiling is 5,000 processed items; reaching it stops automation without pruning history. These conservative limits can require manual shopping.

Markers are browser/profile/origin-specific. Clearing storage or switching devices can suggest the same prescription again; cross-device exactly-once behavior is not provided. Reload older open application bundles before using the versioned storage format; mixed-version writers cannot be guaranteed safe. Native Web Locks coordinate cooperating current application tabs, not arbitrary scripts or old bundles.

## Feedback and accessibility

English/Hindi status banners show the count of added products, partial/unavailable feedback, View Cart, dismissal and safe retry where appropriate. Already processed items generate no repeated success notification. Cart sections distinguish “From your prescription” and “Added by you,” preserve stable keyed quantity inputs and explain voluntary purchasing. Synchronization pauses during active field editing. Persistent clinical completion notifications were not changed.

## Verification record

Executed during this change:

| Check | Actual result |
| --- | --- |
| Full server suite | 713 passed, 253 skipped, 0 failed; 966 total, 47 files |
| Full client suite | 553 passed, 0 failed, 0 skipped; 31 files |
| New API unit/HTTP suite | 17 passed |
| New merge/storage unit suite | 25 passed |
| New automatic synchronization component suite | 21 passed |
| PostgreSQL checkout integration suite | 13 skipped, including 5 new synchronization tests |
| Server and client lint | Passed |
| Production build | Passed; 638.63 kB JavaScript chunk, existing 500 kB size warning |
| Working-tree and staged diff whitespace checks | Passed; Git emitted LF/CRLF normalization notices |

Commands executed were the declared `npm.cmd --prefix server run test`, `npm.cmd --prefix client run test`, both packages' `run lint`, client `run build`, focused Vitest file/test-name runs through the corresponding `run test -- ...` script, and `git diff --check` / `git diff --cached --check`. No database-capable test was executed with a configured database URL. HEAD remains `d1083dc981da6e81f81a80a99699f4dfb4faab9a` on `feat/medicine-marketplace`; all work remains unstaged.

The agent terminal has no DATABASE_URL. No database was connected to during these checks. The five added PostgreSQL tests assert persisted state and cover owned completed/catalog-only candidates, foreign Patient isolation, exact expiry, bigint cursor pagination, inactive/out-of-stock/exhausted products, OTC quantities and absence of mutation. Their source loads successfully, but their database assertions are **not verified** until the guarded run below succeeds. Other skipped tests are existing database-backed suites.

Client component tests exercise Strict Mode, login/completion-return triggers, English/Hindi, account switches, refresh/logout, two cooperating tabs, manual quantities, opt-out after remove/clear/consume, storage failure/corruption, retry, pagination and checkout deferral. DOM/lock mocks are not actual browser acceptance.

The nine requested Doctor-completion → Patient-auto-cart → voluntary-purchase browser steps are **NOT TESTED** for this change. The earlier Computer Use attempt was blocked by a browser safety restriction; no bypass, screenshots or fabricated observations are provided. Current post-change browser console, network, responsive layout and real keyboard behavior remain unverified. SEC-01–SEC-05 remain OPEN centrally managed release blockers; this feature does not remediate shared authentication bigint precision, dependencies or legacy CSRF exposure.

## Safe developer verification

Use the existing configured PowerShell session; never paste credentials into chat or commands. The following checks only the configuration shape and prints no secret. Tests create/drop their own isolated schemas inside the approved disposable database. They do not reset demonstration data or rerun application seeds. Existing test schema setup executes the unchanged migrations within those schemas; migration sources and the public baseline are not modified.

```powershell
Set-Location -LiteralPath 'E:\MedReach'
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Use your already-configured local PowerShell session.' }
try { $syncDbTarget = [uri]$env:DATABASE_URL } catch { throw 'Invalid database configuration; details withheld.' }
if ($syncDbTarget.Scheme -notin @('postgres','postgresql') -or
    $syncDbTarget.Host -ne '127.0.0.1' -or $syncDbTarget.Port -ne 5432 -or
    $syncDbTarget.AbsolutePath -ne '/medreach_test' -or $syncDbTarget.Query -or $syncDbTarget.Fragment -or
    $env:PGOPTIONS -or $env:PGSERVICE -or $env:PGSERVICEFILE -or
    ($env:DATABASE_SSL -and $env:DATABASE_SSL -ne 'false') -or $env:DATABASE_SSL_CA) {
    throw 'Refusing anything except the approved local disposable database without overrides.'
}
Remove-Variable syncDbTarget
& 'C:\Program Files\nodejs\npm.cmd' --prefix server run test -- test/prescription-sync-api.test.js test/checkout.integration.test.js
if ($LASTEXITCODE -ne 0) { throw 'Focused server verification failed; stop and inspect.' }
& 'C:\Program Files\nodejs\npm.cmd' --prefix server run test
if ($LASTEXITCODE -ne 0) { throw 'Full server verification failed; stop and inspect.' }
& 'C:\Program Files\nodejs\npm.cmd' --prefix client run test
if ($LASTEXITCODE -ne 0) { throw 'Client verification failed.' }
& 'C:\Program Files\nodejs\npm.cmd' --prefix server run lint
if ($LASTEXITCODE -ne 0) { throw 'Server lint failed.' }
& 'C:\Program Files\nodejs\npm.cmd' --prefix client run lint
if ($LASTEXITCODE -ne 0) { throw 'Client lint failed.' }
& 'C:\Program Files\nodejs\npm.cmd' --prefix client run build
if ($LASTEXITCODE -ne 0) { throw 'Production build failed.' }
git diff --check
git diff --cached --check
```

Expected current counts, not yet verified database results: focused server 33 (20 API + 13 PostgreSQL), full server 975 with zero skipped, client 612. Investigate any difference rather than treating an executed command alone as success.

The persistent backend launcher imports source once. To load the new endpoint, stop **only the backend** with Ctrl+C in its existing configured PowerShell terminal and run:

```powershell
Set-Location -LiteralPath 'E:\MedReach'
& 'C:\Program Files\nodejs\node.exe' 'E:\MedReach\server\scripts\m72-local-server.js' backend
```

Keep that terminal open. This supported local launcher validates the target, disables .env loading and preserves existing data without seeding/migrating. Re-login if its temporary session secret changed. The frontend development URL is `http://127.0.0.1:5173`; its existing Vite server can reload changed client source. This URL is not a claim of post-change browser verification.

Using fictional accounts and the normal authorized consultation workflow, record actual results for: Doctor catalog prescription completion; Patient return/login and automatic addition; source indicators; refresh without duplication; remove/clear without refill; voluntary checkout; stock/entitlement changes only after checkout; account B isolation; two tabs; English/Hindi; keyboard focus and mobile layout. Preserve the existing clinical time windows and booking rules. Never force database clinical state to manufacture an acceptance result.

## Files touched by this feature

Existing files modified (some already contained preserved M7.2 polish):

- `README.md`
- `client/src/App.jsx`
- `client/src/components/MarketplaceUI.jsx`
- `client/src/components/PrescriptionShopping.jsx`
- `client/src/context/MarketplaceCartProvider.jsx`
- `client/src/context/marketplace-cart-context.js`
- `client/src/i18n/marketplace-messages.js`
- `client/src/lib/api.js`
- `client/src/lib/marketplace-cart.js`
- `client/src/pages/CartPage.jsx`
- `client/src/pages/CheckoutPage.jsx`
- `client/src/marketplace.css` (existing untracked polish file extended)
- `docs/API.md`
- `docs/TESTING.md`
- `server/src/controllers/checkout.controller.js`
- `server/src/data-access/checkout.repository.js`
- `server/src/routes/checkout.routes.js`
- `server/src/services/checkout.service.js`
- `server/src/validation/checkout.schemas.js`
- `server/test/checkout.integration.test.js`

New files:

- `client/src/components/PrescriptionAutoSync.jsx`
- `client/src/components/PrescriptionAutoSync.test.jsx`
- `client/src/i18n/prescription-sync-messages.js`
- `client/src/lib/prescription-sync.js`
- `client/src/lib/prescription-sync.test.js`
- `server/test/prescription-sync-api.test.js`
- `docs/PRESCRIPTION-CART-SYNC.md`

All other existing M7.2 working-tree changes, demo assets, seeds and launcher files are preserved. No staging, commit, dependency update, migration modification, shared clinical mutation change or deployment is part of this feature.
