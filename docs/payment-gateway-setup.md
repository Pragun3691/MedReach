# MedReach — Booking Payments Setup & Architecture Guide (Razorpay Test Mode)

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

Current medicine-payment implementation and verification: [Marketplace Razorpay Test Mode integration](MARKETPLACE-PAYMENT-INTEGRATION.md). Earlier simulation-only/proposed-payment statements below describe their original checkpoint. Required appointment payment enforcement and all production/provider restrictions remain in force.

## 1. Architecture & Payment Lifecycle

MedReach keeps payment state (`booking_payments`) separate from appointment clinical state (`appointments`), while coordinating them atomically in PostgreSQL:

1. **Free & Reschedule Bookings Preserved:**
   - Slots with `effective_fee ?? default_fee` equal to `0` or `NULL` (or reschedules of existing appointments) continue using `POST /api/appointments` directly without payment.
2. **Server-Authoritative Order & Temporary Slot Reservation (`POST /api/payments/orders`):**
   - The client sends only `{ slotId, idempotencyKey? }`. Amount (`amount_paise`) and `fee_snapshot_inr` are computed exclusively on the server from `COALESCE(ab.effective_fee, dp.default_fee)`.
   - `booking_payments` creates a 10-minute temporary reservation (`status = 'created' -> 'checkout_started'`, `reservation_expires_at`), enforced by partial unique index `booking_payments_active_slot_unique` and excluded from public slot availability.
   - A Razorpay Test Mode order (`currency: 'INR'`) is created server-side via `POST https://api.razorpay.com/v1/orders`. If provider order creation fails or times out, the reservation is marked `failed` immediately so the slot is released.
3. **Authoritative Backend Verification (`POST /api/payments/verify`):**
   - Checkout callback parameters (`razorpayOrderId`, `razorpayPaymentId`, `razorpaySignature`) are verified using `crypto.timingSafeEqual` on `HMAC-SHA256(orderId + '|' + paymentId, RAZORPAY_KEY_SECRET)`.
   - The backend then fetches the authoritative payment from Razorpay (`GET /v1/payments/:id`) and verifies `order_id`, `amount`, `currency === 'INR'`, and `status === 'captured'`.
   - Only inside the PostgreSQL transaction that locks the payment and slot is the `appointments` row created (`status = 'booked'`).
4. **Checkout Cancellation & Late Payment Reconciliation:**
   - Dismissing Razorpay Checkout calls `POST /api/payments/:paymentId/cancel-checkout`, releasing the slot reservation (`cancelled_checkout`).
   - If a reservation expires and another patient books the slot before a late payment succeeds, MedReach does **not** double-book and does **not** discard the payment: it records `status = 'reconciliation_required'`, `refund_status = 'refund_required'`, and notifies the patient.
5. **Signed Webhooks (`POST /api/payments/webhooks/razorpay`):**
   - Mounted **before** `express.json()` using `express.raw({ type: 'application/json' })` so `X-Razorpay-Signature` is verified against the exact raw request bytes.
   - `payment_webhook_events` deduplicates `X-Razorpay-Event-Id` (or SHA-256 of raw body) for idempotency across retries and out-of-order delivery (`payment.captured`, `payment.failed`, `refund.processed`).

---

## 2. API Contracts

| Endpoint | Auth / Middleware | Purpose |
| --- | --- | --- |
| `GET /api/payments/config` | Public | Returns `{ enabled, provider, mode: 'test', keyId }` (never secrets). |
| `POST /api/payments/orders` | Patient + CSRF + Rate Limit | Creates/reuses idempotent slot reservation & Razorpay order. |
| `POST /api/payments/verify` | Patient + CSRF + Rate Limit | Verifies HMAC signature + authoritative Razorpay payment, confirms appointment. |
| `POST /api/payments/:paymentId/cancel-checkout` | Patient + CSRF | Releases active checkout reservation on modal dismiss/failure. |
| `GET /api/payments/me` | Patient | Lists the authenticated patient's payment records. |
| `GET /api/payments/:paymentId` | Patient (owner only) | Fetches a single payment record. |
| `POST /api/payments/webhooks/razorpay` | Raw Body + Webhook HMAC | Idempotent async handling for `payment.captured`, `payment.failed`, `refund.processed`. |

---

## 3. Migration Inventory

