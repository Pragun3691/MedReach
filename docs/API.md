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
| DELETE | `/appointments/:appointmentId/documents/:documentId/share` | Patient + CSRF | Revokes appointment-scoped access for the specified document. |
| GET | `/appointments/:appointmentId/documents/:documentId/download` | Doctor | Downloads an explicitly shared document for an active (`booked`) assigned appointment (`Cache-Control: no-store`, `Content-Disposition: attachment`). |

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

## Marketplace eligibility and preview (demonstration only)

M7.3A: synchronization responses additionally contain canonical `patientId`, derived only from the authenticated session. Clients must validate it and `evaluatedAt` on every page before writing account-specific storage. Current checkout preview, placement and synchronization helpers send `X-Marketplace-Patient`; the Patient marketplace router checks any supplied value against the authenticated canonical ID before work, returning `409 MARKETPLACE_ACCOUNT_CHANGED` on mismatch/malformed identity. The header is optional for existing API consumers, is never an authorization grant and does not replace CSRF or ownership. Shared authentication precision/session coordination remains unresolved. See [M7.3A](M7.3A-DEFECT-REMEDIATION.md).

The medicine create/update schema now shares the UI's supported image grammar: `/images/medicines/`, nonempty alphanumeric/underscore/hyphen segments, and svg/png/webp/jpg/jpeg filenames, maximum 255 characters. Null/omission remain supported. Unsupported directories, encoding/traversal, query/fragment, backslash and empty segments fail validation; no database migration or stored-data rewrite is implied.

Eligibility, synchronization and checkout preview are Patient-only and return `Cache-Control: no-store`, including validation and authorization errors. Synchronization pages are advisory; pagination is not one global repeatable-read snapshot. Purchases are revalidated authoritatively.

- `GET /api/marketplace/eligibility?medicineIds=12,13&appointmentId=42`: `medicineIds` is a required comma-separated list of 1–50 unique canonical bigint strings. `appointmentId` is optional and never overrides authenticated patient ownership. Unknown query fields are rejected.
- `GET /api/marketplace/prescription-sync?limit=50&after=123`: authenticated enabled Patient only, `Cache-Control: no-store`. Strict optional `limit` (integer 1–50, default 50) and `after` (canonical positive bigint string) provide ascending prescription-ID keyset pages. Response: `{ patientId, evaluatedAt, advisory: true, items, hasMore, nextAfter }`. Items include exact consultation/appointment/prescription/medicine ID strings, authorized quantity, completion/expiry, availability/stock, prescription requirement and exact item-scoped/aggregate remaining quantities. Only owned completed consultations finished within the 720-hour demo window are candidates; manual items and future/expired/draft completions are excluded. No clinical text, Patient selector, price or write operation is exposed. Inactive/out-of-stock/exhausted candidates can be returned with no usable allowance so the browser can report and remember the skipped prescription. Scoped remainder is matched by immutable prescription ID within the already owned consultation, and is never added to aggregate remainder. Every activation rescans the window because a previously drafted prescription can complete with an older item ID. This read does not allocate entitlement, reserve stock, create an order or issue persistent notifications.
- `POST /api/marketplace/checkout/preview`: requires session `X-CSRF-Token`. Strict body: `{"items":[{"medicineId":"12","quantity":5}]}`. Accepts 1–50 unique items, each quantity an integer 1–1000; client prices and unknown fields are rejected.

Eligibility response example: `{"evaluatedAt":"2030-02-01T00:00:00.000Z","items":[{"medicineId":"12","available":true,"stockQuantity":20,"requiresPrescription":true,"remainingQuantity":"8","prescriptions":[{"prescriptionItemId":"81","completedAt":"2030-01-20T00:00:00.000000Z","expiresAt":"2030-02-19T00:00:00.000000Z","remainingQuantity":"8"}]}]}`.

Only the owning patient's completed consultations count. A linked active prescription-only medicine is valid for exactly 720 hours after completion, with an exclusive expiry boundary. Unreleased allocations are subtracted and remaining quantities clamped to zero. Exhausted/expired prescriptions are omitted. Entries are ordered FIFO by completion time then numeric prescription-item ID. Manual entries never authorize purchases. OTC items return `requiresPrescription:false`, `remainingQuantity:null`, and no prescriptions. Missing products have null classification and stock; inactive products have no entitlement.

Preview response example: `{"evaluatedAt":"2030-02-01T00:00:00.000Z","advisory":true,"canPlaceOrder":true,"items":[{"medicineId":"12","quantity":5,"unitPrice":"2.50","lineTotal":"12.50","issues":[]}],"total":"12.50","issues":[]}`.

