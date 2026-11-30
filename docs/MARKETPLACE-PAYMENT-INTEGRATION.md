# Marketplace Razorpay Test Mode integration

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

Local integration on 30 November 2026, starting at `beea4273e4c9285b05d1ccf1e54685a42e51c5c1` on `integrate/medreach-final`. Recovery branch: `backup/pre-marketplace-payments`. This report supersedes the earlier proposed-only medicine payment architecture. It does not establish production readiness or external Razorpay acceptance.

## Architecture and data

The existing Razorpay provider, bounded HTTP requests, Test Mode/live-key guards, checkout HMAC and raw webhook verification are reused. A server-side order-payments lookup supports recovery when the browser callback was lost. Appointment payments remain in `booking_payments`; medicine payments never create appointment or slot records.

Additive, forward-only migration **1792600000000_add-medicine-payments.js** follows the existing 22 definitions without changing them. It creates four tables:

| Table | Purpose |
| --- | --- |
| `medicine_payments` | Patient ownership, canonical checkout JSON/hash, integer paise/INR/Test Mode, client idempotency, unique provider order/payment/refund IDs, optional unique fulfillment order, capture and refund state. |
| `medicine_inventory_reservations` | Quantity held per payment and medicine. |
| `medicine_entitlement_reservations` | Quantity held per payment and prescription item. |
| `medicine_payment_webhook_events` | Medicine event deduplication committed atomically with its effects. |

Foreign keys preserve relationships. Checks reject inconsistent captured/fulfilled/refunded states, nonpositive payment amounts, unsupported currency/mode and invalid quantities. Existing medicine order schema/data are unchanged. Historical simulated orders intentionally return `payment: null`; no financial history is invented.

Migration effects are new empty tables, sequences, constraints and indexes; no existing row update, deletion, reseed or backfill. Dependency: all existing 22 migrations, including Marketplace and Health Hub. No data-destroying down migration is supplied. Recovery uses the verified pre-activation backup and the recovery Git branch; database restore is an operator decision, never automatic. Local activation is permitted by the task only after mandatory checks and another verified backup. Production migration remains unauthorized.

## Checkout and reservations

1. Preview remains advisory and displays current server prices, stock and Rx eligibility.
2. Payment creation canonicalizes the original request, binds it to the Patient/key/hash, and uses the existing authoritative checkout transaction body. Locks follow Patient → medicines in numeric ID order → prescription rows in numeric ID order. Stock and Rx checks subtract other unexpired reservations as well as existing unreleased allocations.
3. The transaction creates ten-minute holds and a positive integer-paise payment snapshot. It creates no order, decreases no stock and consumes no Rx allocation.
4. The transaction commits before calling Razorpay. A durable `mr_med_<paymentId>` receipt identifies the provider order. Concurrent/retried requests reuse the payment. Uncertain creation is looked up by receipt; it is never blindly recreated with the same key. A missing lookup remains uncertain until recovery/cancellation/expiry.
5. Checkout uses the existing Razorpay SDK loader and displays Test Mode/simulated-delivery text in English/Hindi. Double submission and account changes retain the existing browser locks, owner fence, aborts and cart markers.
6. The server verifies the callback HMAC, owning Patient and authoritative payment ID/order/amount/currency/captured status. A signed `payment.captured` webhook or authenticated server-side recovery lookup can also supply authoritative capture evidence.
7. Fulfillment re-locks/revalidates the enabled Patient, current medicines/prices/stock and unexpired Rx entitlement, excluding its own holds. The final expiry check uses the database clock after lock waits. Only then does one transaction write the existing placed order/snapshots, decrement stock, allocate Rx quantities and link the captured payment. Duplicate verification returns the same order.
8. Cart quantities are removed once only after the server returns the fulfilled order. Reload recovery finds the original key, resumes its existing provider checkout or recovers authoritative capture. Historical positive-order recovery remains available as a fallback.

