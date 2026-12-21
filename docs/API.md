# API reference

Current upload protections, actual regression/preservation evidence and remaining limits: [Upload security review](UPLOAD-SECURITY-REVIEW.md). DocSentry remains disabled; see [measured feasibility](docsentry-feasibility.md).

This route inventory is derived from `server/src/app.js`, `server/src/routes/`, controllers, and validation schemas. Table paths are relative to `/api` unless they explicitly begin with `/api`; examples show full paths. JSON parsing is limited to 1 MB. The route files and schemas are authoritative if behavior changes.

## Access conventions

- **Public:** no session required.
- **Authenticated:** a valid session for an enabled user is required; any role unless stated otherwise.
- **Patient / Doctor / Admin:** authenticated user with the named role.
- Role middleware is not the only access check: appointment services also require the authenticated Patient to own the appointment or the Doctor to be assigned to it. Availability and verification derive the Doctor ID from the session.
- Authenticated mutations require `X-CSRF-Token`, obtained from authenticated `GET /api/auth/csrf`. This includes logout, booking/cancel/reschedule/check-in/consultation/video-token operations, availability/rules/exceptions, mark-notification-read, profile/document/verification/payment and Marketplace mutations. Login/registration and signed provider webhook routes have their separate authentication contracts.
- Authentication responses serialize user IDs as canonical decimal strings, including small IDs. Safe numeric legacy session IDs are accepted; unsafe numeric session IDs are rejected and the session destroyed. Legacy non-auth user-ID response fields retain safe numbers and use strings above JavaScript's safe-integer limit. Compare identities without numeric rounding.
- Invalid, oversized and unsupported parsed JSON bodies return bounded `INVALID_REQUEST_BODY` errors (400/413/415), without echoing submitted content. JSON inflation remains supported.
- Zod validation failures return HTTP 400. Unknown API routes return HTTP 404 JSON. Exact response fields are only described where directly evident from controllers; consult code for complete payloads.