Business issues use HTTP 200 with `canPlaceOrder:false`: item codes are `MEDICINE_UNAVAILABLE`, `INSUFFICIENT_STOCK`, `PRESCRIPTION_ELIGIBILITY_INSUFFICIENT` and `MONETARY_OVERFLOW`. Aggregate overflow uses cart `issues:["MONETARY_OVERFLOW"]`; unavailable/overflowing lines have null line totals and the cart total is null. Totals otherwise include all priceable lines even when stock/entitlement is insufficient. Malformed requests return HTTP 400 `VALIDATION_ERROR`; auth/RBAC/CSRF retain their existing 401/403 contracts.

Both reads use a repeatable-read, read-only transaction without row locks. Preview is advisory: it creates no orders, allocations, reservations or notifications and changes no stock or entitlement. Implemented order placement revalidates products, stock, current prices, eligibility and monetary limits within its own transaction.

### Order placement (M3.2)

The additional `POST /api/marketplace/orders/reconcile` uses the same Patient/session/CSRF and optional `X-Marketplace-Patient` identity guards. Its strict body is `{ "idempotencyKey": "original-opaque-checkout-key" }` (16–100 characters, no surrounding whitespace). It returns `{ "resolved": true, "order": ... }` only for an existing order owned by this Patient with that exact key, or `{ "resolved": false }`. It performs no order, stock or allocation mutation. Absence cannot prove failure or authorize a fresh checkout while a delayed original request may still commit.

`POST /api/marketplace/orders` requires an enabled authenticated Patient, the current session CSRF token, and strict JSON:

```json
{"idempotencyKey":"unique-checkout-request-uuid","expectedTotalAmount":"12.50","items":[{"medicineId":"12","quantity":5,"expectedUnitPrice":"2.50"}]}
```

Copy preview's `total` to `expectedTotalAmount` and each `unitPrice` to `expectedUnitPrice`. The server independently checks both against locked catalog prices. Keys are mandatory 16–100 character strings with no surrounding whitespace. Cart limits and ID validation match preview. Monetary strings are normalized to two decimal places before hashing; unknown fields, duplicate medicines and client-selected patient IDs are rejected.

A new order returns HTTP 201; same-patient same-key same-payload replay returns HTTP 200. Both responses have `{ "order": { "id": "...", "status": "placed", "totalAmount": "12.50", "createdAt": "...", "items": [...] }, "idempotentReplay": false }` (true on replay). Items expose string IDs, quantity and historical name/Hindi name, manufacturer, strength, dosage form, selling unit, classification, unit price and line total. Clinical notes, prescription IDs, allocations, patient identity and payload hashes are excluded.

The canonical SHA-256 payload sorts medicines numerically and normalizes prices/total. The key is scoped to the patient and excluded from the hash. Replay is checked before product, price, stock or prescription revalidation, so subsequent changes do not break a matching retry. Reusing a key with different contents returns HTTP 409 `IDEMPOTENCY_KEY_CONFLICT`.

Other order conflicts use HTTP 409: `MEDICINE_UNAVAILABLE`, `INSUFFICIENT_STOCK`, `PRESCRIPTION_ELIGIBILITY_INSUFFICIENT`, `CHECKOUT_PRICE_CHANGED`, `MONETARY_OVERFLOW`. Validation uses HTTP 400 `VALIDATION_ERROR`; session, role and CSRF failures retain 401/403 contracts. Every response uses `Cache-Control: no-store`.

Placement runs in one READ COMMITTED transaction on one client. It locks the enabled user/patient profile first, checks replay, locks all medicines in numeric ID order, then eligible completed prescription rows in numeric prescription ID order. It refreshes entitlement after locks, using a PostgreSQL timestamp taken after lock waits. Only the locked prescription set is used; a consultation completing concurrently can contribute on a subsequent request. FIFO business allocation uses completion time then prescription ID, independently of lock acquisition order. OTC items produce no allocations. All validation precedes writes; order, snapshots, allocations and monotonic inventory deduction then commit together. Any error rolls back the entire transaction and releases its client.

### Lock hierarchy and implemented cancellation coordination

Implemented checkout order is user/patient profile → sorted medicines → sorted prescription IDs. Same-patient checkout serializes before idempotency lookup; different patients serialize on shared medicine rows. Admin catalog updates take medicine locks and preserve optimistic timestamp checks. Clinical Save retains appointment/slot/block → consultation → sorted medicines; Finish takes clinical locks only. Checkout does not acquire clinical workspace locks after medicine locks. Completed prescription content is immutable.

Patient/Admin cancellation is implemented with the same owning-patient lock first, followed by the existing order, medicines in numeric order, prescription IDs in numeric order and allocation IDs in numeric order. It rechecks ownership/status and advances stock timestamps monotonically. The M3.3 section below describes the actual contracts. Written concurrency tests do not establish deadlock freedom; current PostgreSQL execution is still required.

### Earlier design context

The original preview design proposed FIFO prescription locking. M3.2 instead uses numeric prescription ID locking and applies FIFO separately after locks, keeping lock acquisition deterministic. Every future allocation creation/release path must preserve the shared patient lock and medicine-first hierarchy. All inventory changes use `GREATEST(clock_timestamp(), updated_at + interval '1 microsecond')`.

