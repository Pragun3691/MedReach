# Marketplace polish acceptance — 30 November 2026

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

Current medicine-payment implementation and verification: [Marketplace Razorpay Test Mode integration](MARKETPLACE-PAYMENT-INTEGRATION.md). Earlier simulation-only/proposed-payment statements below describe their original checkpoint. Required appointment payment enforcement and all production/provider restrictions remain in force.

Starting checkpoint: `626233f`, branch `integrate/medreach-final`. This work resumes the interrupted working tree, preserving its changes and thirteen generated images. No image was regenerated. The central verification record remains the source for historical security and deployment findings; this report supersedes only the items explicitly verified below.

## Payment incident and local runtime

The interrupted acceptance process was still serving port 3000. Its temporary script explicitly stripped external-provider credentials and assigned `PAYMENT_ENFORCEMENT=disabled` before importing the application. Normal ignored `server/.env` already specified `required`, with a Test Mode key and key secret present. No webhook secret was configured. The inherited normal environment also specified `required`. The temporary assignment overrode that policy in memory. This was an acceptance-runtime configuration error, combined with the existing legacy direct-booking bypass; the Marketplace integration did not introduce a new direct booking route.

Read-only inspection confirmed appointment **#8**, Dr. Aditi Sharma, **₹500**, status **booked**, with **zero linked booking-payment records**. The original HTTP response was not retained, so its exact bytes cannot be reconstructed. The running policy and persisted unpaid booking establish why direct booking was allowed. The appointment was neither deleted, edited nor supplied with a fabricated payment.

Direct booking now rejects every positive-fee slot under the repository lock, regardless of provider enforcement policy. A configured provider yields `409 PAYMENT_REQUIRED`; an unavailable provider yields `503 PAYMENT_PROVIDER_UNAVAILABLE`. Free slots still book directly. Rescheduling to a positive-fee slot now requires an existing captured payment covering the same Doctor and sufficient fee; a free/unpaid appointment cannot gain a paid replacement. The UI also treats every positive-fee initial booking as paid even if configuration says payments are disabled. The disabled-payment error no longer tells Patients to book paid appointments directly.

Regression assertions cover required/unavailable, disabled/unavailable, auto/configured, disabled/configured, free booking, unpaid free-to-paid rescheduling, and existing signature/authoritative capture checks. Provider calls in tests are mocked. The scheduling concurrency fixtures now use free consultations, preserving their lock/race assertions. The first full run failed on the previous paid-but-unpaid fixture assumptions and their downstream lock waits; the corrected full backend run passed.

The obsolete process was stopped. A short one-shot response-loss harness was subsequently used **with required enforcement**, stripped external credentials, and no background jobs. It dropped only synthetic Patient B's next simulated medicine-order response after commit. That process was then stopped. Final ordinary **`npm start`** loads the existing `.env`, with no acceptance overrides. The live read-only payment-config endpoint returned HTTP 200, `enabled=true`, `mode=test`, `enforcement=required`, `paymentRequired=true`. Startup scanned 14 recurring rules, skipped 14 and extended none. No Razorpay checkout, external payment, refund, email or SMS was initiated. Test-key presence is not proof of provider connectivity, account configuration or webhook acceptance.

## Synchronization, recovery and accessibility

The previous session reproduced the reported prescription warning by logging out in a second tab while the first retained a stale React account. Its prescription-sync request returned `401 AUTHENTICATION_REQUIRED`, which was presented as a generic synchronization failure. A new Patient's valid owned empty response was independently verified; absence of prescriptions was not itself an error. There is no retained original owner network trace, so the reproduction is evidence of this defect rather than proof of every historical warning's cause.

AuthProvider now refreshes on cross-tab authentication notifications, focus, page-show and visibility changes. Generation checks prevent older identity responses from replacing newer ones; shared-cookie changes clear account-scoped UI before fetching the current identity. Recognized session/identity failures request session refresh. Valid empty prescription pages require no storage write or Web Locks. Nonempty automation retains ownership, server-time, expiry, bounds, locking and checkout-marker safeguards. Genuine failures retain compact bilingual retry/dismiss feedback and preserve the cart.

`POST /api/marketplace/orders/reconcile` positively resolves only an enabled owning Patient's exact checkout key, behind authentication, Patient authorization, identity fencing and CSRF. Its transaction is read-only and repeatable-read. It creates neither orders nor absence fences. If no committed order is found, the unresolved marker remains: a delayed original request could still commit. A confirmed recovery atomically records the cleanup receipt with cart quantities, so retry/remount cannot subtract the same purchase again. Receipts are bounded at 1,000; reaching the bound fails closed rather than pruning safety history. Storage loss and browser/device changes remain limitations.