## Health and discovery

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/health` | Public | Returns a status object. |
| GET | `/specializations` | Public | Lists specializations. |
| GET | `/doctors` | Public | Search filters: `q`, `name`, `specialization`, `problem`, `date`, `maxFee`, `minExperience`, `limit`, `offset`. Date uses `YYYY-MM-DD`; limit defaults to 10 and is capped at 50; offset defaults to 0. |
| GET | `/doctors/:doctorId` | Public | Public profile lookup; only public/eligible Doctors are returned. |
| GET | `/doctors/:doctorId/slots` | Public | Requires `date` in `YYYY-MM-DD` format. |

## Authentication

| Method | Path | Access | Input/behavior |
|---|---|---|---|
| POST | `/auth/register/patient` | Public | Patient registration; strict schema. Name, email, password are required; profile fields are optional. |
| POST | `/auth/register/doctor` | Public | Doctor registration; strict schema with professional profile, specialization IDs, and verification credentials. Registration requires at least one specialization. |
| POST | `/auth/login` | Public | Email and password; regenerates session after successful authentication. |
| POST | `/auth/logout` | Authenticated | Destroys session and clears cookie. |
| GET | `/auth/me` | Authenticated | Returns current session user. |
| GET | `/auth/csrf` | Authenticated | Issues/returns a session-bound CSRF token with `Cache-Control: no-store`. |

| GET | /auth/verification-status | Authenticated | Current contact verification state; no-store |
| PATCH | /auth/contact | Authenticated + CSRF | Guarded contact updates |
| POST | /auth/verify-email/request | Authenticated + CSRF | Rate-limited verification delivery when configured |
| POST | /auth/verify-email/confirm | Token-authenticated public flow | Consume valid expiring challenge; separate rate limit |
| POST | /auth/verify-mobile/request | Authenticated + CSRF | Optional OTP boundary; live SMS deferred |
| POST | /auth/verify-mobile/confirm | Authenticated + CSRF | Bounded challenge verification |
| POST | /auth/forgot-password | Public rate-limited | Enumeration-safe recovery request |
| POST | /auth/reset-password | Valid recovery token + rate limit | Single-use password reset |
| GET | /auth/google/config | Public no-store | Public client configuration and session-bound nonce |
| POST | /auth/google | Public rate-limited | Verify Google ID token, intended role and nonce |
| POST | /auth/google/link | Patient/Doctor + CSRF | Deliberate identity linking |
| POST | /auth/google/complete-onboarding | Incomplete Patient + CSRF | Complete required Patient profile |
| POST | /auth/google/complete-doctor-onboarding | Incomplete Doctor + CSRF | Complete Doctor profile; does not grant approval |

Registration and login request schemas are in `server/src/validation/auth.schemas.js`; the route definitions do not accept a client-selected role.

## Doctor verification and Admin review

| Method | Path | Access | Input/behavior |
|---|---|---|---|
| GET | `/doctors/me/verification` | Doctor | Reads the authenticated Doctor's own verification state. |
| POST | `/doctors/me/verification` | Doctor + CSRF | Submits/corrects registration number, issuing authority, and version. Service permits only eligible missing/rejected states. |
| GET | `/admin/doctor-verifications` | Admin | Query `status` (pending, approved, rejected, missing_credentials), `limit` (1–100, default 20), and `offset` (0–1,000,000, default 0). |
| GET | `/admin/doctor-verifications/:verificationId` | Admin | Reads professional verification detail. |
| POST | `/admin/doctor-verifications/:verificationId/approve` | Admin + CSRF | Body includes verification `version`. |
| POST | `/admin/doctor-verifications/:verificationId/reject` | Admin + CSRF | Body includes `version` and a nonblank `reason` (maximum 2,000 characters). |

These routes set `Cache-Control: no-store`. See [doctor verification](doctor-verification.md) for state transitions, review history, and bootstrap guidance. The bootstrap CLI is not an HTTP endpoint.

### Private Doctor credential documents

| Method | Path | Access / behavior |
| --- | --- | --- |
| GET, POST | /doctors/me/verification/documents | Doctor owner; POST requires CSRF, X-Credential-Type, X-Document-Filename and raw bounded PDF/JPEG/PNG |
| GET | /doctors/me/verification/documents/:documentId/download | Doctor owner, audited attachment |
| DELETE | /doctors/me/verification/documents/:documentId | Doctor owner + CSRF; approved credential locks apply |
| GET | /admin/doctor-verifications/:verificationId/documents | Admin verification-scoped list |
| GET | /admin/doctor-verifications/:verificationId/documents/:documentId/download | Admin verification-scoped audited attachment |

Credentials remain private PostgreSQL blobs, separate from Patient documents. Shared validator/2 MiB/resource/quota/download rules are described in UPLOAD-SECURITY-REVIEW.md. Exact header/type/state schemas remain authoritative in doctor-credential.routes.js and services.

## Doctor availability

All routes below require an authenticated, enabled Doctor and operate on the Doctor identified by the session. The service/repository also require approved verification for both the list and write operations. The `GET` routes are read-only; `POST` and `DELETE` routes change availability and are restricted to approved Doctors.

| Method | Path | Notes |
|---|---|---|
| GET | `/doctors/me/availability` | Lists own availability blocks. |
| POST | `/doctors/me/availability` | Creates a block; date and half-hour-aligned start/end times are validated. |
| DELETE | `/doctors/me/availability/:blockId` | Removes own eligible block. |
| GET | `/doctors/me/availability/rules` | Lists own recurring rules. |
| POST | `/doctors/me/availability/rules` | Creates a recurring rule; see `availability.schemas.js` for weekdays/date/time validation. |
| DELETE | `/doctors/me/availability/rules/:ruleId` | Stops own recurring rule. |
| GET | `/doctors/me/availability/exceptions` | Lists own exceptions. |
| POST | `/doctors/me/availability/exceptions` | Creates a dated exception or all-day range; exact mutually exclusive fields are enforced by schema. |
| DELETE | `/doctors/me/availability/exceptions/:exceptionId` | Removes own exception. |
| DELETE | `/doctors/me/availability/exceptions/ranges/:rangeId` | Removes own exception range; range ID is a UUID. |

## Appointments and consultations

Direct `POST /api/appointments` booking accepts free slots only. Positive-fee slots return `409 PAYMENT_REQUIRED` when the configured provider is available, or `503 PAYMENT_PROVIDER_UNAVAILABLE` otherwise; `PAYMENT_ENFORCEMENT=disabled/auto` cannot authorize an unpaid paid booking. Paid confirmation uses the separate verified payment flow. Rescheduling into a positive-fee slot requires an existing captured payment for the same Doctor covering the replacement fee; an unpaid/free booking cannot become a paid replacement. See the [local incident and regression record](MARKETPLACE-POLISH-ACCEPTANCE.md).

| Method | Path | Access | Ownership and behavior |
|---|---|---|---|
| POST | `/appointments` | Patient | Body contains positive integer `slotId`; books an available slot. |
| GET | `/appointments/me` | Patient | Lists the authenticated Patient's appointments. |
| GET | `/appointments/:appointmentId` | Patient or Doctor | Must be the owning Patient or assigned Doctor. |
| POST | `/appointments/:appointmentId/cancel` | Patient or Doctor | Must own/be assigned; optional trimmed reason (up to 1,000 characters). Doctor cancellation requires a reason. |
| POST | `/appointments/:appointmentId/reschedule` | Patient | Must own appointment; body uses positive integer `slotId`. Lifecycle cutoffs apply. |
| POST | `/appointments/:appointmentId/ready` | Patient | Must own appointment and be within the check-in window. |
| POST | `/appointments/:appointmentId/open-room` | Doctor | Must be assigned Doctor and within room-open window. |
| POST | `/appointments/:appointmentId/begin-consultation` | Doctor | Must be assigned Doctor; room must be opened and lifecycle conditions must allow start. |
| POST | `/appointments/:appointmentId/no-show` | Doctor | Must be assigned Doctor and within no-show eligibility. |
| GET | `/appointments/:appointmentId/consultation` | Patient or Doctor | Assigned Doctor may read active/finished workspace; owning Patient may read only completed clinical content. |
| PATCH | `/appointments/:appointmentId/consultation` | Doctor | Assigned Doctor saves an active draft. Strict body includes `notes`, `prescriptionItems`, and nullable `followUp`; field limits are in `appointment.schemas.js`. |
| POST | `/appointments/:appointmentId/consultation/finish` | Doctor | Assigned Doctor finishes an active consultation. |
| POST | `/appointments/:appointmentId/video-token` | Patient or Doctor | Must own/be assigned to appointment; server determines video authorization. |
| GET | `/doctors/me/appointments` | Doctor | Lists the authenticated Doctor's appointments. |

Lifecycle time boundaries and transaction behavior are described in [Architecture](ARCHITECTURE.md). Exact input constraints live in `server/src/validation/appointment.schemas.js`; response objects are defined by controllers and services.

Clinical draft PATCH and consultation Finish POST require the current session's `X-CSRF-Token` (obtain via `/auth/csrf`). Each prescription item optionally accepts `medicineId` (canonical bigint string) and `authorizedQuantity` (integer 1–1000). Both must be present together or both absent/null for manual entries. Linked items require an active catalog product; the server stores its name instead of trusting `medicineName`. Existing dosage, frequency, duration, instructions and manual entries remain supported. Responses add nullable `medicineId` and `authorizedQuantity`, and prescription item IDs are decimal strings. Drafts grant no marketplace entitlement; completed records are immutable.

Draft Save locks the appointment, consultation, then selected medicine rows in ascending bigint order before replacing items. Admin edits lock the medicine and refresh reference checks after the lock. Deactivation after a successful draft save is allowed; it does not rewrite the prescription. Finish serializes against Save using the same clinical locks and preserves prescription row IDs. Catalog eligibility, simulated checkout and order management are implemented in the marketplace sections below.

## Notifications

| Method | Path | Access | Input/behavior |
|---|---|---|---|
| GET | `/notifications` | Authenticated | `limit` defaults to 20 (range 1–50); `offset` defaults to 0. Lists only the current user's notifications. |
| PATCH | `/notifications/:notificationId/read` | Authenticated | Marks only the current user's notification as read. |

## Account profiles

| Method | Path | Access | Input/behavior |
|---|---|---|---|
| GET | `/patients/me/profile` | Patient | Returns the authenticated Patient's own personal, health, and account metadata (`Cache-Control: no-store`). |
| PATCH | `/patients/me/profile` | Patient + CSRF | Validates and updates allowed Patient personal/health fields. |
| GET | `/doctors/me/profile` | Doctor | Returns the authenticated Doctor's account, safe practice fields, specializations, and read-only verification credentials (`Cache-Control: no-store`). |
| PATCH | `/doctors/me/profile` | Doctor + CSRF | Updates `bio`, `clinicName`, `clinicCity`, `clinicDistrict`, and `defaultFee` (does not alter existing appointment `feeSnapshot` or verified credentials). |

## Patient medical documents and appointment sharing

| Method | Path | Access | Input/behavior |
|---|---|---|---|
| POST | `/documents` | Patient + CSRF | Raw binary upload (`application/pdf`, `image/jpeg`, `image/png`, or `application/octet-stream` verified by magic bytes; max `2 MiB`, `10` files / `20 MiB` per patient, `100 MiB` global; max `4` concurrent uploads). Percent-encoded filename via `X-Document-Filename`. |
| GET | `/documents/me` | Patient | Lists the authenticated Patient's owned document metadata (`Cache-Control: no-store`). |
| GET | `/documents/:documentId/download` | Patient | Downloads an owned document with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`. |
| DELETE | `/documents/:documentId` | Patient + CSRF | Deletes an owned document and removes its appointment shares while preserving audit history. |
| GET | `/appointments/:appointmentId/documents` | Patient or Doctor | Owning Patient sees shared documents (even after appointment ends); assigned Doctor sees shared metadata only while appointment is active (`booked`). |
| POST | `/appointments/:appointmentId/documents/:documentId/share` | Patient + CSRF | Grants appointment-scoped consent for an owned document to the assigned Doctor on an eligible appointment. |
| POST | `/appointments/:appointmentId/documents/share` | Patient + CSRF | Grants consent for a confirmed batch of 1–10 distinct owned document IDs in `{ "documentIds": [...] }`. The batch succeeds atomically. |
| DELETE | `/appointments/:appointmentId/documents/:documentId/share` | Patient + CSRF | Revokes appointment-scoped access for the specified document. |
| GET | `/appointments/:appointmentId/documents/:documentId/download` | Doctor | Downloads an explicitly shared document for an active (`booked`) assigned appointment (`Cache-Control: no-store`, `Content-Disposition: attachment`). |