Clinical Save retains appointment/slot/block → consultation → sorted medicine locks; Finish takes clinical locks only. Checkout reads immutable completed prescription content and acquires no clinical appointment/consultation locks after medicine locks. Admin updates lock medicine rows and refresh references after waiting. Transaction-level checkout/cancellation, duplicate-request, release and lock-wait tests are written; the latest run skipped database cases. The earlier proposal is implemented, with acceptance still pending.

## Simulated medicine order management (M3.3)

All endpoints below authenticate enabled users, enforce the listed role and return `Cache-Control: no-store`. All mutations require the current session `X-CSRF-Token`. Marketplace IDs are canonical bigint strings and prices are exact two-decimal strings.

| Method | Path | Role | Contract |
|---|---|---|---|
| GET | `/api/marketplace/orders` | Patient | Own history only; optional `status`, `limit` (1–50, default 20), `offset` (nonnegative, default 0). |
| GET | `/api/marketplace/orders/:orderId` | Patient | Own historical order details. Missing/foreign orders use indistinguishable HTTP 404 `MEDICINE_ORDER_NOT_FOUND`. |
| POST | `/api/marketplace/orders/:orderId/cancel` | Patient | Strict body `{}` or `{"reason":"Optional demo reason"}`; only `placed` orders. |
| GET | `/api/admin/medicine-orders` | Admin | All orders; same validated filters/pagination. |
| GET | `/api/admin/medicine-orders/:orderId` | Admin | Historical details plus `buyer:{id,fullName}`. |
| PATCH | `/api/admin/medicine-orders/:orderId/status` | Admin | Strict body, e.g. `{"status":"confirmed"}`; only the immediate next simulated status. |
| POST | `/api/admin/medicine-orders/:orderId/cancel` | Admin | Strict body `{"reason":"Required demo reason"}`; only `placed`, `confirmed` or `processing`. |

Lists return `{items,limit,offset,total}` sorted by creation time descending then numeric order ID descending. Details and successful mutations return `{order}`. Orders include the placement snapshot fields plus `simulated:true`, `canCancel`, `confirmedAt`, `processingAt`, `shippedAt`, `deliveredAt`, `cancelledAt` and nullable `cancellationReason`. Admin buyer identity contains no email/contact/clinical fields. Notes, doctors, consultations, prescriptions, allocations, idempotency keys and payload hashes are excluded. List/detail reads use consistent read-only snapshots; list item hydration is bounded by the 50-order page limit.

The only forward lifecycle is `placed → confirmed → processing → shipped → delivered`. Repeated, skipped, reversed and terminal-state actions return HTTP 409 `MEDICINE_ORDER_STATE_CONFLICT` without writes or events. Malformed input/unknown fields return HTTP 400 `VALIDATION_ERROR`. Cancellation reasons are trimmed, nonblank when supplied, and limited to 1000 characters. Cancellation is terminal; retries return the same state-conflict code rather than restoring stock again.

Cancellation uses a single READ COMMITTED transaction: resolve owner without locking, lock owning user/patient profile, recheck enabled actor (Admin via a shared actor-row lock), lock and revalidate order, lock medicines in numeric ID order, prescription rows in numeric ID order, then allocation rows in numeric ID order. It checks every stock restoration against PostgreSQL integer capacity before writing (`409 INVENTORY_OVERFLOW` on overflow), restores inactive products too, advances medicine timestamps monotonically, releases only unreleased allocations, records actor/reason/time and writes the notification before commit. Allocation history is retained. Release does not extend the original prescription expiry. Failures roll back stock, allocations, order metadata and notifications together.

Transitions use the same owning-patient/order locks, record the relevant timestamp and insert the event in the transaction. Checkout uses that same patient lock; catalog Admin edits lock medicines and preserve their optimistic-token contract. Cancellation/checkout share medicine-before-prescription ordering and acquire no clinical workspace locks. These mechanisms are covered by written concurrency tests, but PostgreSQL execution evidence is still required and they do not constitute a proof of deadlock freedom.

Notification semantic types are `medicine_order_confirmed`, `medicine_order_shipped`, `medicine_order_delivered` and `medicine_order_cancelled`. No processing event is generated. Every event targets the owning patient (including self-cancellation) with safe action path `/orders/<canonicalOrderId>` and a clinical-free English fallback message such as `Simulated medicine order #12 cancelled.` Implemented English/Hindi notification UI maps the semantic `type`, using the order ID from `actionPath`, rather than translate/parse message prose. Existing notification response fields remain unchanged. State checks under locks prevent duplicate transition/cancellation events.

## Other behavior

- Routers are mounted in `server/src/app.js`; route-specific role checks are in `server/src/routes/`.
- Application errors, validation errors, and not-found responses are formatted by `server/src/middleware/error-handler.js` and `not-found.js`.
- This reference does not promise that endpoints are deployed or operational in a live environment. No production endpoint was queried to write it.