The clinical completion dialog now localizes its confirmation, focuses Cancel, traps Tab/Shift+Tab, handles Escape when idle and restores the opener. Keyboard browser checks passed; full screen-reader/assistive-technology certification was not performed.

## Browser evidence

All actions used dedicated synthetic accounts. No personal account was signed into or modified. Doctor approval and initial active/expired/exhausted fixtures were prepared in the interrupted session; that preparation is not evidence of Doctor approval UI acceptance.

| Scenario | Actual result |
| --- | --- |
| Search and filters | MellowMint search returned one product; prescription filter returned three Rx products; out-of-stock filter returned HydraMint with purchase disabled. |
| Cart editing and persistence | Add, increment, decrement, remove and reload persistence passed. Patient B retained two units across reload; Patient A had a separate empty cart; returning to B retained its selections. |
| Native cross-tab auth | Logout in one tab caused the other to clear its authenticated UI and redirect to sign-in without the generic prescription warning. A subsequent different-Patient login loaded the correct account cart. |
| Doctor prescription | Catalog picker selected AuriGuard, authorized two selling units, saved/reopened the draft, completed consultation #5 and displayed the immutable completed record. All entered instructions explicitly identify synthetic software acceptance. |
| Automatic synchronization | Patient A received exactly two AuriGuard units from that completion. Exhausted CardioVale and expired GlucoNest remained at zero. Reload did not duplicate additions. |
| Rx purchase and Patient cancellation | Simulated order #3 consumed two AuriGuard units for ₹25. Cancellation restored stock from 34 to 36 and authorization to two; the processed cart stayed empty after reload. |
| Admin cancellation | Synthetic order #2 required a reason and explicit confirmation. Stock restored from 47 to 48; the allocation was released; Patient catalog showed one authorized CardioVale unit without automatic cart refill. |
| OTC order and Admin progression | Order #4, one MellowMint bottle for ₹64, advanced Placed → Confirmed → Processing → Shipped → Delivered with each explicit confirmation. Delivered exposed no cancellation/advance action. |
| Lost response and reload | Order #5 committed, its response was dropped, the UI reported uncertainty, reload retained the blocking marker, and Recover confirmed order opened #5. Cart stayed empty after another reload. SQL found exactly one order for that key and one bottle deducted. |
| Admin inventory | CalmoLeaf price/stock edited from ₹2.50/90 to ₹2.75/91, then restored through the UI. Deactivation and reactivation also passed; final values are ₹2.50/90/active. |
| Images and navigation | All thirteen local WebPs loaded across two Admin inventory pages, with meaningful alt text and `object-fit:contain`. Actual image dimensions fit their fixed containers after correcting grid intrinsic sizing. Patient nav order, profile link, single active underline and visible greeting gap were inspected. |
| Localization | English/Hindi catalog, navigation and order-history names/statuses were observed. This is not full bilingual acceptance of every form or legacy clinical text. |
| Responsive limits | Actual desktop viewport was 1280×720, with no horizontal document overflow. Requests for 1440 and 390 through the available viewport capability had no effect, including in a fresh tab. Consequently 1440/1024/768/390 acceptance is **NOT VERIFIED**. Temporary viewport override was reset. |
| Not executed in browser | Admin product creation and competing edit-conflict UI; simultaneous native two-tab checkout/Web Locks races; full failure/retry matrix; complete bilingual/assistive-technology workflows. Automated regressions cover these underlying contracts where present; they do not replace browser acceptance. |

Screenshots: [catalog](../artifacts/marketplace-polish/catalog-desktop.jpg), [Hindi catalog](../artifacts/marketplace-polish/catalog-hindi.jpg), [inventory](../artifacts/marketplace-polish/admin-inventory.jpg), [recovery](../artifacts/marketplace-polish/recovery.jpg), [all-product contact sheet](../artifacts/marketplace-polish/product-contact-sheet.webp). The inventory/recovery captures precede the final image-sizing/copy refinements; the catalog capture was refreshed after the sizing correction.

## Image provenance and rendering

The previous session generated each asset independently with the built-in image-generation tool, then optimized it locally with Pillow as authorized. Prompt brief: realistic square studio photographs of distinct fictional pharmaceutical packaging, exact existing product name, matching dosage form, cream background, clear orange **DEMO · NOT FOR USE** labeling, no real pharmaceutical branding and no treatment/dosage claims. This is a brief, not an exact retained prompt transcript.

