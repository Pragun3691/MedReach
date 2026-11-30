# Historical testing and acceptance record before final release

Preserved from local checkpoint afcea55. **Non-operational historical evidence:** do not execute the older two-pass, configuration or diagnostic instructions below. Current safe commands are in [TESTING.md](../TESTING.md); final evidence is [FINAL-RELEASE-READINESS.md](../FINAL-RELEASE-READINESS.md). Provider/payment/storage behavior and test totals describe their dated source checkpoints, not the final runtime.

# Testing and verification

Current integrated-branch execution evidence and environment safety details are in [CENTRAL-INTEGRATION-VERIFICATION.md](../CENTRAL-INTEGRATION-VERIFICATION.md). The older feature-branch counts and pre-safeguard two-pass instructions below are historical. Current server setup requires explicit `TEST_DATABASE_URL` for database tests, strips provider credentials, overrides any inherited development URL, and runs one worker. Final host verification uses the restricted local test role and `npm --prefix server test -- --testTimeout=15000`; no `.env` is loaded by this command.

This guide describes available package scripts and test organization. Dated verification records below distinguish executed checks from pending manual acceptance. A command being available is not evidence that it passed or that production is ready.

## Current final-verification instructions — 29 November 2026

### Final handover confirmation and developer browser evidence — 29 November 2026