Inside the video room Patients can confirm sharing a single document or all uploaded documents currently shown. The batch endpoint grants only the submitted IDs. If any file is missing or belongs to another Patient, the entire request returns 404 with no grants. Future uploads require their own consent. Doctors can switch between notes, prescriptions, and shared documents while the call remains connected. The document view refreshes every ten seconds while open, and each download checks the current grant independently.

## Medicine catalog

All medicine endpoints require authentication and return `Cache-Control: no-store`. `GET /medicines` accepts `q` (English/Hindi name or manufacturer), `category`, `prescriptionClassification`, `inStock=true|false`, `limit` (1–50), and `offset`. It exposes active products only; `inStock=true` keeps products with stock, while `inStock=false` returns zero-stock products. IDs are canonical decimal strings and prices are two-decimal strings.

| Method | Path | Access | Input/behavior |
|---|---|---|---|
| GET | `/medicines` | Patient, Doctor, Admin | Active catalog search/filter/pagination. |
| GET | `/medicines/:medicineId` | Patient, Doctor, Admin | Active product detail; inactive/missing products return 404. |
| GET | `/admin/medicines` | Admin | Includes active/inactive products and `isReferenced`. |
| POST | `/admin/medicines` | Admin + CSRF | Strict fictional-catalog product creation. |
| PATCH | `/admin/medicines/:medicineId` | Admin + CSRF | Strict partial update; send the last response's `updatedAt` unchanged as `expectedUpdatedAt` to prevent stale overwrites. |