| Filename prefix | Product | Form |
| --- | --- | --- |
| demo-01 | CalmoLeaf Demo | Tablets |
| demo-02 | Feverfern Demo | Tablets |
| demo-03 | HydraMint Salts Demo | Powder sachet |
| demo-04 | VitaNest Demo | Capsules |
| demo-05 | MellowMint Demo | Suspension bottle |
| demo-06 | CoughCloud Demo | Syrup bottle |
| demo-07 | ClearDew Demo | Drops/dropper |
| demo-08 | BreezeBloom Demo | Tablets |
| demo-09 | Wellora Demo | Capsules |
| demo-10 | AuriGuard RX Demo | Capsules |
| demo-11 | CardioVale RX Demo | Tablets |
| demo-12 | GlucoNest RX Demo | Tablets |
| demo-13 | VitaNest Archive Demo | Capsules |

Assets are `client/public/images/medicines/demo-NN-photo.webp`, 960×960 maximum, **980,520 bytes combined**, largest **103,522 bytes**. The renderer maps only the thirteen exact legacy demo SVG paths to these WebPs. Custom supported paths remain unchanged; stored paths, medicine identities and insert-only seed semantics were preserved. No reseed, duplicate medicine or migration was needed. Native image-error fallback remains available. Card rows align price, availability and actions with CSS subgrid where supported.

## Database preservation and verification

Development identity was read-only verified as `postgres` / `medreach_dev` / loopback port 55459. Destructive suites used only explicitly injected **`medreach_test` / `medreach_tester`** on the same loopback server, separately validated by URL and connected-database guards. The test role has no superuser, create-database or create-role privileges. No safety guard, migration definition, dependency or lockfile was changed. No development reset, migration, restore, seed or truncation was run.

The original pre-fixture fingerprint contained 31 users. Excluding only new synthetic identities 59/60/61 and their identified related records, **29 of 33 public tables** match the original counts/hashes (empty tables compared by zero count). The owner's newly observed appointment #8 is separately retained as booked/₹500/zero payments and excluded from the earlier appointment baseline. The four expected mutable tables are medicines (intentional stock/updated-at changes), notifications (seven new in-app events), Google nonce rows and sessions (synthetic browser login activity). Those four do not receive an unchanged-row claim.

Final core counts: **34 users, 22 Doctor profiles, 613 slots, 6 appointments, 13 medicines, 5 medicine orders, 19 migrations**. Original user/profile/clinical/document/scheduling records and migration history matched after the explicit exclusions. Added fixtures are three synthetic users, one Doctor, three synthetic appointments/consultations/slots, linked prescriptions and orders #2–#5. Owner appointment #8 is not a synthetic fixture and remains untouched. Both synthetic Rx purchase allocations were released through cancellation. MellowMint stock is 25: original baseline 27 minus one delivered bottle (#4) and one recovered placed bottle (#5). CalmoLeaf is back to its original business values, with intentional update timestamps.

All non-database bytes of `.env` were compared with the existing ignored pre-database-change backup and remain identical. `TEST_DATABASE_URL` is absent from that application file. Provider values were not printed, copied into tracked files or changed. Raw test reports and count/hash evidence are retained in the host temporary directory outside the commit.

## Automated verification

- Full server: **1,086 passed, 0 failed, 0 skipped**, using `npm --prefix server test -- --testTimeout=15000 --reporter=json --outputFile=../polish-server-full.local.json` with separately injected and validated `TEST_DATABASE_URL`.
- Full client: **690 passed, 0 failed, 0 skipped**, using `npm --prefix client test -- --testTimeout=15000 --maxWorkers=2 --reporter=json --outputFile=../polish-client-full.local.json`. The earlier default run had two five-second UI-test timeouts under concurrent host load; the final run preserved all assertions and used two workers/15 seconds. One earlier added test also mistakenly matched a dialog heading rather than the prohibited direct-booking button; that assertion was corrected before the final pass.
- Previously completed focused runs: 190 client and 64 server passes; these overlap the full totals and are not additional unique tests.
- Final `npm run lint`, `npm run build` and `git diff --check` passed. The production chunk is approximately 893 kB minified / 230 kB gzip and retains Vite's >500 kB warning.

## Read-only Marketplace Razorpay architecture review

