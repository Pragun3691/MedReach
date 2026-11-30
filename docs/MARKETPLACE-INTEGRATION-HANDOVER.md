# Marketplace integration handover — M7.3B/C

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

Current medicine-payment implementation and verification: [Marketplace Razorpay Test Mode integration](MARKETPLACE-PAYMENT-INTEGRATION.md). Earlier simulation-only/proposed-payment statements below describe their original checkpoint. Required appointment payment enforcement and all production/provider restrictions remain in force.

The later `integrate/medreach-final` takeover, security remediation, host database recovery and verification results are recorded in [CENTRAL-INTEGRATION-VERIFICATION.md](CENTRAL-INTEGRATION-VERIFICATION.md). This handover remains historical feature-branch evidence, including earlier security findings and file inventories.

## M7.4 approved local source checkpoint — 29 November 2026

This section supersedes earlier instructions prohibiting local staging/commits and earlier outstanding-file counts as current status. Those sections remain historical review evidence. The developer explicitly authorized local commits for all 74 reviewed candidates, excluding the two runtime status files. No push, merge, rebase, deployment, dependency change or database operation is authorized or performed in M7.4.

Starting branch: feat/medicine-marketplace. Starting HEAD: d1083dc981da6e81f81a80a99699f4dfb4faab9a. All 76 outstanding paths were inventoried, read and checked for credential-like literals, personal paths, generated outputs and scope. No confirmed credential/personal configuration was found; flagged test values are synthetic CSRF fixtures. No .env file was read. Documentation Windows paths are developer-adaptable command examples, not application configuration. No package manifest, lockfile or migration changed. Source and test contents/assertions were preserved exactly; only this documentation receives checkpoint notes.

| Local commit | Scope | Paths |
| --- | --- | ---: |
| 41fb4610b754b56f4b7af194c6933ad8195f1e24 | UI/navigation polish, fictional catalog and thirteen original packaging assets; shared localization vocabulary and image helper | 32 |
| 3b566ecba046a7c46c814916e5fce45f5c928dcd | Automatic prescription synchronization, atomic cart history, server time/identity checks and tightly coupled cart/checkout recovery protections | 23 |
| 1e1865a4a7c5091ff84920276617cf22061d2be0 | Image contract alignment and checkout/ownership/retry regression coverage, including shared fixture ownership restoration | 6 |
| chore(marketplace): add guarded local utilities and integration handover | Three explicit local utilities, mocked seed tests and nine documentation files; resulting hash is returned in the M7.4 completion report | 13 |

The grouping follows dependency boundaries rather than reconstructing previous development stages. Synchronization vocabulary is included with the shared localization import; synchronization and async cart/checkout consumers remain together. Final verification applies to the combined tree, not a claim that every intermediate commit was independently retested.

Marketplace migration: **server/migrations/1790600000000_create-medicine-marketplace-schema.js** (already committed before M7.4, unchanged here). Preserve ordered migration history; no migration was executed during checkpoint preparation.

server/m72-backend-status.json and server/m72-frontend-status.json are preserved locally and excluded from every commit. Do not add them with a blanket git add command. The intended final state is no staged/unstaged tracked changes and only these two untracked runtime artifacts. The seed/status/temp outputs discussed below must likewise stay outside any later checkpoint.

Verification evidence remains developer-confirmed 975/975 unique server tests, 612/612 client tests, both linters/build passed, and the documented basic Patient purchase/browser observations. No suites were rerun merely to organize unchanged source into commits. Every staged diff and resulting commit receives whitespace/file-manifest checks; final content hashes are compared with the starting inventory. The known large-chunk build warning remains documented. No additional manual browser scenario is marked passed.

The source checkpoint is suitable for push-approval review and central integration handover, not production acceptance. Remaining manual browser scenarios belong to the central integration owner. SEC-01–SEC-05, shared session identity, authoritative checkout reconciliation and clinical modal accessibility remain **OPEN**. No push is performed; request separate approval after reviewing the final hashes/status.

## Historical M7.3 review and verification record

Date: 29 November 2026. Repository: E:\MedReach. Branch: feat/medicine-marketplace. HEAD: d1083dc981da6e81f81a80a99699f4dfb4faab9a. Feature development remains frozen. This update changes documentation only; all implementation, tests, assets and utilities present at the start were preserved. No staging, deletion, commit, dependency/migration change, database connection, restart or deployment was performed.

Final inspection: 40 modified tracked files and 36 untracked files, zero staged files. Content hashes confirm all 67 starting non-documentation paths are unchanged. All local Markdown links in outstanding documentation resolve; all five PowerShell blocks in this handover parse without syntax errors (not execution verification). Git whitespace checks passed. Changes in this task are the eight existing documents discussed below plus this new handover.

## Evidence and acceptance boundary

### Final implementation confirmation for feature-branch handover — 29 November 2026

Actual source and associated test assertions were re-inspected before this confirmation. The requested marketplace workflows are implemented within the documented simulation/MVP boundaries. This is not an unconditional claim of fully secure shared account isolation, universal duplicate suppression, complete recovery after losing a retry payload, or completed responsive/browser acceptance. No new marketplace-specific missing workflow was identified in this inspection. Existing shared release blockers remain genuine and unresolved. The team leader will perform remaining manual acceptance during central integration; no commit/push/merge/deployment approval is implied.

Developer-supplied final automation: **975/975 unique server tests**, **612/612 client tests**, both linters and production build passed. The server union excludes nine repeated tests between the two passes; focused checkout's 13 are included, not additional. Earlier agent runs with skipped database tests remain historical records, not replacement results. No suites were rerun in this final confirmation and no database was connected to.

#### Feature-to-source/test confirmation

Paths below are repository-relative. Coverage entries overlap; do not sum these per-feature counts as unique test totals. Database suite execution is developer-reported; prior agent API/component results are recorded in TESTING.md.