Medicine updates lock the row and advance `updated_at` to at least its previous value plus one microsecond, preserving the six-digit timestamp token without JavaScript Date conversion. Checkout deductions and cancellation restorations also advance this token. A stale token returns `409 MEDICINE_UPDATE_CONFLICT`.

## Marketplace checkout and orders

All paths below are relative to /api. Patient ownership and optional X-Marketplace-Patient identity fencing apply. Mutations require CSRF. Catalog prices, stock and prescription eligibility are authoritative on the server. Online payment uses required Razorpay Test Mode; historical simulated orders remain readable without claiming captured payment.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /marketplace/eligibility | Current Patient prescription eligibility |
| GET | /marketplace/prescription-sync | Completed prescription synchronization source |
| POST | /marketplace/checkout/preview | Current server-calculated checkout preview |
| POST | /marketplace/orders | Returns `409 MEDICINE_PAYMENT_REQUIRED` in the application, including when Razorpay is unavailable. Isolated fixtures can inject a simulated order service. |
| POST | /marketplace/orders/reconcile | Recover legacy order by idempotency key |
| GET | /marketplace/payments/me | Patient payment attempts |
| POST | /marketplace/payments/orders | Create/reuse intent, reserve stock and entitlement |
| POST | /marketplace/payments/reconcile | Recover intent by idempotency key |
| POST | /marketplace/payments/verify | HMAC plus authoritative provider capture verification |
| POST | /marketplace/payments/:id/cancel | Reconcile and cancel pending intent safely |
| GET | /marketplace/orders | Patient order history |
| GET | /marketplace/orders/:id | Owned order details and payment/refund state |
| POST | /marketplace/orders/:id/cancel | Eligible cancellation, stock/entitlement restoration and refund-required state |
| GET | /admin/medicine-orders | Admin order queue |
| GET | /admin/medicine-orders/:id | Admin order detail |
| PATCH | /admin/medicine-orders/:id/status | Guarded simulated fulfillment transition |
| GET | /admin/medicine-payments/refunds | Admin medicine refund queue |
| POST | /admin/medicine-payments/:id/refund | Deliberate refund with provider reconciliation |