Current checkout lives in `checkout.routes.js`, checkout/order controllers and services, `checkout.repository.js`, and `medicine-order.repository.js`. Preview uses server catalog prices and integer-paise arithmetic; it does not reserve stock or prescription entitlement. Placement locks the enabled Patient, medicines and prescription rows, recalculates current totals, checks the submitted expected prices/total and eligibility against the database clock, allocates unexpired remaining Rx quantities, decrements stock and writes snapshots atomically. Patient-scoped idempotency keys plus canonical payload hashes replay the same order and reject changed requests. Cancellation locks the order/inventory/allocations, restores stock once and releases allocations without extending prescription expiry. State transitions are immediate forward steps; Patient cancellation is placed-only, Admin cancellation placed/confirmed/processing with a reason. These are simulations, with no medicine payment state.

The appointment stack already has Test Mode-only provider configuration, bounded HTTP calls, checkout HMAC verification, authoritative payment lookup, raw-body signed webhooks, event deduplication, order receipts, uncertainty reconciliation, reservation expiry and refund tracking. Reuse reviewed provider/signature/HTTP utilities and their mocked test patterns. Do **not** attach medicine orders to `booking_payments`, appointment IDs or slot reservations.

Recommended future design, requiring a separate implementation review:

1. Introduce a medicine-specific payment aggregate and immutable checkout snapshot, with Patient ownership, amount/currency, canonical payload hash, unique provider order/payment IDs, unique client key, timestamps and explicit pending/captured/failed/expired/refund states. Keep payment state separate from fulfilment state. New schema and migration effects need review before execution.
2. Define expiring stock and Rx holds atomically under the existing deterministic lock order. Carts/previews remain advisory. Recheck eligibility when establishing holds and specify what happens if a prescription expires before payment finalization. Do not hold a SQL transaction open during network/provider calls. A reservation ledger or separately counted held quantities must prevent unpaid attempts from overselling or consuming entitlement twice.
3. Create provider orders from the persisted server snapshot using a stable receipt. Handle timeout as uncertain; reconcile by receipt and verified amount/currency before retrying. Never start a fresh provider order merely because the browser lost its response.
4. Both browser verification and signed webhooks call one idempotent finalization service. Verify ownership, signature, provider order/payment relation, exact amount/currency and authoritative captured status before consuming holds and confirming the medicine order in one transaction. An unavailable provider leaves the order unpaid/unconfirmed. Reject replay, mismatches and duplicate payment reuse.
5. Use durable event deduplication and an outbox/reconciliation worker for external operations. Late captures after released/expired holds require an explicit reconciliation/refund-required outcome rather than silently re-reserving unavailable stock or inventing fulfilment. Cancellation and financial refund are distinct; reserve/stock/allocation release must occur once, with idempotent provider refund operations and auditability.
6. Retain CSRF on authenticated browser mutations, signed raw-body webhook validation, role/ownership fences, bounded inputs/rate limits and non-secret logs. Roll out only with isolated Test Mode fixtures, controlled expiry/concurrency/replay/timeout tests and separately approved webhook/provider configuration.

No Marketplace Razorpay code, schema, gateway action or refund was implemented here.

## Remaining release limits

The three existing moderate findings remain: glob 13.0.7 cancellation bypass, minimatch 10.2.6 pattern amplification, and the inherited node-pg-migrate 9.0.0 dependency advisory. The application runner's explicit `useGlob:false` avoids that pattern-processing path; it does not remove the vulnerable dependency tree. No forced dependency change was made. The previous audit evidence is historical; no new audit query was needed for this unchanged tree.

Open acceptance is recorded explicitly in the browser table. Browser storage, 5,000 processed-prescription bounds, 1,000 checkout receipts, Web Locks availability, concurrent same-product edit attribution and cross-device/storage-loss behavior remain limits. Absent-order reconciliation deliberately cannot unlock an uncertain checkout. The main production JavaScript chunk remains above 500 kB.

All earlier deployment blockers remain: unverified Render/Neon hosting/domain/runtime/build/start/health/environment injection; production schema/drift and separately approved migrations; backup/PITR/retention/recovery objectives and restore rehearsal; session/cookie/proxy/TLS/public URL/provider origins; live Google/mail/SMS and TRAI DLT, JaaS, payment/webhook/refund acceptance. Local Test Mode key presence does not close these. Health Hub remains unmerged and requires an identified source branch. DocSentry stays disabled, with authentication, transport/privacy/retention, upload/review integration and measured accuracy/resource behavior still prerequisites. No push, deployment, Neon connection or provider enablement occurred.