| Feature | Implementation status and actual source | Automated coverage inspected | Known limitations | Manual browser status |
| --- | --- | --- | --- | --- |
| Admin medicine creation/editing/activation/inventory | Implemented. client/src/pages/AdminMedicinesPage.jsx, components/AdminMedicineForm.jsx, lib/admin-medicine.js; server/src/routes/medicine.routes.js, services/medicine.service.js, data-access/medicine.repository.js, validation/marketplace.schemas.js. Creation, strict edits, activation/deactivation, stock, reference protection, exact prices and microsecond optimistic tokens are wired end to end. | server/test/medicine-api.test.js (24), medicine-catalog.integration.test.js (10); client/src/pages/AdminMedicinesPage.test.jsx (31), lib/admin-medicine.test.js (35). Includes stale/same-token competition, referenced identity, duplicate activation and preserving newer stock on price-only retry. | No delete/upload; deactivation replaces deletion. Referenced identity is intentionally immutable; inventory conflict lookup scans listing pages. Unsupported old image paths require explicit correction. | Admin creation/edit/activation/stock/conflicts remain pending; developer catalog population is not evidence that every Admin UI operation was exercised. |
| Admin order management | Implemented. client/src/pages/AdminMedicineOrdersPage.jsx and AdminMedicineOrderDetailPage.jsx, components/AdminOrderUI.jsx; server/src/routes/order-management.routes.js, controllers/order-management.controller.js, data-access/order-management.repository.js. Filtered history, snapshots, minimal buyer details and explicit confirmed actions are connected. | server/test/order-management-api.test.js (20), order-management.integration.test.js (25); client/src/pages/AdminMedicineOrders.test.jsx (58). | Simulation only; list supports status/pagination, not an invented buyer search or payment management. Ambiguous actions require refreshing authoritative state. | Full Admin workflow pending. |
| Placed → Confirmed → Processing → Shipped → Delivered | Implemented. server/src/data-access/order-management.repository.js nextStatus/locked transition; client/src/lib/medicine-order.js and AdminMedicineOrderDetailPage.jsx; components/MedicineOrderUI.jsx timeline. Only immediate forward steps are allowed. | order-management.integration.test.js covers each transition, timestamps, duplicate/reverse/skipped/terminal rejection; AdminMedicineOrders.test.jsx covers offered actions and confirmations. | Delivered/cancelled are terminal; rendering a timeline does not prove all transitions were performed. No real delivery operation. | Order #1 detail/timeline rendering passed per developer. Actual Admin progression through all four transitions remains pending. |
| Patient/Admin cancellation, stock and entitlement restoration | Implemented. server/src/data-access/order-management.repository.js locks owner/order/medicines/prescriptions/allocations, restores stock once, releases unreleased allocations and commits notification atomically. client/src/pages/MedicineOrderDetailPage.jsx and AdminMedicineOrderDetailPage.jsx supply confirmation/reason flows. | order-management.integration.test.js covers Patient/Admin state restrictions, inactive inventory, expiry after release, repeated/concurrent cancellation, checkout/Admin races, overflow and rollback; client Purchasing.test.jsx / AdminMedicineOrders.test.jsx cover UI controls/conflicts. | Patient: placed only. Admin: placed/confirmed/processing, nonblank reason. Restoration never extends prescription expiry; integer overflow rejects the transaction. Cancellation is not a payment refund. | Patient and Admin cancellation plus visible stock/Rx restoration and races remain pending. |
| Order status notifications | Implemented for the approved event contract. order-management.repository.js notify; client/src/pages/NotificationsPage.jsx and i18n marketplace messages. Safe owning-Patient links and localized semantic titles/descriptions are present. | order-management.integration.test.js asserts exactly the required events, recipient, safe links, duplicate prevention and rollback; client/src/pages/NotificationsPage.test.jsx (10). | Confirmed/shipped/delivered/cancelled events only. Placement and processing deliberately have no event. In-app only; no email/SMS. Legacy mark-read CSRF is still SEC-04. | Notification delivery/display/read/linking in browser remains pending. |
| Doctor catalog-linked prescriptions | Implemented. client/src/components/PrescriptionMedicineEditor.jsx / ClinicalWorkspace.jsx; server/src/validation/appointment.schemas.js and data-access/appointment.repository.js saveClinicalDraft. Explicit catalog IDs and selling-unit authorization coexist with manual entries; completed records are immutable. | server/test/clinical-catalog-api.test.js (4), clinical-catalog.integration.test.js (7); client/src/components/PrescriptionMarketplace.test.jsx (46), ClinicalWorkspace.test.jsx (6). Includes foreign Doctor/Admin denial, save/finish/deactivation races and stable completed IDs. | Manual names never infer a catalog match. Inactive links require replacement/manual handling. Shared bigint ownership and modal accessibility remain open central issues. | Normal Doctor picker → draft save/reopen → completed Patient record remains pending. |
| Automatic prescription-to-cart synchronization | Implemented. server/src/services/checkout.service.js prescriptionSync, data-access/checkout.repository.js syncCandidates; client/src/components/PrescriptionAutoSync.jsx, context/MarketplaceCartProvider.jsx, lib/prescription-sync.js and server-time.js. Patient triggers, bounded pages, identity/time checks, locks and atomic markers are wired. | server/test/prescription-sync-api.test.js (20), checkout.integration.test.js (13, five sync scenarios); client/src/components/PrescriptionAutoSync.test.jsx (32), lib/prescription-sync.test.js (29), server-time.test.js (8). | Browser-specific markers; clearing storage/changing device may suggest again. Web Locks required for automation; 5,000 processed-item/scan bounds and corrupt history fail closed. No stock reservation, allocation consumption or automatic order. | Real Doctor completion → Patient return → automatic cart, repeat/refresh/remove/clear/purchase opt-out and native two-tab behavior remain pending. |
| Prescription eligibility, expiry and quantities | Implemented. checkout.repository.js snapshot, checkout.service.js eligibility/preview, medicine-order.repository.js placement recheck, checkout.schemas.js; client PrescriptionShopping.jsx / lib/prescription-cart.js. Exact medicine ownership, item/scoped/aggregate remainder and exclusive 720-hour expiry are enforced. | checkout.integration.test.js covers microseconds, FIFO, foreign/draft/manual/expired/exhausted records, release and preview immutability; medicine-order.integration.test.js (22) covers authoritative placement and rollback; PrescriptionMarketplace.test.jsx / prescription-cart.test.js (14). | Cart/preview are advisory. Placement rechecks after locks using the database clock. Maximum 50 unique items / 1,000 selling units per item; OTC purchasing does not consume Rx allocations. | OTC basic preview/purchase passed per developer. Rx entitlement/expiry/quantity failure and restoration browser cases remain pending. |
| Duplicate cart additions and orders | Implemented within explicit scopes. lib/marketplace-cart.js merges one line per medicine; prescription-sync.js / MarketplaceCartProvider preserve processed markers and lock writes; CheckoutPage.jsx / checkout-attempt.js retain frozen requests; server medicine-order.service.js / repository hash and patient-scoped key guard placement. | prescription-sync.test.js / PrescriptionAutoSync.test.jsx cover repeated triggers, concurrent tabs and no refill after remove/clear/consume; Purchasing.test.jsx (56) covers repeated/failed retries/account changes; medicine-order.integration.test.js covers same-key concurrency and changed-payload conflicts. | Intentional manual additions may increase quantity. No cross-device exactly-once auto-sync or semantic duplicate detection across new keys. Checkout without Web Locks is best effort across tabs. Lost retry payload keeps a blocking marker; no authoritative recovery endpoint exists. | Basic single order #1 passed. Lost response/401/403/CSRF recovery, competing tabs, reload fail-closed and no-refill browser scenarios remain pending. |
| Patient account isolation | Marketplace containment implemented; shared guarantee remains blocked. MarketplaceCartProvider account key/remount, PrescriptionAutoSync response identity, checked X-Marketplace-Patient on sync/preview/placement and owned SQL queries. | MarketplaceCartProvider.test.jsx (18), PrescriptionAutoSync.test.jsx, Purchasing.test.jsx, checkout/order/clinical API and integration ownership cases. Includes mismatched response pages and locked-write checks. | SEC-01 bigint auth and shared-cookie stale AuthProvider coordination remain OPEN. Optional headers do not protect old clients/all shared requests or repair an already wrong authenticated identity. Cannot claim unconditional complete account isolation. | Real Patient A→B→A across tabs/cookies and in-flight requests remains pending. Basic one-account cart/order success does not close it. |
| English/Hindi localization | Marketplace controls/messages implemented. client/src/i18n/marketplace-messages.js plus purchasing, Admin, prescription shopping/sync and polish dictionaries; useMarketplace.js and notification mapping. | marketplace-messages.test.js (5) checks key parity/fallback/interpolation; Admin/purchasing/prescription/notification component tests exercise localized states. | Missing optional translated product content falls back to English. Legacy surrounding clinical text is not wholly translated by this marketplace work. Layout/readability in both languages still needs human verification. | Full English/Hindi marketplace workflows remain pending; no language acceptance was supplied with the basic browser results. |
| Responsive marketplace interfaces | Responsive implementation present. client/src/marketplace.css (1100/800/480 breakpoints), MarketplaceUI.jsx, catalog/detail/cart/checkout/order/Admin pages and shared navigation. Stable cart input keys, focus styles, labels and status/error roles exist. | Marketplace.test.jsx (25), Purchasing.test.jsx, MarketplaceNavigation.test.jsx (9), PublicHeader.test.jsx (13), Admin page tests and production CSS build cover behavior/structure. They do not measure all browser widths or accessibility. | No full responsive/assistive-technology certification. Shared clinical completion modal focus containment/restoration remains open. Bundle-size warning persists. | Basic local rendering passed per developer; 1440/1024/768/390, keyboard-only, focus/caret, overflow and assistive checks remain pending. |