- **Provisional Range:** `1792100000000–1792199999999` (avoids the Health Hub reserved range `1792000000000–1792099999999`). Coordinate with teammates before merging to confirm no external branch claimed `1792100000000` or `1792100000100`.
- **`1792100000000_add-booking-payments.js`** (forward-only):
  - `booking_payments` (with test-mode constraint, positive INR/paise checks, partial unique indexes for active slot reservation, Razorpay order/payment IDs, appointment ID, and patient idempotency key).
  - `payment_webhook_events` (with unique `event_id`).
- **`1792100000100_add-payment-refund-tracking.js`** (forward-only):
  - Adds `refunded_paise`, `refund_failure_reason`, `refund_initiated_by_user_id`, `refund_initiated_at`, `uncertain` order state, and `refund_pending` / `refund_failed` / `partially_refunded` refund states.

---

## 4. Razorpay Test Mode Setup, Enforcement Policy & Environment Variables

1. Log in to the **Razorpay Dashboard** and switch the toggle to **Test Mode**.
2. Go to **Account & Settings -> API Keys -> Generate Test Key**.
3. Copy `Key Id` (`rzp_test_...`) and `Key Secret` into `server/.env`:
   - `PAYMENT_PROVIDER=razorpay`
   - `PAYMENT_ENFORCEMENT=auto` (`auto` | `required` | `disabled`: `auto` enforces checkout whenever Test Mode keys are configured; `required` fails closed if keys are missing/invalid; `disabled` preserves legacy non-payment booking)
   - `RAZORPAY_KEY_ID=rzp_test_...`
   - `RAZORPAY_KEY_SECRET=...`
4. *(Optional for local webhooks via ngrok/tunnel, required for deployed webhooks)*:
   - Go to **Account & Settings -> Webhooks -> Add New Webhook**.
   - URL: `https://<your-domain>/api/payments/webhooks/razorpay`
   - Secret: set a random webhook secret and configure `RAZORPAY_WEBHOOK_SECRET=...` in `server/.env`.
   - Subscribe to events: `payment.captured`, `payment.failed`, `refund.processed`.

> **Safety guardrail:** `createRazorpayProvider` explicitly rejects `rzp_live_*` keys (`503 PAYMENT_LIVE_MODE_DISABLED`). When keys are omitted, `/api/payments/config` returns `enabled: false` and paid checkout stays disabled without any fake-success bypass.

---

## 5. Manual Test Scenarios (Test Mode)

1. **Success:** Open a paid doctor slot -> verify **Test mode** badge and ₹ fee breakdown -> click **Pay ₹X & Book** -> complete Razorpay Test Mode UPI/Card success -> verify backend redirects to `/appointments/:id` with **Paid (Test Mode)** status and Razorpay references.
2. **Checkout Cancellation:** Open Razorpay Checkout -> close the modal -> confirm reservation is released and retry message appears.
3. **Failure & Retry:** Trigger Razorpay Test Mode card failure -> confirm failure state and ability to retry.
4. **Cancellation & Refund-Required:** Cancel a paid booked appointment -> confirm `/appointments/:id` shows **Refund required** and explicitly notes refunds are not processed automatically.

---

## 6. Cancellation, Refund Behavior & Known Limitations

- Cancelling a paid appointment (`POST /api/appointments/:id/cancel`) atomically sets `booking_payments.refund_status = 'refund_required'` and records `refund_requested_at`. It does **not** pretend money was automatically refunded.
- When an operator issues a refund in the Razorpay Test Mode Dashboard, the `refund.processed` webhook updates `refund_status = 'refunded'` and stores `razorpay_refund_id`.
- **Known limitations:**
  - Live-mode payments (`rzp_live_*`), doctor payouts, wallets, and subscriptions are out of scope for this MVP.
  - **Razorpay Test Mode Refund API Rejection:** Admin-initiated refunds via `POST /v1/payments/{id}/refund` with `X-Refund-Idempotency` can fail against a Test Mode account with `400 BAD_REQUEST_ERROR` when Test Mode merchant balance is below the requested refund amount after simulated fees. Failed refund attempts remain `refund_failed` in PostgreSQL with a sanitized `refund_failure_reason` without altering `refunded_paise` or performing unsafe retries; refunds issued in the Razorpay Dashboard sync via the `refund.processed` webhook.
  - **External Webhooks & SMS Delivery:** `RAZORPAY_WEBHOOK_SECRET` is required in deployed environments for live external webhook delivery (`POST /api/payments/webhooks/razorpay`), and real mobile OTP SMS delivery is deferred for this project (transactional email uses Gmail API).
- **Production activation requirements:** Remove or explicitly parameterize the `mode = 'test'` DB check and `rzp_test_*` guard only after full KYC, production webhook TLS verification, automated refund/settlement reconciliation, and legal/compliance review.