Expired holds cease counting by database-time predicates; no cleanup job or stock-restoration mutation is needed. Cancelled/failed/captured/reconciliation states also cease holding quantities. Ledger and reservation rows remain for audit. An expired or released reservation cannot be resurrected by late capture; capture is retained as `reconciliation_required` / `refund_required` without creating an order. Changed prices, disabled accounts, exhausted stock or expired Rx at fulfillment produce the same persisted compensation state. Captured amounts/currency are retained separately from the intended amount.

Required enforcement blocks legacy `POST /api/marketplace/orders` with `MEDICINE_PAYMENT_REQUIRED`, including provider outages. Normal browser checkout always uses the payment route. Explicit disabled/unconfigured legacy simulation remains for existing test contracts; it must not be used to start the normal local application. Free and paid appointment safeguards are unchanged. Zero-total medicine online checkout is explicitly unsupported and creates neither payment nor unpaid order. Provider minimum-amount restrictions can also reject unusually cheap custom carts; the existing demo medicines exceed that minimum.

## Cancellation, refunds and webhooks

Patient cancellation remains owning-Patient/placed-only. Admin cancellation remains placed/confirmed/processing with a reason. Existing atomic stock restoration, allocation release, notifications and repeat/terminal-state rejection are preserved. Cancelling a captured medicine order additionally records `refund_required` in that transaction. Stock restoration never extends the original prescription's 720-hour validity.

Admin requests use the existing provider refund utility and a stable `mr_med_refund_<paymentId>` idempotency key. The database moves to pending before provider I/O; no SQL transaction stays open over the network. Only matching authoritative full refund details with processed status mark completion. Definitive provider rejection records `refund_failed`; an ambiguous response remains `refund_pending` and blocks another request pending operator/provider reconciliation. Failed requests never invent a refund ID or success. Signed `refund.processed` events can complete a matching pending/required/failed refund. Full INR refunds only are supported; partial or foreign-currency mismatches require operator review.

The existing `/api/payments/webhooks/razorpay` endpoint still validates raw bytes before JSON parsing. Verified medicine order/payment ownership routes medicine events to the separate ledger before appointment handling. Capture/failure/refund effects and medicine event insertion share a transaction, allowing failed processing to be retried. Duplicate and out-of-order failure events cannot undo captured fulfillment. Unknown events/unknown provider references cause no fulfillment. Appointment webhook regression tests remain passing.

The existing Test Mode account may reject refund API requests because simulated merchant balance is insufficient after fees. This remains a real external acceptance limitation; no external refund was attempted here. The normal local webhook secret is currently absent, so externally delivered webhooks remain unavailable until the owner configures a matching secret and reachable endpoint. Recovery can query the provider after owner-authorized Test Mode activity; it never fabricates capture.

## API and interfaces