The final source/test inspection confirms the requested marketplace workflows within the documented simulation boundaries. The feature-by-feature source, assertion coverage, limitations and pending browser scenarios are recorded in [MARKETPLACE-INTEGRATION-HANDOVER.md](../MARKETPLACE-INTEGRATION-HANDOVER.md#final-implementation-confirmation-for-feature-branch-handover--29-november-2026). No application code was changed and no test suite or database command was executed during this confirmation.

Final developer-verified automation: **975/975 unique server tests and 612/612 client tests passed**, with both linters and the production build passed. The server total is the union of the two passes (722 + 262 - 9 overlapping tests); the focused checkout 13 are already included. The production build's previously recorded large-chunk warning remains a limitation. These results are supplied execution evidence, not a fresh agent rerun or production-readiness certification.

| Local browser observation | Actual result and evidence source |
| --- | --- |
| Demo catalog | PASS — developer confirms 13 populated fictional medicines, including 12 active |
| Medicine images and prices | PASS — developer confirms rendering |
| Patient cart | PASS — developer confirms basic cart operation |
| Checkout preview | PASS — developer confirms basic preview operation |
| Simulated placement | PASS — developer placed order #1 for one MellowMint Demo bottle costing ₹64 |
| Order details and lifecycle timeline | PASS — developer confirms rendering; progression through every status was not reported |

These observations supersede the earlier zero-medicine report as a current reported functional blocker. They do not independently establish historical seed destination, stock/entitlement restoration, prescription purchasing, notifications, all Admin/Doctor actions, concurrency/retry recovery, cross-account isolation, Hindi layout or responsive/keyboard accessibility. No seed, reset, account recreation or credential inspection was performed for this confirmation.

The team leader will perform the remaining browser acceptance during central integration and record each actual result; all unperformed scenarios remain **PENDING**, not passed. SEC-01–SEC-05, shared cross-tab identity, lost-payload checkout reconciliation and clinical completion modal accessibility remain OPEN. No commit, push, merge, deployment or real-payment approval is implied.

### Developer final PostgreSQL verification and empty catalog investigation — 29 November 2026

Historical investigation below: its zero-medicine observation is superseded by the final developer browser evidence above. The guarded commands are retained for diagnosis reference, not a request to reseed the now-populated catalog.

Developer-reported successful execution after the checkout fixture ownership correction:

| Check | Supplied result |
| --- | --- |
| Focused checkout PostgreSQL suite | 13/13 passed at 19:33:52 |
| Complete twelve-file PostgreSQL pass | 262/262 passed at 19:33:54 |
| Combined unique server coverage | 975/975: 722 database-independent passes + 262 second-pass passes - 9 overlaps |
| Client | Previous executed result 612/612; not rerun for this catalog investigation |

The focused 13 are included in the 262 and are not counted again. Times are recorded as supplied by the developer. These are developer-run database results, not an agent-run connection or independently inspected raw JSON report. They supersede the earlier pending PostgreSQL status for the corrected test suite; earlier execution tables remain historical. No browser/payment/production readiness is implied. SEC-01–SEC-05 remain OPEN.

The developer also reports that the redesigned marketplace renders in the local browser but displays zero medicines. This is evidence of rendering only, not completion of all browser acceptance scenarios. Agent runtime checks observed loopback listeners on 3000/5173 whose PIDs matched the local status artifacts; backend GET /api/health returned HTTP 200/status ok. An unauthenticated GET /api/medicines?limit=12&offset=0 returned HTTP 401 AUTHENTICATION_REQUIRED as expected. That response does not establish the authenticated catalog count. Initial sandbox-limited probes could not reach localhost; an approved host-loopback retry succeeded. No browser safety restriction was bypassed and no session cookie was obtained.

DATABASE_URL is absent from the agent terminal. No database connection/inspection or seed was performed by the agent. At the socket snapshot there were no established backend PostgreSQL connections to correlate, which can occur when a pool is idle; it is not proof of an unconfigured or failed backend. The guarded launcher source checks exact local medreach_test and connected identity before listening, and its recorded PID matches the listener, but a status artifact alone is not an independent current SQL destination check. The earlier demo seed-status artifact is absent. The historical 13-insert result remains developer-reported; neither its absence nor successful schema-isolated tests proves that demo products currently exist in public.medicines or that an earlier seed persisted in this database.

Source/default-filter inspection: the authenticated catalog requires is_active=true; q/category/classification/inStock are optional. Schema defaults are limit=20/offset=0; the unfiltered UI sends limit=12/offset=0. No default in-stock filter exists. The thirteen untouched demo fixtures comprise twelve active products (eleven active and in stock) plus one inactive archive, so the default visible demo total is twelve, not thirteen. URL filters/offset can affect the UI; a previously loaded empty resource also needs a fresh request after external seeding. With database configuration unavailable, missing fixtures, inactive records, filters/stale UI and backend destination/schema mismatch remain unconfirmed alternatives. No application defect or historical data deletion is established by the current evidence.

#### Exact guarded local diagnosis and conditional insert-only seeding

Persistence evidence limit: the reviewed seed implementation awaits COMMIT before returning the insertion counts, and the CLI prints those counts afterward. If the earlier reported output came from this utility, it supports a committed insertion at that time rather than an intentionally uncommitted transaction. Current row existence, historical target identity and subsequent changes still require verification. The CLI writes its status artifact after the commit/output, so a missing artifact cannot itself prove a failed transaction.

Run in the PowerShell session already configured for the approved local database. Do not paste credentials. Keep the application running for this read/insert-only diagnosis; do not rerun migrations, reset or recreate accounts. The existing assertDemoDatabase guard executes before connection, then the script verifies actual SQL identity before reading public tables. Socket correlation, when available, checks the running backend's active local PostgreSQL connections against pg_stat_activity without reading SQL text, credentials or process environment. No active socket means destination correlation remains unknown.

```powershell
Set-Location -LiteralPath 'E:\MedReach'
if ((git branch --show-current).Trim() -ne 'feat/medicine-marketplace') { throw 'Wrong branch.' }
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Use the existing configured local PowerShell session.' }
$catalogBackend=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
$catalogBackendPorts=''
if ($catalogBackend.Count -eq 1) {
    $catalogSockets=@(Get-NetTCPConnection -OwningProcess $catalogBackend[0].OwningProcess -State Established -ErrorAction SilentlyContinue | Where-Object RemotePort -eq 5432)
    if (@($catalogSockets | Where-Object RemoteAddress -ne '127.0.0.1').Count) { throw 'Backend has a non-approved PostgreSQL socket; review local startup before proceeding.' }
    $catalogBackendPorts=(@($catalogSockets | Select-Object -ExpandProperty LocalPort) -join ',')
}
@'
import pg from './server/node_modules/pg/lib/index.js'
import {assertDemoDatabase,seedMarketplaceDemo} from './server/scripts/seed-marketplace-demo.js'
import {medicineFixtures} from './server/src/seed/marketplace-data.js'
async function diagnose(){
  const pool=new pg.Pool({...assertDemoDatabase(process.env),connectionTimeoutMillis:5000,statement_timeout:5000})
  try{
    const identity=await pool.query("SELECT current_database()='medreach_test' AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=5432 AS approved")
    if(!identity.rows[0]?.approved)throw new Error('Unapproved database')
    console.log('Approved local medreach_test identity verified.')
    const ports=(process.argv[2]??'').split(',').filter(Boolean).map(Number)
    if(ports.some(value=>!Number.isInteger(value)||value<1||value>65535))throw new Error('Invalid diagnostic port')
    if(ports.length){
      const peers=(await pool.query("SELECT datname='medreach_test' AND client_addr='127.0.0.1'::inet AS approved FROM pg_stat_activity WHERE client_port=ANY($1::integer[])",[ports])).rows
      console.log(JSON.stringify({runningBackendDatabaseCorrelated:peers.length>0&&peers.every(row=>row.approved),matchedBackendConnections:peers.length}))
      if(peers.some(row=>!row.approved))throw new Error('Backend connection database mismatch')
    }else console.log('Running backend database correlation unknown: no active socket captured.')
    const resolution=(await pool.query("SELECT to_regclass('public.medicines') IS NOT NULL AS present, to_regclass('medicines')=to_regclass('public.medicines') AS resolves_public")).rows[0]
    if(!resolution.present)throw new Error('Required public catalog missing; no migration authorized')
    console.log(JSON.stringify({diagnosticSessionMedicinesResolveToPublic:resolution.resolves_public}))
    async function counts(){
      return (await pool.query('SELECT count(*)::int AS total,count(*) FILTER(WHERE is_active)::int AS active,count(*) FILTER(WHERE is_active AND stock_quantity>0)::int AS active_in_stock FROM public.medicines')).rows[0]
    }
    async function matches(){
      let recognized=0,activeRecognized=0;const distinct=new Set()
      for(const fixture of medicineFixtures){
        const rows=(await pool.query('SELECT id,is_active FROM public.medicines WHERE image_path=$1 OR (lower(btrim(name))=lower(btrim($2)) AND lower(btrim(manufacturer))=lower(btrim($3)))',[fixture.imagePath,fixture.name,fixture.manufacturer])).rows
        if(rows.length)recognized++
        if(rows.some(row=>row.is_active))activeRecognized++
        for(const row of rows)distinct.add(String(row.id))
      }
      return {expectedFixtures:medicineFixtures.length,recognizedFixtures:recognized,activeRecognizedFixtures:activeRecognized,distinctMatchingRows:distinct.size}
    }
    const before=await matches()
    console.log(JSON.stringify({beforePublicCounts:await counts(),beforeDemoMatches:before}))
    if(before.recognizedFixtures<medicineFixtures.length){
      const result=await seedMarketplaceDemo()
      console.log(JSON.stringify({existingGuardedSeed:{inserted:result.inserted,preserved:result.skipped}}))
    }else console.log('All demo identities recognized; seed not rerun. Inactive products/stock are preserved.')
    console.log(JSON.stringify({afterPublicCounts:await counts(),afterDemoMatches:await matches()}))
  }finally{await pool.end()}
}
diagnose().catch(()=>{console.error('Local diagnosis/seed failed or was refused; connection details withheld. No reset or migration attempted.');process.exitCode=1})
'@ | & 'C:\Program Files\nodejs\node.exe' --input-type=module - $catalogBackendPorts
if ($LASTEXITCODE -ne 0) { throw 'Diagnosis/seed did not complete; stop and review the safe summary.' }
Remove-Variable catalogBackend,catalogBackendPorts,catalogSockets -ErrorAction SilentlyContinue
```

The existing seed function uses a transaction/advisory lock, SET LOCAL search_path=public, inserts missing identities only, and preserves recognized/inactive/renamed/conflicting products. It does not update stock or orders. Calling its existing exported function here avoids creating a new runtime seed-status artifact; the CLI entry point remains available separately. Existing all-inactive records must be reviewed through Admin; this command does not reactivate them. Recognition uses the same image/name/manufacturer rules as the utility, so a renamed record can be preserved; this is not a historical audit trail of every original insertion.

#### Check the authenticated response without sharing session credentials

In the already logged-in local browser at http://127.0.0.1:5173, open developer tools Console and run the following read-only, same-origin code. It prints counts/filter keys only, not cookies, tokens, account details or medicine payloads. This manual step is not agent browser acceptance and does not bypass Computer Use restrictions.

```javascript
if (location.origin !== 'http://127.0.0.1:5173') throw new Error('Use only the local MedReach tab.')
const response = await fetch('/api/medicines?limit=12&offset=0', { credentials:'include', cache:'no-store' })
const result = await response.json()
console.log({status:response.status,total:result.total??null,items:Array.isArray(result.items)?result.items.length:null,limit:result.limit??null,offset:result.offset??null,errorCode:result.error?.code??null,activeUrlFilterKeys:[...new URLSearchParams(location.search).keys()]})
```

Interpretation: public active=0 with missing demo identities supports missing demo data; a successful insert should change counts without needing a backend restart. Public active>0 but a clean authenticated API total=0 requires confirming the actual backend destination/schema, not another blind seed. API total>0 while the page stays empty points to current URL filters/offset or stale client state: reload the clean /medicines URL. HTTP 401 requires normal re-login; it is not evidence of an empty table. If backend configuration remains suspect, use the guarded start-only launcher from the same approved PowerShell session after stopping only the existing backend; do not rerun setup/accounts. Current pool/public counts and earlier persistence remain unknown until these diagnostics are executed.

### Checkout fixture ownership correction — 29 November 2026

The developer reported ten failures in checkout.integration.test.js during PostgreSQL verification. Source inspection establishes a fixture isolation regression: the first newly added synchronization privacy test transfers the suite's shared appointment to a foreign Patient and verifies the original Patient can no longer see candidates. The old beforeEach reset status/clinical content but never restored appointments.patient_id. Subsequent tests continued querying as the original Patient, so the repository correctly returned no owned prescriptions, zero entitlement and prescription-insufficient preview issues. This explains the apparently unrelated synchronization, precision, FIFO and preview failures. It is not evidence that production ownership/expiry checks are incorrect.

The fixed 2030 timestamps are internally consistent in this suite. createCheckoutService receives the injected 2030-02-01T00:00:00Z clock; syncCandidates and snapshot bind that value into their SQL time predicates, rather than using PostgreSQL NOW()/current_timestamp. The normal completion on 2030-01-20 is inside the 720-hour window. The January 2 microsecond cases intentionally straddle the exact February 1 boundary and must remain fixed. complete() sets both started_at and finished_at, replacing the initial database-now start value. UTC literals/timestamptz comparison and PostgreSQL microsecond text projection remain unchanged. Transactional placement's separate post-lock database clock was inspected and was not modified.

Minimal test-only correction: beforeEach now restores the original patient_id along with status. The existing expiry-window test first proves that a normal, owned, unexpired candidate is visible before testing expired/future exclusions; an empty fixture can no longer make both negative assertions pass vacuously. All original assertions remain, with no skips, relaxed authorization or changed expiry rules. No test count changed: server inventory remains 975, including 13 checkout integration cases. The ownership-changing test was introduced in the uncommitted synchronization coverage; it was not a production repository change.

Reproduction boundary: the actual beforeEach body was executed against a deliberately minimal in-memory SQL-state boundary. After simulating the first test's owner transfer, the old reset left the foreign owner; after correction the same probe restored the original owner. This verifies reset-hook behavior only, not PostgreSQL execution or SQL precision. DATABASE_URL remains unavailable here; the developer-reported database failures have not yet been independently rerun with the fix.

| Executed after the correction, NODE_ENV=test | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Focused checkout API + prescription-sync API + checkout integration (3 files) | 45 | 0 | 13 |
| Complete database-independent server pass (47 files) | 722 | 0 | 253 |
| Server lint / Git working-tree and staged whitespace checks | Passed | — | — |

The focused 45 passes are included in the full 722, not additional unique coverage. All 13 checkout database cases and 253 total database cases remain unverified in this agent environment. No client code changed and the client suite/build were not rerun for this test-only correction. The earlier 612-client result remains historical evidence. Branch/HEAD remain feat/medicine-marketplace / d1083dc. Only checkout.integration.test.js and this record were changed during this correction; all pre-existing work is preserved. No database connection, application migration, dependency change, system-clock change, stage, commit or push occurred. SEC-01–SEC-05 remain OPEN.

#### Guarded developer verification of the corrected fixtures

Use the existing configured PowerShell session and stop the local backend/frontend in their own terminals with Ctrl+C first. The first server pass above ran without DATABASE_URL. The commands below perform the focused corrected PostgreSQL suite and then the complete twelve-file second pass, keeping default-store HTTP suites away from the configured database. Do not run the unfiltered full server suite with DATABASE_URL, because of the documented public-session pruning risk. Test schemas are isolated; no reset, seed or recreation of demonstration records is needed. Do not share credentials in chat.

```powershell
Set-Location -LiteralPath 'E:\MedReach'
$env:Path='C:\Program Files\nodejs;'+$env:Path
if ((git branch --show-current).Trim() -ne 'feat/medicine-marketplace') { throw 'Wrong branch.' }
if ((git rev-parse --short=7 HEAD).Trim() -ne 'd1083dc') { throw 'Unexpected HEAD.' }
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Use the already-configured local PowerShell session.' }
try { $checkoutTarget=[uri]$env:DATABASE_URL } catch { throw 'Invalid database configuration; details withheld.' }
if ($checkoutTarget.Scheme -notin @('postgres','postgresql') -or $checkoutTarget.Host -ne '127.0.0.1' -or
    $checkoutTarget.Port -ne 5432 -or $checkoutTarget.AbsolutePath -cne '/medreach_test' -or
    $checkoutTarget.Query -or $checkoutTarget.Fragment -or $env:PGOPTIONS -or $env:PGSERVICE -or $env:PGSERVICEFILE -or
    ($env:DATABASE_SSL -and $env:DATABASE_SSL -ne 'false') -or $env:DATABASE_SSL_CA) {
    throw 'Refusing any target except disposable 127.0.0.1:5432/medreach_test without overrides.'
}
Remove-Variable checkoutTarget
if (Get-NetTCPConnection -LocalPort 3000,5173 -State Listen -ErrorAction SilentlyContinue) { throw 'Stop the existing local app in its own terminals first.' }
@'
import pg from './server/node_modules/pg/lib/index.js'
import {createDatabaseConfig} from './server/src/config/database.js'
async function check(){
  const pool=new pg.Pool({...createDatabaseConfig(process.env),connectionTimeoutMillis:5000,statement_timeout:5000})
  try{
    const result=await pool.query("SELECT current_database()='medreach_test' AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=5432 AS approved")
    if(!result.rows[0]?.approved)throw new Error('Unapproved target')
    console.log('Approved local database identity verified; no data changed.')
  }finally{await pool.end()}
}
check().catch(()=>{console.error('Local identity check failed; details withheld.');process.exitCode=1})
'@ | & 'C:\Program Files\nodejs\node.exe' --input-type=module
if ($LASTEXITCODE -ne 0) { throw 'Database identity not verified; stop.' }
$checkoutPreviousMode=$env:NODE_ENV
try {
    $env:NODE_ENV='test'
    & 'C:\Program Files\nodejs\npm.cmd' --prefix server run test -- test/checkout.integration.test.js
    if ($LASTEXITCODE -ne 0) { throw 'Corrected checkout suite failed; retain the failure summary and stop.' }
    $checkoutDatabaseFiles=@(
        'test/availability-concurrency.integration.test.js'
        'test/availability-exception-migration.test.js'
        'test/availability-exception-repository.integration.test.js'
        'test/recurring-availability-migration.test.js'
        'test/recurring-availability-repository.integration.test.js'
        'test/doctor-verification.integration.test.js'
        'test/marketplace-migration.test.js'
        'test/medicine-catalog.integration.test.js'
        'test/clinical-catalog.integration.test.js'
        'test/checkout.integration.test.js'
        'test/medicine-order.integration.test.js'
        'test/order-management.integration.test.js'
    )
    & 'C:\Program Files\nodejs\npm.cmd' --prefix server run test -- @checkoutDatabaseFiles
    if ($LASTEXITCODE -ne 0) { throw 'Complete PostgreSQL pass failed; investigate before acceptance.' }
} finally {
    if ($null -eq $checkoutPreviousMode) { Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue } else { $env:NODE_ENV=$checkoutPreviousMode }
    Remove-Variable checkoutPreviousMode,checkoutDatabaseFiles -ErrorAction SilentlyContinue
}
```

Require actual summaries: focused checkout **13 passed, zero failures/skips**; twelve-file pass **262 passed, zero failures/skips**. If achieved, the two-pass server total is 722 + 262 - 9 = 975 unique passes. The focused 13 are repeated inside the twelve-file pass and must not be counted again. For fresh portable JSON proof of both passes, the M7.3D commands below remain available. These are expected outcomes, not results obtained by the agent.

### M7.3D actual automated verification — 29 November 2026

Branch/HEAD verified as feat/medicine-marketplace / d1083dc981da6e81f81a80a99699f4dfb4faab9a. Starting state: 40 modified tracked files, 36 untracked files, zero staged. Client env-file presence checks passed without reading contents. DATABASE_URL was absent. Only the database-independent server pass was executed; no database connection, migration, seed, reset, account creation or public-session operation occurred. The second pass remains **BLOCKED by unavailable configuration**, not an executed test failure.

| Check | Actual result |
| --- | --- |
| Server pass 1, NODE_ENV=test and no DATABASE_URL | 722 passed, 0 failed, 253 skipped; 975 collected, 47 files (40 passed / 7 entirely skipped) |
| Server pass 2, PostgreSQL | Not executed; all 253 database cases remain unverified |
| Unique server coverage actually passed | **722 / 975**, 253 unverified; no overlapping pass counts added |
| Complete client suite | **612 passed**, 0 failed, 0 skipped; 33 files |
| Server lint / client lint | Both passed, exit 0 |
| Production build | Passed, exit 0; 123 modules, JS 641.58 kB / 173.92 kB gzip; CSS 185.16 kB / 33.84 kB gzip |
| Build warning | Minified JavaScript chunk exceeds Vite's 500 kB threshold; no bundling changes made |
| Medicine assets | 13 unique fixture references; 13 supported source SVGs; 13 well-formed XML documents with DTD/external resolution prohibited; all 13 built copies hash-match source |
| Git whitespace checks | Working-tree and staged checks passed |

**Coverage-inventory defect found before correction:** the M7.3B/C command omitted recurring-availability-migration.test.js. The executed server JSON report identifies 16 skipped database assertions there. Its setup uses its own random schema and held connection/search_path; its cleanup drops only that schema. The corrected database pass contains **twelve files**, not eleven. It collects 262 tests: 253 previously skipped PostgreSQL cases and nine already-passed SQL/unit cases. A completely successful second pass would establish **722 + 262 - 9 = 975 unique passes**. Running only the old eleven files would leave 16 cases unverified (959 unique passes maximum). The handover and DATABASE.md inventory references were corrected; application/test source and assertions were not changed. Eleven application migration files still exist; that separate count is unchanged.

No implementation/test-fixture/time-dependent failure occurred in executed tests. The configuration blocker and the documentation inventory defect are distinct. No correction to application code, test assertions, dependencies or migrations was made. Browser acceptance was not performed. SEC-01–SEC-05 remain OPEN.

Final Git verification: branch/HEAD unchanged; 40 modified tracked files, 36 untracked files, zero staged. Hash comparison against the task's initial inventory confirms no non-documentation source/test/asset/utility/runtime changes. Only TESTING.md and the database-file inventory references in DATABASE.md / MARKETPLACE-INTEGRATION-HANDOVER.md changed during M7.3D. The prepared PowerShell and embedded Node command blocks passed syntax checks; these checks did not execute database commands.

Actual commands used the declared scripts via C:\Program Files\nodejs\npm.cmd with process-local Node PATH. Server used `--prefix server run test -- --reporter=default --reporter=json --outputFile=$m73Report` with NODE_ENV=test and an absence guard for DATABASE_URL. Client used the corresponding `--prefix client run test` reporter arguments. JSON output paths were unique temporary files, not workspace artifacts. Both `--prefix server run lint` and `--prefix client run lint` ran; NODE_ENV was cleared before `--prefix client run build`. API tests had authorized ephemeral loopback access. Asset verification imported the actual fixture/schema/image helper, checked source/build hashes, labels and active-content exclusions, and parsed all SVG XML safely. `git diff --check` and `git diff --cached --check` ran. The per-file server counts below come from the executed JSON report; client counts come from the observed complete Vitest output.

#### Executed server pass 1 file ledger

| File under server/test | Passed | Failed | Skipped / unverified |
| --- | ---: | ---: | ---: |
| admin-bootstrap-command.test.js | 32 | 0 | 0 |
| appointment-api.test.js | 105 | 0 | 0 |
| appointment-booking-migration.test.js | 3 | 0 | 0 |
| appointment-repository.test.js | 15 | 0 | 0 |
| auth-api.test.js | 15 | 0 | 0 |
| auth-migration.test.js | 2 | 0 | 0 |
| availability-api.test.js | 55 | 0 | 0 |
| availability-concurrency.integration.test.js | 0 | 0 | 6 |
| availability-exception-api.test.js | 25 | 0 | 0 |
| availability-exception-migration.test.js | 2 | 0 | 12 |
| availability-exception-range-migration.test.js | 2 | 0 | 0 |
| availability-exception-repository.integration.test.js | 2 | 0 | 47 |
| availability-repository.test.js | 8 | 0 | 0 |
| checkout-api.test.js | 25 | 0 | 0 |
| checkout.integration.test.js | 0 | 0 | 13 |
| clinical-catalog-api.test.js | 4 | 0 | 0 |
| clinical-catalog.integration.test.js | 0 | 0 | 7 |
| consultation-clinical-migration.test.js | 2 | 0 | 0 |
| consultation-lifecycle-migration.test.js | 2 | 0 | 0 |
| database-config.test.js | 29 | 0 | 0 |
| database-pool.test.js | 2 | 0 | 0 |
| doctor-search.test.js | 19 | 0 | 0 |
| doctor-verification.integration.test.js | 1 | 0 | 17 |
| frontend.test.js | 89 | 0 | 0 |
| health.test.js | 2 | 0 | 0 |
| jaas-token-service.test.js | 6 | 0 | 0 |
| marketplace-demo-seed.test.js | 10 | 0 | 0 |
| marketplace-fixtures.test.js | 2 | 0 | 0 |
| marketplace-migration.test.js | 2 | 0 | 4 |
| marketplace-values.test.js | 42 | 0 | 0 |
| medicine-api.test.js | 24 | 0 | 0 |
| medicine-catalog.integration.test.js | 0 | 0 | 10 |
| medicine-order-api.test.js | 36 | 0 | 0 |
| medicine-order.integration.test.js | 0 | 0 | 22 |
| migration-command.test.js | 18 | 0 | 0 |
| order-management-api.test.js | 20 | 0 | 0 |
| order-management.integration.test.js | 0 | 0 | 25 |
| prescription-sync-api.test.js | 20 | 0 | 0 |
| public-discovery-migration.test.js | 2 | 0 | 0 |
| public-discovery-seed.test.js | 4 | 0 | 0 |
| public-doctor-api.test.js | 41 | 0 | 0 |
| public-doctor-repository.test.js | 7 | 0 | 0 |
| recurring-availability-api.test.js | 37 | 0 | 0 |
| recurring-availability-extender.test.js | 6 | 0 | 0 |
| recurring-availability-migration.test.js | 2 | 0 | 16 |
| recurring-availability-repository.integration.test.js | 0 | 0 | 74 |
| search-alias-migration.test.js | 2 | 0 | 0 |
| **Total** | **722** | **0** | **253** |

#### Executed client file ledger

| File under client/src | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| components/ClinicalWorkspace.test.jsx | 6 | 0 | 0 |
| components/DeviceCheck.test.jsx | 4 | 0 | 0 |
| components/DiscoverySearch.test.jsx | 8 | 0 | 0 |
| components/MarketplaceNavigation.test.jsx | 9 | 0 | 0 |
| components/PatientConsultationRecord.test.jsx | 4 | 0 | 0 |
| components/PrescriptionAutoSync.test.jsx | 32 | 0 | 0 |
| components/PrescriptionMarketplace.test.jsx | 46 | 0 | 0 |
| components/PublicHeader.test.jsx | 13 | 0 | 0 |
| context/LanguageProvider.test.jsx | 4 | 0 | 0 |
| context/MarketplaceCartProvider.test.jsx | 18 | 0 | 0 |
| i18n/marketplace-messages.test.js | 5 | 0 | 0 |
| lib/admin-medicine-api.test.js | 6 | 0 | 0 |
| lib/admin-medicine.test.js | 35 | 0 | 0 |
| lib/admin-order-api.test.js | 13 | 0 | 0 |
| lib/api.test.js | 13 | 0 | 0 |
| lib/checkout-attempt.test.js | 6 | 0 | 0 |
| lib/jaas.test.jsx | 3 | 0 | 0 |
| lib/marketplace-api.test.js | 12 | 0 | 0 |
| lib/medicine-image.test.js | 22 | 0 | 0 |
| lib/prescription-cart.test.js | 14 | 0 | 0 |
| lib/prescription-sync.test.js | 29 | 0 | 0 |
| lib/server-time.test.js | 8 | 0 | 0 |
| pages/AdminMedicineOrders.test.jsx | 58 | 0 | 0 |
| pages/AdminMedicinesPage.test.jsx | 31 | 0 | 0 |
| pages/AppointmentDetailPage.test.jsx | 18 | 0 | 0 |
| pages/DoctorAppointmentsPage.test.jsx | 2 | 0 | 0 |
| pages/DoctorAvailabilityPage.test.jsx | 56 | 0 | 0 |
| pages/DoctorResultsPage.test.jsx | 5 | 0 | 0 |
| pages/Marketplace.test.jsx | 25 | 0 | 0 |
| pages/NotificationsPage.test.jsx | 10 | 0 | 0 |
| pages/Purchasing.test.jsx | 56 | 0 | 0 |
| pages/RegisterPage.test.jsx | 19 | 0 | 0 |
| pages/VerificationPages.test.jsx | 22 | 0 | 0 |
| **Total** | **612** | **0** | **0** |

#### Exact developer commands for the remaining PostgreSQL verification

Use the already-configured PowerShell session. Stop backend/frontend using Ctrl+C in their own windows before the guarded database pass. Do not kill unrelated Node processes. No password or connection string should be supplied in chat or pasted into these commands. These commands do not read .env. They rerun pass 1 to collect portable evidence for both passes in the same local context; client/lint/build need not be repeated unless source changes.

First verify the target and actual connected identity:

```powershell
Set-Location -LiteralPath 'E:\MedReach'
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
if ((git branch --show-current).Trim() -ne 'feat/medicine-marketplace') { throw 'Wrong branch.' }
if ((git rev-parse --short=7 HEAD).Trim() -ne 'd1083dc') { throw 'Unexpected HEAD.' }
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Use the existing configured local PowerShell session.' }
try { $m73Target=[uri]$env:DATABASE_URL } catch { throw 'Invalid database configuration; details withheld.' }
if ($m73Target.Scheme -notin @('postgres','postgresql') -or $m73Target.Host -ne '127.0.0.1' -or
    $m73Target.Port -ne 5432 -or $m73Target.AbsolutePath -cne '/medreach_test' -or
    $m73Target.Query -or $m73Target.Fragment -or $env:PGOPTIONS -or $env:PGSERVICE -or $env:PGSERVICEFILE -or
    ($env:DATABASE_SSL -and $env:DATABASE_SSL -ne 'false') -or $env:DATABASE_SSL_CA) {
    throw 'Refusing any target except disposable 127.0.0.1:5432/medreach_test without overrides.'
}
Remove-Variable m73Target
if (Get-NetTCPConnection -LocalPort 3000,5173 -State Listen -ErrorAction SilentlyContinue) { throw 'Stop the existing local app in its own terminals first.' }
@'
import pg from './server/node_modules/pg/lib/index.js'
import { createDatabaseConfig } from './server/src/config/database.js'
async function check() {
  const pool=new pg.Pool({...createDatabaseConfig(process.env),connectionTimeoutMillis:5000,statement_timeout:5000})
  try {
    const result=await pool.query("SELECT current_database()='medreach_test' AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=5432 AS approved")
    if(!result.rows[0]?.approved)throw new Error('Unapproved database')
    console.log('Approved local database identity verified; no data changed.')
  } finally { await pool.end() }
}
check().catch(()=>{console.error('Local identity check failed; details withheld.');process.exitCode=1})
'@ | & 'C:\Program Files\nodejs\node.exe' --input-type=module
if ($LASTEXITCODE -ne 0) { throw 'Database identity not verified; stop.' }
```

Then run both passes and reconcile individual test identities. The twelve-file pass intentionally creates/drops isolated synthetic schemas using unchanged migration definitions; no public reset or demo reseeding is needed. The default-store HTTP suites run only without DATABASE_URL, avoiding the identified public-session pruning risk. Preserve both summaries; reports can contain test failure diagnostics, so redact before sharing.

```powershell
$m73Pass1Report=Join-Path ([IO.Path]::GetTempPath()) ('medreach-m73d-pass1-'+[guid]::NewGuid().ToString()+'.json')
$m73Pass2Report=Join-Path ([IO.Path]::GetTempPath()) ('medreach-m73d-pass2-'+[guid]::NewGuid().ToString()+'.json')
$m73SavedUrl=$env:DATABASE_URL
$m73SavedMode=$env:NODE_ENV
try {
    $env:NODE_ENV='test'
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    & 'C:\Program Files\nodejs\npm.cmd' --prefix server run test -- --reporter=default --reporter=json --outputFile=$m73Pass1Report
    if ($LASTEXITCODE -ne 0) { throw 'Server pass 1 failed; investigate without weakening assertions.' }

    $env:DATABASE_URL=$m73SavedUrl
    $m73DatabaseFiles=@(
        'test/availability-concurrency.integration.test.js'
        'test/availability-exception-migration.test.js'
        'test/availability-exception-repository.integration.test.js'
        'test/recurring-availability-migration.test.js'
        'test/recurring-availability-repository.integration.test.js'
        'test/doctor-verification.integration.test.js'
        'test/marketplace-migration.test.js'
        'test/medicine-catalog.integration.test.js'
        'test/clinical-catalog.integration.test.js'
        'test/checkout.integration.test.js'
        'test/medicine-order.integration.test.js'
        'test/order-management.integration.test.js'
    )
    & 'C:\Program Files\nodejs\npm.cmd' --prefix server run test -- @m73DatabaseFiles --reporter=default --reporter=json --outputFile=$m73Pass2Report
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL pass failed; retain diagnostics and investigate.' }
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    @'
import {readFileSync} from 'node:fs'
const [first,second]=process.argv.slice(2).map(path=>JSON.parse(readFileSync(path,'utf8')))
function cases(report){
  const result=new Map()
  for(const file of report.testResults){
    const occurrences=new Map()
    for(const test of file.assertionResults){
      const ordinal=occurrences.get(test.fullName)??0
      occurrences.set(test.fullName,ordinal+1)
      const key=JSON.stringify([file.name.replaceAll('\\','/').toLowerCase(),test.fullName,ordinal])
      result.set(key,test.status)
    }
  }
  return result
}
const one=cases(first),two=cases(second)
if(one.size!==975||first.numFailedTests||second.numFailedTests||second.numPendingTests||second.testResults.length!==12||two.size!==262){
  throw new Error('Unexpected count, failure or skip; inspect both summaries before accepting coverage.')
}
let overlap=0
for(const [key,status] of two){
  if(!one.has(key)||status!=='passed')throw new Error('Unexpected or unpassed test identity in PostgreSQL run.')
  if(one.get(key)==='passed')overlap++
  one.set(key,'passed')
}
const passed=[...one.values()].filter(status=>status==='passed').length
console.log(JSON.stringify({uniqueServerTests:one.size,uniquePassed:passed,unverified:one.size-passed,overlappingPasses:overlap}))
if(passed!==975||overlap!==9)throw new Error('Unique coverage incomplete or inventory changed; do not claim final acceptance.')
'@ | & 'C:\Program Files\nodejs\node.exe' --input-type=module - $m73Pass1Report $m73Pass2Report
    if ($LASTEXITCODE -ne 0) { throw 'Unique server coverage not verified.' }
} finally {
    $env:DATABASE_URL=$m73SavedUrl
    if ($null -eq $m73SavedMode) { Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue } else { $env:NODE_ENV=$m73SavedMode }
    Remove-Variable m73SavedUrl,m73SavedMode,m73DatabaseFiles -ErrorAction SilentlyContinue
}
```

Expected evidence after a successful developer run: 975 unique server tests passed, zero failed/unverified, nine overlapping passes excluded. This has **not** been achieved by the agent run. No current test failure was bypassed. All implementation changes are preserved; only testing documentation and the incomplete test-file inventory were corrected. No stage/commit/push/merge/deploy/payment operation or browser acceptance was performed. SEC-01–SEC-05 remain OPEN.

Use the [integration handover](../MARKETPLACE-INTEGRATION-HANDOVER.md) for exact current PowerShell commands, all twelve database-backed files, restart steps and final browser scenarios. **This supersedes older configured full-server commands below:** some HTTP tests default to public PostgreSQL session storage when DATABASE_URL is present. Although integration business fixtures use isolated schemas, the complete configured suite can modify/prune demonstration sessions. Run all server tests without DATABASE_URL, then every database-backed file with the guarded local connection. Keep both summaries; do not call this one zero-skip full run or double-count repeated SQL/unit tests. Central isolation of default HTTP test session stores is required before a single configured full run can be called isolated from demonstration sessions.

Historical M7.3A execution: server **722 passed, 253 skipped, 0 failed (975 total)**; client **612 passed, 0 skipped, 0 failed**; linters/build/diff checks passed. During the M7.3B/C documentation-only update, no tests, database checks, restart or browser scenarios were executed. Earlier tables are checkpoint evidence; their counts are not current gates. Browser acceptance is NOT TESTED; SEC-01–SEC-05 remain OPEN. No reset, seed or application migration is needed for verification/restart.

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

1. Use a disposable local PostgreSQL instance/database containing no production or personal data (for example a dedicated `medreach_test` database with a restricted `medreach_tester` role — **never** point `TEST_DATABASE_URL` or `DATABASE_URL` at your active development `postgres` database, because integration tests run `TRUNCATE ... RESTART IDENTITY CASCADE`).
2. Set `TEST_DATABASE_URL` in the test process to that disposable local `medreach_test` database (`server/vitest.config.js` and `server/test/helpers/vitest.setup.js` reject missing `TEST_DATABASE_URL`, prohibit silent `DATABASE_URL` fallback, validate `SELECT current_database()` via `assertConnectedTestDatabase`, strip real provider credentials, and enforce `maxWorkers: 1` sequential execution). Do not rely on `server/.env` being loaded by Vitest.
3. Check the tests being run for their setup and teardown behavior. Some create and drop schemas. Do not run tests against production, shared staging, or a database whose contents must be preserved.
4. Keep test connection details and passwords out of logs, command history, documentation, and commits.

No database-provisioning command is supplied here because the repository does not define one. Use an approved local development setup. Test database cleanup behavior is test-specific; inspect it before execution.

### Shared PostgreSQL test concurrency limitation

Multiple `server/test/*.integration.test.js` files share the same `DATABASE_URL` and run `TRUNCATE ... CASCADE` during setup/teardown. Running Vitest across files in parallel (`npm --prefix server test`) can trigger PostgreSQL `40P01` (`deadlock detected`) errors. Run database-backed server tests sequentially per worker file from `server/` instead:

```bash
npm test -- --maxWorkers=1
```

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

- [ ] In a local synthetic Admin session, verify search/filter/pagination and inactive records at mobile and desktop widths. Confirm existing Doctor verification and the implemented Admin medicine-order routes remain accessible.
- [ ] Use keyboard only to create/edit a fictional medicine; check input labels, validation focus, focus visibility, status announcements, Hindi content and decimal/stock limits.
- [ ] Use two local Admin tabs (or synthetic test fixtures) to reproduce an inventory conflict. Verify no automatic retry, preserved draft, latest comparison, review checkbox and explicit retry. Confirm a price-only retry preserves newer checkout/cancellation stock.
- [ ] Verify newly referenced identity locks, explicit identity reconciliation, deactivation/reactivation conflicts, ambiguous-create catalog review and account-switch cleanup. Do not use real clinical data.
- [ ] Check layout and conflict-table scrolling, language switching, image fallback and direct refresh of `/admin/medicines`. No live-browser or assistive-technology acceptance is implied by Vitest.

## M6.2 Admin medicine order acceptance

Automated coverage is in `client/src/pages/AdminMedicineOrders.test.jsx`, `client/src/lib/admin-order-api.test.js`, header/inventory navigation tests and server SPA fallback tests. It covers actual App route authorization, list/filter/pagination/refresh, historical snapshots and exact money, minimal buyer rendering, all forward transitions, terminal restrictions, required confirmation/reasons, duplicate submission prevention, conflicts, ambiguous results, recoverable errors, reason preservation, revoked access, invalid IDs/statuses, stale navigation/account responses, CSRF and English/Hindi. Existing Patient order workflow tests remain part of full regression verification. DOM tests do not establish real-browser or database acceptance.

- [ ] With synthetic local Admin/Patient accounts, refresh both Admin routes directly at mobile/tablet/desktop widths. Verify localized navigation back to inventory and Doctor verification, and preserved Patient navigation.
- [ ] Use keyboard and assistive technology to check action-confirmation focus, labels, validation focus, disabled/pending controls, status/error announcements, cancellation reason preservation and English/Hindi layout.
- [ ] Reproduce competing Admin transitions and Patient/Admin cancellation locally. Confirm conflict refresh, no automatic retry, terminal restrictions and backend-only inventory/entitlement restoration and notifications.
- [ ] Simulate a lost successful action response and a failed detail refresh locally. Verify stale actions disappear and a new action requires explicit confirmation after reviewing server state.
- [ ] Inspect local network requests/responses for minimal buyer fields and historical order snapshots, with no clinical/prescription/allocation requests. Verify logout/account-switch cleanup and unchanged Patient cart state.

## M7 final verification backlog

M7.1 review findings and executable local verification commands are in [M7.1-REVIEW.md](../M7.1-REVIEW.md). The later developer-supplied M7.1 database result is 933 passed with zero skips; current M7.2 agent-run results and pending browser acceptance are recorded below. Final release acceptance remains blocked by SEC-01–SEC-05.

- [x] Developer reports the corrected recurring-availability integration tests passed as part of the approved 933/933 PostgreSQL-backed M7.1 suite, zero skips (start 11:53:02). This is not an agent-run database result. M7.1 uses database-derived +91/+14-day fixtures, positive future/public-visibility preconditions and consistent race clocks; intentional historical/expiry cases remain fixed.
- [ ] Central integration must close the five unresolved release blockers SEC-01 through SEC-05 in [M7.1-REVIEW.md](../M7.1-REVIEW.md): user identity precision, body-parser, Zod, seventeen legacy authenticated mutations without CSRF checks, and remaining dependency compatibility review. Record remediation decisions, integrated commits, security regressions and human review. Marketplace-only testing or handover does not close them; no shared clinical/booking behavior or dependencies have been changed here.
- [ ] Complete the M5.1 browser/keyboard checklist above and the M5.2 checklist; no real-browser, deployment or assistive-technology acceptance is implied by Vitest.
- [ ] Complete M6.1/M6.2 browser, responsive and accessibility checklists with synthetic local accounts, including direct SPA navigation/refresh. Do not equate server fallback tests with browser verification.
- [ ] Verify the documented cross-tab checkout limitations, especially the best-effort localStorage fallback without Web Locks, ambiguous attempts and same-product concurrent cart edits. Backend idempotency remains authoritative per key.
- [ ] Review the production bundle-size warning (chunks over 500 kB) before final performance acceptance; no dependency or bundling redesign is included in M6.2.
- [ ] Coordinate shared integration hotspots: `App.jsx`, headers/navigation, `ProtectedRoute`, API helpers, marketplace messages, `MedicineOrderUI` and server SPA fallback. Re-run combined Patient/Doctor/Admin regressions after final integration.
- [ ] Complete final security and end-to-end checks for sessions, RBAC, CSRF, ownership, clinical privacy, exact money/IDs, stock locking, entitlement release, notifications and order retries using only disposable local `medreach_test`. No deployment verification is implied.

## M7.2 execution record — 29 November 2026

### Subsequent marketplace UI polish and demo catalog

See [M7.2-UI-POLISH.md](../M7.2-UI-POLISH.md) for the research, visual changes, exact product/image inventory, guarded seed command, changed files and current acceptance limits. Historical M7.2 agent verification: server 696 passed / 0 failed / 248 skipped (944 total); client 507 passed / 0 failed / 0 skipped. Both linters/build/diff checks passed. All 13 demo images served over local development and production static middleware; six production SPA HTTP routes passed. These are automated/HTTP results, not browser acceptance.

Developer reports the explicit local seed inserted 13 products and preserved 0. The agent has no database configuration and could not see the generated seed status artifact, so database persistence/repeat execution is not independently verified. The provided pre-polish browser observations are homepage/authenticated navigation/catalog/empty cart/empty history rendering, with zero medicines. Post-polish browser behavior, four-width screenshots and console/network checks remain NOT TESTED pending actual evidence. SEC-01–SEC-05 remain OPEN. Earlier results below are historical checkpoints.

### Approved checkpoint

The developer supplied PostgreSQL verification of the corrected M7.1 checkpoint: 45/45 files and 933/933 server tests passed, zero failures/skips, start time 11:53:02. Previous client result: 493/493 passed; both linters/build passed. This is developer-reported execution, not a database run by this agent. It supersedes the earlier pending database-verification status for the M7.1 corrections in the historical audit above; it does not verify subsequent M7.2 changes.

Two approved commits were created and verified, followed by a clean working tree:

- `c7acc4fb05b7d03c9db426a2b2acf6584f9541b8` — `fix(test): stabilize recurring availability fixtures` (recurring integration test only).
- `d1083dc981da6e81f81a80a99699f4dfb4faab9a` — `fix(marketplace): harden localization and document security findings` (the other five approved files).

SEC-01, SEC-02, SEC-03, SEC-04 and SEC-05 remain **OPEN release blockers** owned by central remediation. No shared auth, dependency, legacy-CSRF or booking correction was made. M7.2 marketplace corrections below remain uncommitted for review.

### Actual acceptance status

The agent terminal has no DATABASE_URL, and no verified running application URL or synthetic authenticated sessions have been supplied. Browser inventory reported `Local browser access is unavailable for this chat`; native Chrome windows are available, so this is not a claim that all computer automation is unavailable. No authenticated browser action, browser screenshot, console inspection or network-panel observation was performed. Integration-test schemas are isolated and cleaned up; successful tests do not establish persistent demonstration accounts, catalog entries, orders or prescriptions.

| Acceptance area | Status | Evidence needed |
| --- | --- | --- |
| Patient login/navigation, search/filter/pagination/detail, OTC/Rx controls, cart persistence/removal/account isolation, preview/order/history/cancellation, stock/entitlement/notifications, English/Hindi | **NOT TESTED in browser** | Verified running local app and synthetic accounts/catalog/clinical records |
| Doctor catalog/manual picker, selling-unit quantities, draft reopen/save, completion/immutability and Patient prescription/cart actions | **NOT TESTED in browser** | Approved synthetic Doctor, assigned consultation in its legitimate workflow window |
| Admin inventory, referenced identity protection, stale-token conflicts, order transitions/reasons/terminal controls/notifications | **NOT TESTED in browser** | Synthetic Admin, catalog and orders |
| Cross-role scenarios A–E from M7.2 request | **NOT TESTED in browser** | Complete persistent synthetic workflow data |
| Desktop/mobile, direct routes/refresh, keyboard/labels/errors/loading/empty states, console/network failures and bilingual rendering | **NOT TESTED in browser** | Real local browser observations at recorded viewport sizes |
| Cart quantity node/focus retention | **Confirmed DOM regression; corrected in code; browser confirmation pending** | See defect M7.2-01 and two automated regressions below |

### Defect M7.2-01 — quantity edits replace the focused cart input

Severity: **Medium**, marketplace usability/accessibility. Source: `client/src/pages/CartPage.jsx`. Reproduction with the actual cart page and provider in jsdom: populate one fictional item at quantity 2, focus its numeric input, change to 1 and then continue typing 10/100/1000. Separately deliver a storage event changing quantity 2 to 5. Expected: the same input remains focused, its value/totals update and invalid stock still blocks checkout. Actual before correction: both regressions failed because the original input was replaced. This confirms a DOM defect, not a completed native keyboard/browser walkthrough.

Root causes: quantity was included in the resource loader identity, clearing rows during each refetch, and the quantity component key included quantity, forcing remounts. The correction loads product/eligibility snapshots by medicine IDs, joins current cart quantities for validation/totals, keeps the input mounted and synchronizes its draft when stored quantity changes. Quantity edits no longer re-fetch unchanged membership. Adding/removing medicine IDs still refreshes data; checkout preview/order validation remains authoritative for live prices, stock and entitlement. No production backend restrictions changed.

Added regressions in `client/src/pages/Purchasing.test.jsx`:

1. Preserve the actual focused input while editing 1 → 10 → 100 → 1000; persist each valid quantity, avoid repeated membership fetches and continue blocking checkout above stock.
2. Preserve input/focus on a storage-event quantity update and show quantity 5 with exact ₹6.25 total.

Both new tests failed before the fix. The complete focused purchasing file passed 47/47 afterward. A first implementation introduced a set-state-in-effect lint warning; that implementation was replaced with guarded draft synchronization during rendering. Final client lint is clean.

### Automated results after correction

| Check | Actual result |
| --- | --- |
| Full server | 685 passed, 0 failed, 248 skipped; 38 passed files, 7 skipped files, 45 total. DATABASE_URL absent; no DB connection. |
| Full client, final code | 495 passed, 0 failed, 0 skipped; 28 files passed. |
| Focused purchasing after initial correction | 47 passed, 0 failed, 0 skipped. Final full client run includes this file. |
| Both linters | Passed; final client run has no lint warnings. |
| Production build | Passed; JS chunk 615.31 kB / 166.80 kB gzip, existing >500 kB warning remains. |
| Git diff checks | Passed. No M7.2 staging/commit. |

Commands used the explicit installed npm.cmd, temporary process PATH, package `test`/`lint`/`build` scripts and Git checks. The deliberate pre-fix targeted run had 2 failures and 45 tests filtered out; those were targeted-filter skips, distinct from the 248 PostgreSQL skips in the full server run. No dependency installation, migration or seed command was executed.

### Safe executable local setup

#### Restart existing data without repeating setup

Startup recovery on 29 November: independent TCP/HTTP probes returned ECONNREFUSED on both 3000 and 5173. No original launch status file was found in the checked temporary directories. The original combined launcher starts neither server until verification/seed/bootstrap stages finish and closes both if a later setup stage fails. There is insufficient evidence to conclude that ending the Codex turn terminated a successfully running process. No process-termination command was issued during recovery.

Use `server/scripts/m72-local-server.js backend|frontend` to restart existing data. This separate entry point performs no migrations, discovery seed, bootstrap, registration or product creation. It checks the branch, binds loopback only, disables Vite env-file loading and verifies HTTP before reporting success. Backend mode additionally validates the exact disposable database target and existing schema. The normal recurring extender runs as in normal application startup. Existing SESSION_SECRET is reused; if absent, a process-local secret is generated and old browser sessions may need login again.

Open persistent terminals with these commands. Run the backend command only from the developer PowerShell session that already contains the approved DATABASE_URL; it is inherited by the child process, never placed in arguments or a credential file:

```powershell
Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -NoExit -Command "& ''C:\Program Files\nodejs\node.exe'' ''E:\MedReach\server\scripts\m72-local-server.js'' backend"'
```

The frontend requires no database credentials:

```powershell
Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -NoExit -Command "& ''C:\Program Files\nodejs\node.exe'' ''E:\MedReach\server\scripts\m72-local-server.js'' frontend"'
```

Leave these windows open. Ctrl+C stops the selected server; closing its window can terminate it. Ending the coding turn is not a shutdown instruction. Do not rerun a command if its port is already served by the intended process. Credential-free runtime status is written to `server/m72-backend-status.json` and `server/m72-frontend-status.json`; these are local runtime artifacts, not files to commit. Raw database errors and credentials are withheld. A status file alone is not proof a process remains alive: check PID/listeners and HTTP too.

Verification from a third PowerShell terminal (no DB connection or secrets required):

```powershell
$m72Health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 5
if ($m72Health.status -ne 'ok') { throw 'Backend health failed.' }
$m72Page = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5173/' -TimeoutSec 5
if ($m72Page.StatusCode -ne 200) { throw 'Frontend HTTP failed.' }
$m72Proxy = Invoke-RestMethod -Uri 'http://127.0.0.1:5173/api/health' -TimeoutSec 5
if ($m72Proxy.status -ne 'ok') { throw 'Frontend API proxy failed.' }
'Backend, frontend and API proxy responded successfully.'
```

During recovery the agent launched the frontend in a persistent PowerShell window and independently observed HTTP 200 with HTML at 5173. Backend restart requires the configured developer session; its final result is recorded after verification. No browser acceptance result follows from these HTTP checks. SEC-01–SEC-05 remain OPEN.

Use only an already approved disposable `127.0.0.1:5432/medreach_test` containing synthetic data. A separate browser database has not been created or approved. If persistent browser fixtures cannot safely coexist with the current database, stop and obtain approval for a separate disposable database. Do not assume test schemas populated public tables.

Run block 1 in the developer's existing PowerShell session with its approved DATABASE_URL already configured. Do not paste credentials into these commands or this chat. The guard deliberately requires explicit port 5432 and rejects URL overrides. It checks only the selected local database; failures are sanitized. It does not read .env.

```powershell
Set-Location -LiteralPath 'E:\MedReach'
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
if ((git branch --show-current).Trim() -ne 'feat/medicine-marketplace') { throw 'Wrong branch.' }
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Configure the approved disposable local database in this session first.' }
try { $m72Target = [uri]$env:DATABASE_URL } catch { throw 'Invalid database configuration.' }
if ($m72Target.Scheme -notin @('postgres','postgresql') -or
    $m72Target.Host -cne '127.0.0.1' -or $m72Target.Port -ne 5432 -or
    $m72Target.AbsolutePath -cne '/medreach_test' -or $m72Target.Query -or $m72Target.Fragment) {
    throw 'Refusing unapproved database target or URL overrides.'
}
Remove-Variable m72Target
if ($env:PGOPTIONS -or $env:PGSERVICE -or $env:PGSERVICEFILE) { throw 'Unexpected PostgreSQL connection overrides.' }
if ($env:DATABASE_SSL -and $env:DATABASE_SSL -ne 'false') { throw 'Expected non-TLS disposable loopback configuration.' }
if ($env:DATABASE_SSL_CA) { throw 'Unexpected local TLS override.' }
$env:NODE_ENV = 'development'
Set-Location -LiteralPath 'E:\MedReach\server'
@'
import pg from 'pg'
import { createDatabaseConfig } from './src/config/database.js'
let client
try {
  client = new pg.Client(createDatabaseConfig(process.env))
  await client.connect()
  const target = (await client.query("SELECT current_database() = 'medreach_test' AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 5432 AS approved")).rows[0]
  if (!target.approved) throw new Error('Unapproved target')
  const tables = ['users','user_sessions','doctor_profiles','patient_profiles','doctor_verifications','appointments','consultations','medicines','medicine_orders','medicine_order_items','medicine_prescription_allocations']
  const missing = []
  for (const table of tables) {
    const row = (await client.query('SELECT to_regclass($1) IS NOT NULL AS present', ['public.' + table])).rows[0]
    if (!row.present) missing.push(table)
  }
  if (missing.length) { console.log(JSON.stringify({missingPublicTables: missing})); throw new Error('Schema prerequisites missing') }
  console.log('Verified approved local database and required public tables. No account or clinical values printed.')
} catch {
  console.error('Local prerequisite check failed; connection details withheld. Stop before startup.')
  process.exitCode = 1
} finally { if (client) await client.end().catch(() => {}) }
'@ | & 'C:\Program Files\nodejs\node.exe' --input-type=module
if ($LASTEXITCODE -ne 0) { throw 'Resolve local schema/connectivity prerequisites before continuing.' }
```

If public tables are missing, do not improvise schema SQL or use a test-schema migration history as proof. The existing entry point is `server/scripts/migrate.js up`; the normal npm migrate:up wrapper loads .env, so under this task's no-.env rule use the same script directly **only after reviewing/approving the pending local migration plan**:

```powershell
# Same guarded session, E:\MedReach\server; run only after local migration review.
& 'C:\Program Files\nodejs\node.exe' scripts/migrate.js up
if ($LASTEXITCODE -ne 0) { throw 'Local migration failed.' }
```

Effects: ordered pending migrations target public, with migration locking, order checks and a single transaction. They establish auth/session, discovery/availability, appointment/clinical, verification and marketplace structures; some also backfill verification/search aliases. There are eleven current migration files. The verification migration is forward-only; never use blanket rollback as recovery. Failed batches roll back; after a committed change use a reviewed forward fix or approved disposable-database recreation. No migration was executed in M7.2. Re-run block 1 after approved preparation.

The discovery seed is optional and has **non-login hashes** for seeded accounts. It does not create medicine products or completed prescriptions. If approved synthetic specializations/discovery fixtures are needed, its existing entry point can be run from this same guarded server directory without an env-file flag:

```powershell
# Optional synthetic discovery seed; inspect its effects before executing.
& 'C:\Program Files\nodejs\node.exe' scripts/seed-public-discovery.js
if ($LASTEXITCODE -ne 0) { throw 'Local discovery seed failed.' }
```

Register new fictional Patients and a Doctor through the application. Use existing approved synthetic Admin access, or explicitly create a new fictional Admin using the existing insert-only bootstrap. It does not promote or overwrite accounts. The following keeps its password out of command history, files and output; choose 12–128 characters when prompted. It uses the same already-guarded server session:

```powershell
$m72SecurePassword = Read-Host 'New fictional Admin password (12-128 characters)' -AsSecureString
$m72PasswordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($m72SecurePassword)
try {
    $m72AdminInput = @{
        fullName = 'M72 Fictional Admin'
        email = 'm72.admin@example.test'
        password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($m72PasswordPointer)
    }
    $m72AdminInput | ConvertTo-Json -Compress | & 'C:\Program Files\nodejs\node.exe' scripts/bootstrap-admin.js --confirm-create-admin
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic Admin creation failed; no account promotion attempted.' }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($m72PasswordPointer)
    Remove-Variable m72AdminInput,m72SecurePassword,m72PasswordPointer -ErrorAction SilentlyContinue
}
```

Start the backend only after all prerequisites pass. Standard server dev/start scripts load .env and the server entry point binds all interfaces. For this local acceptance task, the following in-memory launch uses existing app/job factories, injected environment and loopback binding; it does not change repository configuration or business behavior. The normal recurring extender runs at startup and may materialize availability in this disposable database. Keep the terminal open; Ctrl+C stops it. A temporary random SESSION_SECRET is generated only if absent; restarting with a different secret invalidates old browser sessions.

```powershell
# Same guarded E:\MedReach\server session.
if ([string]::IsNullOrWhiteSpace($env:SESSION_SECRET)) {
    $env:SESSION_SECRET = & 'C:\Program Files\nodejs\node.exe' -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
}
if ($env:SESSION_SECRET.Length -lt 32) { throw 'SESSION_SECRET must contain at least 32 characters.' }
@'
import { createApp } from './src/app.js'
import { startRecurringAvailabilityExtender } from './src/jobs/recurring-availability-extender.job.js'
import { closePool } from './src/db/pool.js'
let job
const server = createApp().listen(3000, '127.0.0.1', () => {
  console.log('Local acceptance API ready at http://127.0.0.1:3000')
  job = startRecurringAvailabilityExtender()
})
process.on('SIGINT', () => {
  job?.stop()
  server.close(async () => { await closePool(); process.exit(0) })
})
'@ | & 'C:\Program Files\nodejs\node.exe' --input-type=module
```

In a second PowerShell window, start Vite through its declared npm script. Refuse any client development .env file before Vite can read it. No database URL is needed in this second terminal; Vite's existing proxy sends /api to the loopback API.

```powershell
Set-Location -LiteralPath 'E:\MedReach'
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
foreach ($m72EnvFile in @('.env','.env.local','.env.development','.env.development.local')) {
    if (Test-Path -LiteralPath (Join-Path 'E:\MedReach\client' $m72EnvFile)) {
        throw 'Client env file present; stop for an approved environment-free launch. Contents were not read.'
    }
}
& 'C:\Program Files\nodejs\npm.cmd' --prefix client run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open `http://127.0.0.1:5173`. Do not expose either port externally. This is a development browser session; production SPA/session behavior still requires separate approved local verification. No app was started by the agent and no separate database was created.

### Numbered manual walkthrough and observations to collect

Use only fictional accounts/clinical text and clearly simulated products. Record browser/version, viewport, role, non-secret fixture IDs, exact steps, observed outcome, console/network errors and a synthetic-only screenshot for each scenario. Never record cookies, tokens, passwords, connection strings or real clinical information.

1. **Prepare roles/data:** register fictional Patient A, Patient B and Doctor; approve the Doctor through the real Admin verification UI. Create at least one clearly simulated OTC product and one Rx-only product in Admin inventory, with stock 10 and an exact test price. Create enough products to exercise pagination. Seed accounts cannot be assumed to log in. Record created IDs.
2. **Patient discovery:** log in as A; follow marketplace navigation, search English/Hindi names, filter category/classification/stock, paginate, open detail and refresh its URL. Switch language and check badges, simulation notice, names, missing-image fallback and unavailable medicine behavior.
3. **Cart/keyboard:** add OTC quantity 2; use only keyboard to select/edit 1, 10 and an excessive quantity. Verify focus remains on the same editor, stock errors block checkout, totals update, removal works and refresh preserves remaining items. Use a second tab to change quantity and verify synchronization. Browser focus acceptance is still pending despite the DOM regression passing.
4. **Scenario A:** restore a valid quantity, review checkout, place one simulated order and record the returned order ID. Check history/detail and Admin stock reduction. As Admin, confirm → process → ship → deliver; verify Patient timeline/notifications after each supported event. Terminal-state actions must be unavailable/rejected.
5. **Price/conflict cases:** hold an old preview while Admin changes price; require fresh preview/reconfirmation before ordering. Open inventory in two tabs, save one edit and submit the other with its stale token; verify conflict/review behavior. Confirm referenced product identity fields cannot be changed while permitted stock/price fields still can.
6. **Doctor and Scenario B:** create real availability and book a synthetic appointment; use normal ready/open/begin actions within existing lifecycle time windows. Do not change clocks, SQL state or booking rules to bypass them. Save/reopen a draft with manual and catalog entries and explicit selling-unit authorization. Complete it; verify immutability, Patient A visibility, B denial, individual and bulk eligible cart additions, purchase and reduced entitlement. Record the appointment, prescription and order IDs. If the legitimate time window is unavailable, mark this scenario NOT TESTED.
7. **Scenario C:** place a cancellable OTC/Rx order; cancel as the eligible Patient or Admin (Admin reason required). Verify exact inventory and entitlement restoration and notifications. Repeat/reload/conflict attempts must not restore twice. Record before/after values through app responses/UI, without modifying DB state.
8. **Scenario D:** try more than available stock/entitlement, including an Admin change after preview. Verify authoritative rejection, cart preservation and no partial order, stock or entitlement mutation. Exercise network interruption/ambiguous responses using browser developer tools; retry with the same attempt and check history for duplicates.
9. **Scenario E:** switch A → B → A and repeat with two tabs/slow requests. Confirm account-specific carts, orders, prescriptions and retry markers stay isolated and old responses cannot overwrite the new account view.
10. **Quality:** repeat key pages at desktop/tablet/mobile widths, check overflow, labels, visible keyboard focus, error/status feedback, loading/empty states, all navigation links and direct refresh. Inspect console/network failures and repeat in Hindi. Record production SPA behavior separately from Vite fallback.

Return actual observations per numbered step as PASS / FAIL / NOT TESTED, with expected versus actual behavior for failures. No manual scenario is approved by the automated results alone. After corrections, rerun the full server suite using the existing guarded commands in M7.1-REVIEW.md using the current handover gates; historical M7.2 counts were 933 server / 495 client. Re-run both linters/build/diff checks. Stop for human review before M7.3; no M7.2 commit is approved.

## Automatic prescription-to-cart synchronization verification

**M7.3A supersedes the counts below:** full server 722 passed, 253 skipped, 0 failed (975 total); full client 612 passed, zero failures/skips. Both linters and production build passed. See [M7.3A-DEFECT-REMEDIATION.md](../M7.3A-DEFECT-REMEDIATION.md) for guarded manual commands, reproduced failures and recovery limits. The current checkout cannot be unlocked by acknowledging history after reload; preserve its pending marker until authoritative operator reconciliation. Test clock skew against validated API time and monotonic elapsed time, shared-cookie Patient mismatch, and uncertain retry followed by authentication/CSRF failures. Browser acceptance is NOT TESTED and SEC-01–SEC-05 remain OPEN.

The latest automatic prescription synchronization run supersedes the older counts above for this working tree: server **713 passed, 253 skipped, 0 failed (966 total)**; client **553 passed, 0 skipped, 0 failed**. Both linters, production build and Git whitespace checks passed. Build retains the JavaScript chunk-size warning. The agent terminal had no DATABASE_URL; no database was connected to, and the new five PostgreSQL synchronization cases remain unexecuted (13 tests total in the checkout integration file). Do not treat the skipped tests as passed.

See [PRESCRIPTION-CART-SYNC.md](../PRESCRIPTION-CART-SYNC.md) for the feature contract, complete changed-file list, locking/storage limits, actual results, guarded executable PowerShell verification commands and backend restart instructions. No migration, reseeding or account creation is required to load this feature. Browser acceptance for Doctor completion → automatic Patient cart → optional checkout remains **NOT TESTED**; earlier browser tool safety restrictions were not bypassed. SEC-01–SEC-05 remain OPEN release blockers. Local manual shopping remains available if Web Locks are unsupported; automation fails closed.
## Manual browser and external-service checks

Vitest tests are not end-to-end browser tests. No Playwright, Cypress, or browser E2E script is defined in the package manifests. Manual checks should use a local or explicitly approved non-production environment and fictitious accounts/data. Depending on the change, check registration/login, role-protected pages, doctor verification, discovery and slots, booking lifecycle, availability, notifications, consultation records, and video with configured JaaS credentials.

Do not report a manual check as passed unless it was performed. Live Render/Neon deployment, production database state, and live JaaS calls remain unverified by this document. Historical doctor-verification validation notes are in [doctor-verification.md](../doctor-verification.md); they are historical records, not results of this task.