#### Developer browser evidence accepted for this handover

The developer reports: demo catalog populated with thirteen medicines including twelve active; images/prices render; basic Patient cart and checkout preview work; simulated order #1 was explicitly placed for one MellowMint Demo bottle at ₹64; order details and lifecycle timeline render correctly. Record these as **PASS — developer verified, local simulation**, not agent browser execution. No credential, cookie or real payment evidence is recorded. The order observation does not prove database stock decrements, Rx consumption, cancellations, notifications or later lifecycle transitions; those need their own acceptance evidence.

The previous empty-catalog investigation is superseded as a reported functional blocker by this successful population/rendering result. No reseed or database investigation is needed solely to repeat that observation. Exact historical seed provenance/backend SQL destination was not independently inspected by the agent; this does not invalidate the developer's reported successful local workflow.

#### Final Git file review — prepared, not staged

Current review inventory remains 76 outstanding paths: 40 modified tracked files and 36 untracked files, zero staged. The complete per-path classification later in this document remains applicable. Exclude server/m72-backend-status.json and server/m72-frontend-status.json from the eventual source checkpoint; that leaves **74 candidate source/test/documentation/asset/utility paths**, subject to explicit human scope approval. No exclusion/staging/deletion was performed. If a seed-status JSON or temp report appears later, exclude it too and recalculate the manifest.

The final scoped credential scan read every outstanding non-.env file and emitted no candidate values. Matches were synthetic mocked CSRF constants in three API test files; no confirmed real credential/private key was found. No .env, browser cookie, process environment secret or full-history secret scan was read/performed. client/dist and dependency directories remain ignored; no generated build artifact is among candidate paths. Package manifests/lockfiles and migration files have no outstanding changes. Utilities remain explicit local-only tools with the documented side effects; do not run the one-time setup utility as a restart step.

#### Checklist for human approval and central integration

- [x] Branch/HEAD verified; source/test implementations inspected; all existing work preserved.
- [x] Developer final automation recorded: 975 unique server / 612 client passes; both linters/build passed; no overlapping count inflation.
- [x] Six basic developer browser observations above recorded with their limited scope.
- [x] Candidate manifest classified; two current runtime artifacts recommended for exclusion; scoped credential/build-artifact and Git whitespace reviews completed.
- [ ] Human reviews the complete accumulated diff, 74 proposed candidate paths and utility inclusion; approves the eventual checkpoint/push explicitly. No git add/commit/push is authorized now.
- [ ] Central owners acknowledge SEC-01–SEC-05, cross-tab session identity, lost-payload reconciliation, HTTP-test session isolation and clinical modal accessibility. Keep these OPEN with owner/closure criteria; no handover closes them.
- [ ] Team leader executes the pending browser scenarios from each matrix row during central integration, including full Admin transitions, both cancellation/restoration paths, Doctor→Patient/Rx auto-sync, entitlement failures, notifications, retries and cross-account/tab isolation.
- [ ] Team leader records English/Hindi and responsive/keyboard/assistive checks with expected/actual outcomes; marks unavailable clinical time windows NOT TESTED rather than bypassing lifecycle rules.
- [ ] Re-run combined tests/lint/build after actual teammate integration changes and preserve exact money/IDs, CSRF, immutable records, stock/allocation lock order, API identity/time contracts and fail-closed checkout recovery.
- [ ] Confirm migration history/ordering through the authorized integration owner before any separately approved application migration; no deployment state is inferred here.
- [ ] Obtain separate release/security approval after blockers and required manual acceptance close. No real payment/dispensing/delivery is part of this branch; Razorpay remains a future central-owner project.

Disposition: the implementation is ready for **human feature-branch handover review with the explicit limitations above**. No additional confirmed marketplace code defect requiring a new correction was found in this inspection. Secure shared isolation and robust lost-payload recovery are not falsely declared complete; the documented shared blockers and remaining browser acceptance prevent an unconditional release-ready statement. Stop for approval; no source edits, staging, commit, push, merge or deployment in this confirmation.

#### Historical verification records (superseded where noted above)