Exact schemas/registered paths: server/src/routes/checkout.routes.js, order-management.routes.js and medicine-payment.routes.js. See [Marketplace payment contract](MARKETPLACE-PAYMENT-INTEGRATION.md). Medicine IDs are canonical decimal strings; use decimal currency strings and server-checked expected prices, never floating-point totals. Inventory locks precede prescription locks; allocations and reservations prevent overselling/double use. Unknown outcomes require reconciliation before release/retry.

## Appointment payment API

| Method | Path | Access / behavior |
| --- | --- | --- |
| GET | /payments/config | Public enabled/provider/Test Mode/public key information; never secrets |
| GET | /payments/me | Patient attempts |
| GET | /payments/:paymentId | Patient owner |
| POST | /payments/orders | Patient + CSRF; idempotent slot reservation/provider order |
| POST | /payments/verify | Patient + CSRF; signature and authoritative capture |
| POST | /payments/reconcile | Patient + CSRF + rate limit; look up the owner's attempt by `idempotencyKey` or `paymentId` and recover verified capture |
| POST | /payments/:paymentId/cancel-checkout | Patient + CSRF; reconcile/release |
| GET | /admin/payments/refunds | Admin refund queue |
| POST | /admin/payments/:paymentId/refund | Admin + CSRF; intentional provider refund |
| POST | /payments/webhooks/razorpay | Raw uninflated JSON ≤256 KiB, X-Razorpay-Signature; shared booking/medicine dispatch |