All medicine payment mutations require the existing session, Patient/Admin role, CSRF and rate limits. Patient IDs and resource IDs preserve bigint precision. The optional `X-Marketplace-Patient` fence prevents a shared-cookie account change from rebinding an original checkout.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/marketplace/payments/orders` | Validate, reserve and create/recover a Test Mode order. |
| `POST /api/marketplace/payments/verify` | Signature plus authoritative captured verification. |
| `POST /api/marketplace/payments/reconcile` | Recover the owning Patient's original key/capture/checkout. |
| `POST /api/marketplace/payments/:id/cancel` | Release checkout; return an already captured order if capture won the race. |
| `GET /api/marketplace/payments/me` | Latest 100 owning-Patient payment attempts. |
| `GET /api/admin/medicine-payments/refunds` | Latest 200 medicine refund records. |
| `POST /api/admin/medicine-payments/:id/refund` | Explicit Admin Test Mode refund request. |

Patient order history includes payment attempts and recovery links. Order detail/history display financial and fulfillment status independently. Admin medicine orders include the refund queue, including captured payments without a fulfillable order. A confirmation checkbox precedes a refund request. Historic simulated orders remain labelled. The original navbar, product layout, auth synchronization, Rx synchronization, checkout markers and all 13 WebP medicine files are preserved.

## Verification and preservation

Raw JSON test reports and non-secret preservation evidence are retained locally at `C:/Users/pragu/AppData/Local/Temp/medreach-medicine-payment-evidence-e04ce73be6174103860542b73bdb33b2/`; generated reports are excluded from the commit.

Final complete suites: **844 client tests and 1,224 server tests passed, zero failures or skips**. Final focused migration/payment safety run: 38 passes; broader focused checkout/order/safety run: 99 passes (overlap the full suites). The medicine-specific PostgreSQL suite contains 37 tests; the browser SDK boundary has 11 tests. Full suites used the declared npm test commands with JSON reporters; server timeout was 15 seconds. Lint and git diff --check passed. Production build passed, 327 modules, primary chunk about 926.55 kB / 238.96 kB gzip, with the existing chunk-size warning. The initial full runs found two obsolete simulated-checkout API expectations, one order DTO allowlist missing the intentional payment summary, and a disposable public test schema needing its pending migrations; all were corrected and the final suites passed without skipped/deleted assertions. Tests use only explicit, guarded `TEST_DATABASE_URL` targeting local `medreach_test` as restricted `medreach_tester`, with no superuser/create-role/create-database privileges. Every automated provider request is mocked; real provider credentials are stripped by the existing setup. Fresh-schema and upgrade-from-22 tests compare legacy table fingerprints and migration rows and prove a second migration run applies zero changes.

The normal API was temporarily stopped to stabilize fingerprints. All **40 development table count/content fingerprints and all 22 migration rows** matched the stopped-runtime baseline after automated testing. The only preflight-to-stopped-baseline difference was `user_sessions`, before the stable comparison. No development business record changed. Initial verified backup: `postgres_dev_pre_medicine_payments_1795983169557.dump`, 1,469,644 bytes, SHA-256 `d02113aece6a3bf16a6ad607f48a452c7a7796093f09516684f17d9deb67e71b`, readable 403-line restore listing. Backups reside in `C:/Users/pragu/medreach_backups/`.

Browser acceptance used **only a unique disposable schema in the isolated test database** and a loopback-only fake gateway. The helper never loads `.env`, strips provider credentials, blocks external fetch and injects a local fake SDK; none of this is mounted by the normal application. The task's two browser schemas (including the initial runner setup failure) were removed after acceptance. The completed fixture had two orders, four payment attempts and one mocked completed refund. No browser fixture was added to development.

| Browser scenario | Actual outcome |
| --- | --- |
| Authoritative captured fulfillment | One order appeared with Paid · Test Mode; cart cleared once. |
| Gateway failure and modal dismissal | Checkout released; cart retained; no order created. Failure wording was then distinguished from voluntary cancellation and tested automatically. |
| Reload during open checkout | Original key recovered the existing provider order; resumed fake capture created the second order once. |
| Patient paid-order cancellation | Order became cancelled; payment displayed Refund required in English and Hindi. |
| Admin refund | Explicit checkbox/request invoked only the fake provider; persisted completion rendered. |
| Navigation/photos | Preserved navbar rendered; all 13 original WebPs loaded at 960×960 across catalog/detail/pagination views. No image was regenerated or changed. |
| Limits | Actual external Razorpay checkout/refund/webhook delivery was not attempted. Narrow-width/mobile and full assistive-technology browser acceptance remain UNVERIFIED; prior ineffective viewport controls are not treated as a pass. Rx races/expiry, cross-account/CSRF, signature/money mismatch and late capture were verified by isolated automated tests, not claimed as browser scenarios. |

To reproduce mocked browser acceptance: build the client, separately set a validated restricted local `TEST_DATABASE_URL`, then run `npm --prefix server run test:marketplace:browser`. It binds only `127.0.0.1:3001` and creates a unique disposable test schema. The fixture identifiers/password are synthetic test data in the helper. Stop it with Ctrl+C to drop only that schema. Do not load normal `.env` into this harness or substitute a development database. The helper was stopped before restoring normal operation.

### Final local activation

After mandatory checks, the final verified backup was `postgres_dev_pre_medicine_payment_activation_1795985130883.dump`, **1,469,644 bytes**, SHA-256 `6e2dd75049ef6fe79357a53a99f2b94a40083f73afcbcedda6d75ade6c21304e`, readable 403-line restore listing. `npm --prefix server run migrate:up` applied exactly **one** migration to the confirmed local development target. It now has **23 migration rows and 44 public tables**. The original 22 migration rows match byte-for-byte serialized results; all 39 original non-history tables match their fingerprints immediately after migration. All four new tables are empty.

Preserved counts: **36 users, 23 Doctor profiles, 613 slots, 6 appointments, 13 medicines and 5 historical medicine orders**. Existing paid-booking incident appointment and previous appointment payment history were not altered. Normal `npm --prefix server start` was restored on port 3000; Vite remains on 5173; the fake gateway on 3001 is stopped. Runtime reports enabled Test Mode / enforcement required / paymentRequired true. `TEST_DATABASE_URL` is absent from normal execution. Prior provider/configuration bytes match the preserved pre-Health-Hub prefix; only the previously configured news scheduler additions follow it. No credentials/configuration were edited by this task.

Normal startup resumed its existing CDC refresh scheduler and scanned 14 recurring schedules with zero slot extension; subsequent cache metadata changes are normal runtime activity, not test-data mutations. No synthetic payment, refund or order was introduced into development.

## Remaining boundaries and owner acceptance

- Owner-authorized external Test Mode acceptance is still required. After the normal local server is running, sign in as Patient, review one OTC cart, verify the Test Mode badge and server amount, and personally choose **Pay with Razorpay · Test Mode**. Only the owner should enter/submit Test Mode payment details. Confirm one paid order, one stock decrement, refresh/recovery idempotency, then review cancellation/refund-required state. An external Admin refund is a separate owner action, not part of agent acceptance.
- For webhook acceptance, the owner must configure the Test Mode dashboard/secret and reachable endpoint first. Test duplicate capture, failure after capture and matching full refund completion. Never place secrets in browser code or documentation. Do not enable live keys.
- Pending/uncertain provider outcomes require recovery or operator reconciliation. There is no automatic refund worker, partial-refund workflow, settlement/payout integration or guaranteed external refund completion. Unknown absence is never proof that a delayed request failed. Old unresolved simulation markers remain conservatively blocked pending positive recovery/operator review.
- Dependency audits retain three moderate server findings: [glob AbortSignal cancellation bypass](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [minimatch globparts amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249), and inherited `node-pg-migrate` via glob. Client has zero findings; neither tree has high/critical findings. No dependency or lockfile changed. The application migration runner retains `useGlob:false`; no forced breaking downgrade was applied.
- The production build retains the existing >500 kB primary-chunk warning. Render/Neon deployment, TLS/proxy/session/origin/provider configuration, production migration/backups/restore rehearsal, external email/SMS/JaaS/payment/webhook/refund acceptance, real dispensing/delivery and DocSentry remain unverified/out of scope. The prior [Health Hub](CENTRAL-HEALTH-HUB-INTEGRATION.md) and [Marketplace acceptance](MARKETPLACE-POLISH-ACCEPTANCE.md) browser/accessibility limitations remain applicable unless explicitly superseded above.

Implementation follows Razorpay's [Standard Checkout integration](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) and [capture/signature/webhook guidance](https://github.com/razorpay/markdown-docs/blob/master/payments/payment-gateway/web-integration/custom/best-practices.md): client success alone does not authorize fulfillment.

No push, Neon connection, deployment, development reset/restore, external payment/refund, real email/SMS, live mode or DocSentry enablement was performed.