Subsequent developer verification on 29 November 2026, after the checkout fixture ownership correction: focused checkout 13/13 passed at 19:33:52; complete twelve-file PostgreSQL pass 262/262 passed at 19:33:54. With the agent's 722 database-independent passes and nine overlaps excluded, the developer reports 975/975 unique server coverage; previous client coverage remains 612/612. These are developer-run database results, not an independent agent SQL connection or raw-report inspection. They resolve the earlier pending database-verification gate for that corrected source state; older agent skip tables remain historical. The earlier browser report confirmed local redesigned rendering but an empty catalog; that observation is superseded by the successful developer browser results above, without implying full marketplace acceptance. TESTING.md records current runtime checks and guarded conditional seeding; current public demo counts and actual backend SQL destination remain unverified by the agent. SEC-01–SEC-05 remain OPEN.

M7.3D correction (29 November 2026): the executed JSON test report identifies **twelve**, not eleven, database-backed files. The earlier inventory omitted recurring-availability-migration.test.js and its 16 PostgreSQL assertions. The inventory and command below are corrected. All twelve files contain 262 tests: 253 database cases plus nine SQL/unit cases already passed in the database-independent run. A successful complete second pass therefore gives 722 + 262 - 9 = 975 unique server tests, not 984. At the earlier agent-only M7.3D execution, 253 database cases remained unverified because the agent terminal had no DATABASE_URL; the subsequent developer pass above resolves that execution gap; see TESTING.md for actual evidence and guarded two-pass JSON reconciliation commands.

Historical agent-executed evidence is M7.3A on 29 November 2026: server 722 passed / 0 failed / 253 skipped (975 total; 47 files), client 612 passed / 0 failed / 0 skipped (33 files); both linters, production build and whitespace checks passed. The build retains its >500 kB JavaScript chunk warning. Earlier M7.1/M7.2/synchronization results remain dated historical evidence in their respective reports. The developer-reported 933/933 M7.1 database result and 13-insert demo seed do not verify the current 975-test working tree. No suite was rerun in this documentation task. Browser acceptance and production readiness are not established.

## Shared-owner action register

All five security issues remain **OPEN release blockers**. Suggested owners below are responsibilities, not confirmed assignments or recipient acknowledgment. No external message has been sent.

| ID / area | Completed marketplace protection | Unresolved central work and closure evidence |
| --- | --- | --- |
| SEC-01 — bigint identity | Medicine/order/prescription IDs use exact decimal strings; current cart guards reject unsafe numeric identities. | Shared auth maps user IDs through Number and clinical/appointment comparisons also lose precision. Auth owner must coordinate canonical string IDs across repositories, sessions, serialization, ownership and frontend account keys. Reject unsafe legacy numeric sessions; normalize safe legacy numbers only. Verify adjacent bigint IDs above MAX_SAFE_INTEGER cannot select another Patient/Doctor/Admin, including login, disabled users, clinical ownership and storage. A mapper-only change is insufficient. |
| SEC-02 — reported body-parser DoS | Marketplace body schemas are bounded; this does not repair the parser. | Runtime dependency owner must review the historical GHSA-27r3-jxmh-p828 finding and installed 2.3.0, verify current advisory/compatible patch (prior recommendation 2.4.0), then update resolution in an approved change. Test malformed/compressed-body process survival and parser error contracts. An optional inflation-disabled mitigation needs explicit compatibility review. No crashing request or dependency update was performed here. |
| SEC-03 — reported Zod DoS | Marketplace arrays/strings and clinical quantities have limits. | Validation/dependency owner must recheck historical GHSA-mrhx-c7xc-m3w5, installed 4.5.4 and prior 4.6.6 recommendation. Verify strict schemas, refinements, exact IDs/money, invalid collection resource behavior and recurring weekday bounds after an approved compatible patch. Limits alone do not close the finding. |
| SEC-04 — seventeen legacy mutations | Marketplace mutations and clinical draft/finish enforce session-bound CSRF. | Shared API/frontend owners must pair route protection with all callers for the seventeen endpoints listed in M7.1-REVIEW.md, including availability, appointments, notification-read and logout. Test missing/forged/malformed/stale/cross-session tokens, valid workflows, ownership and abort behavior. Assess login/register origin policy separately. SameSite=Lax and JSON preflight are mitigations, not closure. |
| SEC-05 — other advisories | No forced fixes or unreviewed lockfile churn. | Tooling/migration owner must refresh the historical audit, classify runtime versus tooling reachability and review each compatible patch. Migration glob/minimatch constraints must not be bypassed with forced majors or a migration-tool downgrade. Record decisions, integrated commits and regression evidence. Never use npm audit fix --force. |
| Cross-tab session identity | M7.3A response patientId checks, locked-write recheck and current UI Patient headers contain synchronization/preview/placement mismatch. | Auth owner must coordinate tab/session-generation changes, stale requests, auth refresh and all other account-sensitive views. A shared cookie can change while another tab keeps old React state. Test A→B→A in separate tabs during pagination, cart operations, requests and recovery. Optional headers do not retrofit older clients or every shared workflow; a response string cannot repair SEC-01's already incorrect identity lookup. |
| Clinical completion modal | Existing role/lifecycle authorization and completed immutability remain. | Clinical UI owner must implement initial focus, focus containment, Escape behavior and focus restoration for ClinicalWorkspace's aria-modal dialog; check background interaction, screen reader announcements and pending actions. No shared modal code was edited. |
| Checkout recovery | Uncertainty is latched across later 401/403/CSRF errors, with frozen key/payload and original Patient fence; manual history acknowledgment no longer clears the marker. | Marketplace/shared API owner must design authoritative reconciliation after payload loss. A paginated history absence or unlocked key lookup cannot exclude a delayed original commit. Verify transaction/lock semantics, ownership, idempotency and exactly-once cart consumption before introducing any recovery endpoint. No endpoint/tool is currently provided to unlock these attempts safely. |
| HTTP test session isolation | Database-backed business fixtures use per-suite schemas. | Test/auth owner must inject isolated/in-memory session stores in default-store HTTP tests before claiming a full configured suite preserves public browser sessions. See the two-pass commands below. No test source was changed in this task. |

The existing CSRF/session mechanism uses HttpOnly, SameSite=Lax and production Secure cookies, with PostgreSQL sessions. No global Origin/Referer enforcement was established by the source audit. Actual deployed origin/proxy exposure remains unknown. Central security closure requires an assigned owner, reviewed remediation commit, verification summaries and human approval for each issue; marketplace testing or branch handover alone closes none.

## Completed M7.3A contracts to preserve during integration