Appointment webhook deduplication commits with the payment or booking update. Repeated deliveries of a committed event are acknowledged as duplicates. A supported event whose payment cannot yet be matched receives `503 WEBHOOK_PAYMENT_NOT_ASSOCIATED` and can be retried with the same event ID. Invalid appointment capture details receive `400 WEBHOOK_PAYLOAD_INVALID`.

Unexpired uncertain appointment payments hold their slot until they resolve or expire. A late capture that finds another valid reservation enters refund reconciliation. Appointment processed refunds require a provider refund ID, matching payment ID, positive INR amount and processed status. The provider refund ID is counted once across provider responses and webhook event IDs. Historical partials without a refund ledger and mismatched captures require manual reconciliation before Admin refund submission.

Recovery can associate an exact provider receipt and finalize a verified capture on an existing attempt. It never creates a provider order or returns checkout credentials. The Patient can check outstanding attempts from Appointments even after leaving checkout. If recovery cannot establish a capture, the attempt remains unconfirmed. See [manual refund reconciliation](payment-gateway-setup.md#7-manual-refund-reconciliation) for Admin handling of unclear refund outcomes.

For the booking dialog, recovery by idempotency key or by payment ID with `checkRetry: true` may return `checkoutRetry` with `unattempted` or `failed` when the provider order and its payments agree there is no outstanding charge. To continue, send the same evidence as `resume` to `POST /payments/orders` with the slot ID and original key or payment ID. The server rechecks provider evidence and slot availability and can renew the original reservation. If a new browser has lost its key, order creation returns the owner's existing unresolved `recoveryPaymentId` so the dialog can recover it.

No external payment/refund was initiated in final stabilization. Payment success cannot be inferred from a browser callback alone. See [appointment payments](payment-gateway-setup.md).

## Health Hub

| Method | Path | Access / behavior |
| --- | --- | --- |
| GET | /articles/categories | Public bilingual categories |
| GET | /articles | Public published eligible articles, bounded filters |
| GET | /articles/:id | Public eligible published detail |
| GET | /articles/:id/cover | Publication-aware cover bytes |
| GET, POST | /doctors/me/articles | Doctor list / CSRF draft creation |
| GET, PATCH | /doctors/me/articles/:id | Author ownership; versioned editing rules |
| GET, POST, DELETE | /doctors/me/articles/:id/cover | Author; CSRF upload/removal; bounded normalized image |
| POST | /doctors/me/articles/:id/submit | Eligible Doctor, versioned submission |
| POST | /doctors/me/articles/:id/withdraw | Author withdraws pending submission |
| GET | /admin/articles | Admin filtered queue |
| GET | /admin/articles/:id | Admin review |
| GET | /admin/articles/:id/cover | Admin authorized cover |
| POST | /admin/articles/:id/approve, /reject, /archive | Admin + CSRF; version/state checks and moderation events |
| GET | /admin/articles/:id/revisions | Admin historical snapshots |
| GET | /admin/articles/:id/moderation-events | Admin audit events |
| GET | /news | Public bounded cached CDC news; no arbitrary URL fetch endpoint |

Draft edits and cover changes use optimistic versions. Editing and moderation preserve revisions; publication/author eligibility controls public content and covers. See [architecture](ARCHITECTURE.md) and [security](SECURITY.md).

## Other behavior

- Routers are mounted in `server/src/app.js`; route-specific role checks are in `server/src/routes/`.
- Application errors, validation errors, and not-found responses are formatted by `server/src/middleware/error-handler.js` and `not-found.js`.
- This reference does not promise that endpoints are deployed or operational in a live environment. No production endpoint was queried to write it.