- Synchronization is an authenticated Patient-only, bounded, no-store GET. Each page returns canonical patientId and evaluatedAt; every page's identity must match the cart owner. The protected cart operation validates identity/time again. Responses contain minimal IDs, quantities/availability and completion/expiry metadata, not clinical notes, dosage or prices.
- Current synchronization, checkout preview and placement helpers send X-Marketplace-Patient. The Patient marketplace router checks a supplied value against the authenticated identity and returns 409 MARKETPLACE_ACCOUNT_CHANGED before work on mismatch/malformed identity. The header remains optional for existing consumers and grants no authority; RBAC, ownership, CSRF and server price/entitlement checks still apply.
- Automatic/manual prescription shopping use validated server evaluation time plus monotonic elapsed time. Automatic request coalescing is also monotonic. Missing/malformed evaluation data commits no automatic markers, and future candidates are deferred without permanent processing. The server still enforces the exclusive 720-hour demonstration window.
- Browser-local cart envelopes atomically store items, processed consultation/prescription pairs and automatic source quantities. Native Web Locks serialize current cooperating writers. Removal, clearing and confirmed purchase preserve markers. No stock, allocation or order mutation occurs during synchronization. Unsupported locks/corrupt history/capacity limits fail closed for automation; manual shopping remains available.
- Checkout retains uncertain key/payload in memory, sends the original Patient fence and reuses the identical request after recovery. Definitive initial rejection allows fresh preview and explicit confirmation. Reload/navigation/account remount can lose the payload; the durable key remains and blocks new attempts. Do not clear it or browser storage to bypass recovery. Confirmed success without durable cart cleanup remains blocked too.
- API, Admin form and renderer share the supported local medicine-image grammar. All thirteen fictional SVGs remain supported. Existing unsupported stored paths show fallback and may need explicit correction in Admin forms; no stored-data rewrite/migration was performed.
- Orders follow placed→confirmed→processing→shipped→delivered. Patient cancellation is placed-only; Admin cancellation permits placed/confirmed/processing with a reason. Stock and unreleased allocations restore once transactionally, without extending expiry. Events are confirmed/shipped/delivered/cancelled only; placement/processing produce no order notification. Notification UI maps semantic types to English/Hindi and validated Patient order links.

## Future Razorpay ownership boundary — requirements only

Razorpay/payment integration is absent and belongs to the central owner. Do not treat current simulated orders as paid or invent merchant credentials, callback URLs or deployment settings. Before any implementation, approve a separate lifecycle/schema/security design covering:

1. Explicit mapping between application orders, server-created gateway orders and exact supported currency/subunit amounts. Browser prices/statuses cannot establish payment success; secrets stay server-side.
2. Authenticated Patient ownership, CSRF/origin policy, idempotent intent creation, stale-price reconfirmation and safe retries across refresh/account changes.
3. Verified server callbacks/webhooks using the provider's current official contract, signature verification over the required original payload, replay/event deduplication, out-of-order events and server reconciliation. Client navigation or a success screen is not authoritative settlement.
4. Payment authorization/capture/failure/refund transitions distinct from fulfillment; explicit compensation rules for stock and prescription allocation, cancellation races and expired authorization. Avoid duplicate deductions/restorations/refunds. Define an outbox/recovery approach only after architectural review, not implicitly in this branch.
5. Sandbox-only synthetic tests initially, secret rotation/log redaction, timeouts, webhook failure recovery, audit records without clinical data, and centrally reviewed migrations/rollback/forward recovery. No current command contacts a payment provider.

These are acceptance requirements for a future design, not a verified Razorpay API specification or permission to implement it.

## Migration and teammate integration considerations

DATABASE.md now lists all eleven ordered files. Marketplace migration 1790600000000 follows clinical workspace and secure verification definitions, creates four marketplace tables and extends prescription items. Do not renumber/regenerate committed migrations or modify teammates' migrations to resolve conflicts. Secure verification's down throws; marketplace down removes marketplace data even though manual clinical rows are preserved. Integration migrations require a reviewed target-specific plan, dependencies, ordering, data impact and recovery evidence. No production history/schema is independently verified here; the old supplied nine-name list is historical only.

Likely conflict hotspots: App.jsx, PublicHeader/ProtectedRoute/navigation, AuthProvider/auth/session/ownership code, client API helpers/messages, ClinicalWorkspace/prescription components, server app/router mounts, SPA fallback, notification UI/services, migration ordering and package lockfiles. Actual teammate branches/unpublished changes were not inspected; ownership and resolution must be assigned centrally. Preserve the M7.3A response/header/time/recovery contracts while resolving integration conflicts. Proposed separate review units: canonical identity/session migration; runtime dependency patches; paired legacy CSRF routes/callers; tooling/migration dependency remediation; modal accessibility; authoritative checkout reconciliation; test-store isolation; later payment design. Re-run combined regressions after actual integration. No merge, cherry-pick, commit or external coordination message was performed.

## Outstanding file classification and recommended checkpoint scope

All 73 starting outstanding files were read for classification and scanned without emitting candidate secret values or reading .env. The final inventory below includes three additional documentation paths (DATABASE.md, M7.1-REVIEW.md and this handover): 76 paths total. Classification is by role, not current staging approval. Production sources/tests/docs/assets and useful utilities are candidates for a later reviewed source checkpoint; no staging is authorized now.

| Category | Paths |
| --- | ---: |
| Static asset | 13 |
| Production source | 32 |
| Automated test | 16 |
| Documentation | 9 |
| Temporary runtime artifact | 2 |
| Reusable development utility | 4 |

| Outstanding path (relative to E:\MedReach) | Classification |
| --- | --- |
| `client/public/images/medicines/demo-01.svg` | Static asset |
| `client/public/images/medicines/demo-02.svg` | Static asset |
| `client/public/images/medicines/demo-03.svg` | Static asset |
| `client/public/images/medicines/demo-04.svg` | Static asset |
| `client/public/images/medicines/demo-05.svg` | Static asset |
| `client/public/images/medicines/demo-06.svg` | Static asset |
| `client/public/images/medicines/demo-07.svg` | Static asset |
| `client/public/images/medicines/demo-08.svg` | Static asset |
| `client/public/images/medicines/demo-09.svg` | Static asset |
| `client/public/images/medicines/demo-10.svg` | Static asset |
| `client/public/images/medicines/demo-11.svg` | Static asset |
| `client/public/images/medicines/demo-12.svg` | Static asset |
| `client/public/images/medicines/demo-13.svg` | Static asset |
| `client/src/App.jsx` | Production source |
| `client/src/components/AdminMarketplaceNavigation.jsx` | Production source |
| `client/src/components/MarketplaceNavigation.jsx` | Production source |
| `client/src/components/MarketplaceNavigation.test.jsx` | Automated test |
| `client/src/components/MarketplaceUI.jsx` | Production source |
| `client/src/components/MedicineOrderUI.jsx` | Production source |
| `client/src/components/PrescriptionAutoSync.jsx` | Production source |
| `client/src/components/PrescriptionAutoSync.test.jsx` | Automated test |
| `client/src/components/PrescriptionMarketplace.test.jsx` | Automated test |
| `client/src/components/PrescriptionShopping.jsx` | Production source |
| `client/src/components/PublicHeader.jsx` | Production source |
| `client/src/components/PublicHeader.test.jsx` | Automated test |
| `client/src/context/marketplace-cart-context.js` | Production source |
| `client/src/context/MarketplaceCartProvider.jsx` | Production source |
| `client/src/i18n/marketplace-messages.js` | Production source |
| `client/src/i18n/marketplace-polish-messages.js` | Production source |
| `client/src/i18n/prescription-sync-messages.js` | Production source |
| `client/src/i18n/purchasing-messages.js` | Production source |
| `client/src/lib/admin-medicine.js` | Production source |
| `client/src/lib/api.js` | Production source |
| `client/src/lib/marketplace-api.test.js` | Automated test |
| `client/src/lib/marketplace-cart.js` | Production source |
| `client/src/lib/medicine-image.js` | Production source |
| `client/src/lib/medicine-image.test.js` | Automated test |
| `client/src/lib/prescription-sync.js` | Production source |
| `client/src/lib/prescription-sync.test.js` | Automated test |
| `client/src/lib/server-time.js` | Production source |
| `client/src/lib/server-time.test.js` | Automated test |
| `client/src/marketplace.css` | Production source |
| `client/src/pages/CartPage.jsx` | Production source |
| `client/src/pages/CheckoutPage.jsx` | Production source |
| `client/src/pages/Marketplace.test.jsx` | Automated test |
| `client/src/pages/MedicineDetailPage.jsx` | Production source |
| `client/src/pages/MedicineOrdersPage.jsx` | Production source |
| `client/src/pages/MedicinesPage.jsx` | Production source |
| `client/src/pages/Purchasing.test.jsx` | Automated test |
| `docs/API.md` | Documentation |
| `docs/DATABASE.md` | Documentation |
| `docs/M7.1-REVIEW.md` | Documentation |
| `docs/M7.2-UI-POLISH.md` | Documentation |
| `docs/M7.3A-DEFECT-REMEDIATION.md` | Documentation |
| `docs/MARKETPLACE-INTEGRATION-HANDOVER.md` | Documentation |
| `docs/PRESCRIPTION-CART-SYNC.md` | Documentation |
| `docs/TESTING.md` | Documentation |
| `README.md` | Documentation |
| `server/m72-backend-status.json` | Temporary runtime artifact |
| `server/m72-frontend-status.json` | Temporary runtime artifact |
| `server/scripts/m72-local-acceptance.js` | Reusable development utility |
| `server/scripts/m72-local-server.js` | Reusable development utility |
| `server/scripts/seed-marketplace-demo.js` | Reusable development utility |
| `server/src/controllers/checkout.controller.js` | Production source |
| `server/src/data-access/checkout.repository.js` | Production source |
| `server/src/routes/checkout.routes.js` | Production source |
| `server/src/seed/marketplace-data.js` | Reusable development utility |
| `server/src/services/checkout.service.js` | Production source |
| `server/src/validation/checkout.schemas.js` | Production source |
| `server/src/validation/marketplace.schemas.js` | Production source |
| `server/test/checkout.integration.test.js` | Automated test |
| `server/test/marketplace-demo-seed.test.js` | Automated test |
| `server/test/marketplace-fixtures.test.js` | Automated test |
| `server/test/medicine-api.test.js` | Automated test |
| `server/test/medicine-order-api.test.js` | Automated test |
| `server/test/prescription-sync-api.test.js` | Automated test |

### Utility and temporary artifact decisions

| File | Review and recommendation |
| --- | --- |
| server/m72-backend-status.json | Temporary runtime artifact: PID/phase/time/local URL, not source or proof of current listening state. Exclude from eventual commit; preserve now. |
| server/m72-frontend-status.json | Same exclusion. Never infer current availability from historical httpVerified alone. |
| server/scripts/m72-local-server.js | Retain as reusable explicit local utility. Resolves repository paths from import.meta.url, checks branch/local target and actual DB identity, binds loopback, disables Vite env loading, starts existing data without seeds/migrations and suppresses raw startup errors. Backend also starts the normal recurring extender, which can materialize public availability; startup is not globally read-only. Temporary generated session secrets can invalidate prior logins after restart. Writes runtime status JSON. |
| server/scripts/seed-marketplace-demo.js | Retain: validates exact local disposable target and connected identity, transaction/advisory lock, insert-only fictional fixtures, recognizes existing/inactive/renamed matches, preserves conflicts and suppresses connection details. Do not run for restart/verification. If every recognition field changed, historical identity cannot be inferred. Writes an optional runtime seed status JSON that should also be excluded if generated. |
| server/scripts/m72-local-acceptance.js | Retain only as an explicitly invoked one-time synthetic setup utility, not a restart or current final-verification command. Uses secure stdin rather than credential arguments/files, random run/account identifiers, loopback/target guards and supported registration/bootstrap/verification APIs. Each rerun creates more synthetic accounts/products and seeds discovery; --verify still continues into setup. Its embedded full configured suite has the public-session caveat. Report files contain synthetic account/fixture metadata in the OS temp directory; do not commit/share them as credential or acceptance artifacts. Windows mode bits alone do not establish restrictive ACLs. |
| server/src/seed/marketplace-data.js | Retain reusable fictional fixture definitions shared by demo seeding and tests. Thirteen products, twelve active (nine OTC/three Rx), one inactive; synthetic prices and original packaging, no treatment advice. Not automatically applied at startup. |

No delete/ignore-rule/source change was made. Recommend excluding all m72 runtime status JSON (including seed status if subsequently generated), OS-temp setup reports, logs, node_modules, client/dist and other build/cache outputs. Existing .gitignore already ignores dependency directories, dist/build, logs and .env patterns. None of those build/dependency outputs appears among outstanding paths. Do not add a blanket JSON exclusion or silently remove utility sources.

### Credential, personal-data and portability inspection

The value-suppressed scan found no confirmed real credential, private key or personal account data in the outstanding files. Credential-like literal matches were synthetic mocked CSRF values in API tests; no values are reproduced here. Other accounts/products are clearly fictional/example-domain fixtures. No .env contents, ignored secret files or runtime environment secret values were inspected. This is a heuristic working-tree review, not a full-history or external-store secret certification.

Absolute local paths occur in Windows command examples in documentation, intentionally tailored to the requested E:\MedReach and installed Node location. They must be adapted by another developer; no production client/runtime URL or credential uses the developer's personal directory. The three utility scripts derive checkout/temp paths rather than hardcoding a personal home path. Runtime PIDs/times/URLs are volatile, not configuration. The current source scan did not establish that generated external reports or the full Git history are safe to distribute.

## Database-test impact and preservation strategy

The complete database-backed inventory is twelve files (corrected from the M7.3B/C list):

1. availability-concurrency.integration.test.js
2. availability-exception-migration.test.js
3. availability-exception-repository.integration.test.js
4. recurring-availability-repository.integration.test.js
5. doctor-verification.integration.test.js
6. marketplace-migration.test.js
7. medicine-catalog.integration.test.js
8. clinical-catalog.integration.test.js
9. checkout.integration.test.js
10. medicine-order.integration.test.js
11. order-management.integration.test.js
12. recurring-availability-migration.test.js

These create random test schemas, set search_path on every relevant connection/pool, reset their fixture tables and DROP SCHEMA CASCADE on their own schema. Reviewed migrations use unqualified business table names rather than explicitly targeting public. The doctor-verification HTTP integration injects a MemoryStore. They are destructive to synthetic schema contents by design, and interrupted runs can leave schemas. No blanket cleanup/reset is approved. The reviewed source does not intentionally delete public demo products/accounts/orders; runtime preservation has not been independently exercised in this task.

**Full-suite exception:** auth-api.test.js creates createApp({auth}) with its mocked auth repository but without an injected session middleware/store. Other legacy HTTP suites also use default stores. session.js selects connect-pg-simple whenever DATABASE_URL exists; it names user_sessions without a custom schema. Under the normal public search_path this writes session rows and its enabled pruning can delete expired public sessions. Therefore an indiscriminate configured full suite can modify browser acceptance sessions. Do not claim all 975 tests are schema-isolated from public data.

Current safe separation is temporal/schema based within the already approved medreach_test: stop local servers, run the complete server suite without a database URL, run all twelve DB-backed files with the exact guarded connection, then start browser acceptance on existing public data. This executes all currently written test cases across two passes; integration files can repeat SQL/unit cases, so do not sum pass counts blindly or present it as one zero-skip full run. A literal single configured 975/975 run preserving demo sessions requires central test-store isolation first. No new database, public reset, migration or account creation is required or authorized by these commands. A separately named browser database would require explicit approval and coordinated changes to current exact-target guards; it is not silently proposed as an executable workaround.

## Exact final verification commands — prepared, not executed

### 1. Stop current application processes in their own terminals

Use Ctrl+C in the existing backend and frontend PowerShell windows. Do not indiscriminately kill node.exe or close unrelated terminals. Use the PowerShell session already containing DATABASE_URL; do not paste it or a password into chat/history.

### 2. Verify configuration and actual local database identity

```powershell
Set-Location -LiteralPath 'E:\MedReach'
$env:Path = 'C:\Program Files\nodejs;' + $env:Path
if ((git branch --show-current).Trim() -ne 'feat/medicine-marketplace') { throw 'Wrong branch.' }
git merge-base --is-ancestor 'd1083dc981da6e81f81a80a99699f4dfb4faab9a' HEAD
if ($LASTEXITCODE -ne 0) { throw 'Unexpected checkpoint ancestry; review before continuing.' }
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw 'Use the already-configured local PowerShell session.' }
try { $m73Target = [uri]$env:DATABASE_URL } catch { throw 'Invalid database configuration; details withheld.' }
if ($m73Target.Scheme -notin @('postgres','postgresql') -or $m73Target.Host -ne '127.0.0.1' -or
    $m73Target.Port -ne 5432 -or $m73Target.AbsolutePath -cne '/medreach_test' -or
    $m73Target.Query -or $m73Target.Fragment -or $env:PGOPTIONS -or $env:PGSERVICE -or $env:PGSERVICEFILE -or
    ($env:DATABASE_SSL -and $env:DATABASE_SSL -ne 'false') -or $env:DATABASE_SSL_CA) {
    throw 'Refusing anything except approved disposable 127.0.0.1:5432/medreach_test without overrides.'
}
Remove-Variable m73Target
if (Get-NetTCPConnection -LocalPort 3000,5173 -State Listen -ErrorAction SilentlyContinue) {
    throw 'Stop the existing local app in its own terminals before verification.'
}
& 'C:\Program Files\nodejs\node.exe' --version
& 'C:\Program Files\nodejs\npm.cmd' --version
@'
import pg from './server/node_modules/pg/lib/index.js'
import { createDatabaseConfig } from './server/src/config/database.js'
async function check() {
  const pool = new pg.Pool({ ...createDatabaseConfig(process.env), connectionTimeoutMillis:5000, statement_timeout:5000 })
  try {
    const result = await pool.query("SELECT current_database()='medreach_test' AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=5432 AS approved")
    if (!result.rows[0]?.approved) throw new Error('Unapproved target')
    console.log('Approved local database identity verified; no data changed.')
  } finally { await pool.end() }
}
check().catch(() => { console.error('Local identity check failed; connection details withheld.'); process.exitCode=1 })
'@ | & 'C:\Program Files\nodejs\node.exe' --input-type=module
if ($LASTEXITCODE -ne 0) { throw 'Local database identity not verified; stop.' }
```

### 3. Complete server coverage, client suite, lint and build

Continue immediately in that guarded terminal. No credentials are printed; saved values remain only in process memory and are restored in finally. The client env-file check inspects presence only, because default Vite test/build loading must not read .env during this task.

```powershell
foreach ($m73EnvName in @('.env','.env.local','.env.test','.env.test.local','.env.production','.env.production.local')) {
    if (Test-Path -LiteralPath (Join-Path 'E:\MedReach\client' $m73EnvName)) {
        throw 'Client env file present; stop for an approved environment-free verification method. Contents were not read.'
    }
}
$m73SavedUrl = $env:DATABASE_URL
$m73SavedMode = $env:NODE_ENV
try {
    $env:NODE_ENV = 'test'
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    & 'C:\Program Files\nodejs\npm.cmd' --prefix server run test
    if ($LASTEXITCODE -ne 0) { throw 'Database-independent full server pass failed.' }

    $env:DATABASE_URL = $m73SavedUrl
    $m73DatabaseFiles = @(
        'test/availability-concurrency.integration.test.js'
        'test/availability-exception-migration.test.js'
        'test/availability-exception-repository.integration.test.js'
        'test/recurring-availability-repository.integration.test.js'
        'test/doctor-verification.integration.test.js'
        'test/marketplace-migration.test.js'
        'test/medicine-catalog.integration.test.js'
        'test/clinical-catalog.integration.test.js'
        'test/checkout.integration.test.js'
        'test/medicine-order.integration.test.js'
        'test/order-management.integration.test.js'
        'test/recurring-availability-migration.test.js'
    )
    & 'C:\Program Files\nodejs\npm.cmd' --prefix server run test -- @m73DatabaseFiles
    if ($LASTEXITCODE -ne 0) { throw 'Complete PostgreSQL pass failed.' }

    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    & 'C:\Program Files\nodejs\npm.cmd' --prefix client run test
    if ($LASTEXITCODE -ne 0) { throw 'Client suite failed.' }
    & 'C:\Program Files\nodejs\npm.cmd' --prefix server run lint
    if ($LASTEXITCODE -ne 0) { throw 'Server lint failed.' }
    & 'C:\Program Files\nodejs\npm.cmd' --prefix client run lint
    if ($LASTEXITCODE -ne 0) { throw 'Client lint failed.' }
    Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
    & 'C:\Program Files\nodejs\npm.cmd' --prefix client run build
    if ($LASTEXITCODE -ne 0) { throw 'Production build failed.' }
    git diff --check
    if ($LASTEXITCODE -ne 0) { throw 'Working-tree whitespace check failed.' }
    git diff --cached --check
    if ($LASTEXITCODE -ne 0) { throw 'Staged whitespace check failed.' }
} finally {
    $env:DATABASE_URL = $m73SavedUrl
    if ($null -eq $m73SavedMode) { Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue } else { $env:NODE_ENV=$m73SavedMode }
    Remove-Variable m73SavedUrl,m73SavedMode,m73DatabaseFiles,m73EnvName -ErrorAction SilentlyContinue
}
```

Expected first pass: 722 passes / 253 database skips, zero failures. The second pass must execute every database-backed case with zero failures/skips; some accompanying unit/SQL tests repeat. Require actual per-file summaries, including all twelve files, rather than inventing an aggregate count. Client expected 612 with zero failures/skips. These are expectations derived from M7.3A, not newly observed results. Preserve both server summaries. Do not label a filtered-out test as a PostgreSQL failure, or a skipped database assertion as passed.

### 4. Restart existing data in persistent local terminals

In the configured backend PowerShell terminal after the guards/tests:

```powershell
Set-Location -LiteralPath 'E:\MedReach'
& 'C:\Program Files\nodejs\node.exe' 'E:\MedReach\server\scripts\m72-local-server.js' backend
```

Leave it running. In a second PowerShell terminal (no database credentials needed):

```powershell
Set-Location -LiteralPath 'E:\MedReach'
& 'C:\Program Files\nodejs\node.exe' 'E:\MedReach\server\scripts\m72-local-server.js' frontend
```

Leave it running. These start-only utilities load no .env, do not reseed/migrate/create accounts, and bind loopback. Backend startup runs the normal recurring extender, so public availability can legitimately materialize. Session secrets generated only in the process may change across restart; re-login if needed. The backend imports source once and must be restarted to load M7.3A identity contracts. Do not rerun m72-local-acceptance.js or the demo seed as a restart substitute.

In a third PowerShell terminal verify HTTP before opening the browser:

```powershell
$m73Health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 10
if ($m73Health.status -ne 'ok') { throw 'Backend health failed.' }
$m73Page = Invoke-WebRequest -Uri 'http://127.0.0.1:5173/' -UseBasicParsing -TimeoutSec 10
if ($m73Page.StatusCode -ne 200 -or $m73Page.Content -notmatch '<html') { throw 'Frontend HTTP check failed.' }
Write-Host 'Local backend health and frontend HTTP verified.'
Remove-Variable m73Health,m73Page
Start-Process 'http://127.0.0.1:5173'
```

### 5. Final manual browser acceptance — all pending

Use existing synthetic accounts/products and the normal authorized clinical lifecycle; never bypass booking windows, verification, ownership or browser safety restrictions. Do not copy cookies/tokens/passwords into reports. Record browser/version, viewport, role, safe synthetic IDs, expected/actual results, console/network errors and synthetic-only screenshots as PASS/FAIL/NOT TESTED.

1. Patient A: login, English/Hindi search/filter/category/pagination, stock/Rx badges, detail and direct refresh; verify the simulation notice and packaging/fallback images.
2. Doctor: select a catalog medicine plus manual entry, authorized selling-unit quantity, save/reopen draft, complete through normal lifecycle. Verify completed immutability and correct Patient-owned record visibility; Admin/B must not gain clinical access.
3. Patient A return/login: automatic addition, product count/banner and source quantities; refresh and second tab must not duplicate. Remove/clear must retain opt-out; manual controls may intentionally re-add. Check stock/item/aggregate/cart capacity limits and malformed/offline retry behavior.
4. Checkout: explicit preview/confirmation, exact expected prices, price-change reconfirmation, preserved cart after rejection, voluntary simulated purchase. Only confirmation changes stock/entitlement; confirmed success must not refill a processed prescription.
5. Recovery: simulate lost responses locally; repeated retries retain the same key/payload across later authentication/CSRF rejection. Keep the original tab open to test successful replay. Separately verify reload/navigation/late completion stays blocked without an acknowledgment bypass. Do not clear storage to pass a scenario.
6. Two tabs/accounts: A→B→A shared-cookie changes during synchronization and checkout must reject mismatches without foreign cart markers or wrong-Patient orders. Record remaining stale shared UI behavior as a central issue, not a closed auth finding.
7. Patient history/details/cancellation and Admin inventory/reference/conflict workflows; run immediate-next-status transitions through delivery and cancel only supported states with proper confirmation/reason. Verify snapshots, exactly-once restoration and localized confirmed/shipped/delivered/cancelled notifications and links. No processing/placement event is expected.
8. Repeat at 1440/1024/768/390 widths and keyboard-only in both languages: focus/caret continuity, labels/status/error announcements, overflow, navigation and direct route refresh. Record the shared clinical modal focus gap as unresolved until its owner fixes/verifies it. Production SPA browser behavior needs separate approved local production-mode verification; Vite fallback alone is not production acceptance.

## Documentation corrections and final handover gates

README now includes catalog, Admin inventory/orders, prescription shopping and synchronization rather than verification-only administration. DATABASE.md now lists eleven migrations and marketplace entities, with applied deployment state explicitly unknown. API.md describes implemented cancellation/locking/notifications rather than a future proposal. M7.1/M7.2 reports retain their historical results with supersession notes; current synchronization/recovery and header/time contracts link to M7.3A. TESTING.md and older manual-command sections point to the preservation-oriented commands above. No prior passing result was overwritten as a current verification claim.

Before handover acceptance: review the accumulated diff and utility inclusion decisions; exclude runtime artifacts without deleting/staging them now; obtain actual PostgreSQL and browser evidence; assign central owners for shared security/session/modal/reconciliation/test-store work; preserve SEC-01–SEC-05 as unresolved release blockers. No release, merge, payment or deployment approval is implied. Stop for human review.
