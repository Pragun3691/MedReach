# Architecture and workflow diagrams

Derived from registered routes, services, session/storage adapters and ordered migrations. Deployment is a **proposed** topology, not a verified live system. Provider arrows show supported integration boundaries, not calls made during this session.

## 1. Overall system

```mermaid
flowchart LR
  P[Patient] --> UI[React / React Router / Tailwind]
  D[Doctor] --> UI
  A[Admin] --> UI
  UI --> API[Express API]
  API --> S[Services and validation]
  S --> R[PostgreSQL repositories]
  R --> DB[(PostgreSQL)]
  S -. configured .-> G[Google Identity / Gmail]
  S -. Test Mode .-> RP[Razorpay]
  S -. short-lived JWT .-> J[JaaS]
  RSS[Bounded CDC ingestion job] --> DB
  ML[DocSentry experimental classifier - disabled]
```

## 2. Frontend/backend communication

```mermaid
sequenceDiagram
  participant B as Browser
  participant V as Vite dev proxy or same-origin built SPA
  participant E as Express
  participant S as Service/repository
  participant P as PostgreSQL
  B->>V: /api request + HttpOnly session cookie
  V->>E: Request
  E->>E: Authentication, role, CSRF and bounded parsing
  E->>S: Validated canonical input
  S->>P: Parameterized query / transaction and locks
  P-->>S: Result
  S-->>B: JSON or authorized binary response
```

## 3. Authentication

```mermaid
flowchart TD
  C[Credential sign-in] --> V[Validate input and rate limit]
  V --> H[Argon2id verification and enabled account]
  G[Google ID token] --> O[Issuer / audience / signature / nonce verification]
  O --> N[Atomically consume durable nonce]
  N --> L[Find identity / deliberate linking / onboarding]
  H --> S[Regenerate and save server session]
  L --> S
  S --> K[HttpOnly cookie; Secure in production]
  K --> R[Protected request rechecks enabled user and role]
  R --> W[Service ownership and lifecycle checks]
```

## 4. Appointment booking and payment

```mermaid
flowchart TD
  S[Select approved Doctor and available slot] --> F{Fee is zero?}
  F -- yes --> B[Direct booking transaction with slot locks]
  F -- no --> R[Create idempotent payment reservation]
  R --> P{Test provider available?}
  P -- no --> X[Fail closed; no paid booking]
  P -- yes --> O[Create Razorpay Test Mode order]
  O --> C[Browser checkout]
  C --> V[HMAC and authoritative capture verification]
  W[Signed raw webhook] --> V
  V --> T[Validate owner / order / amount / currency]
  T --> A{Reservation and slot still eligible?}
  A -- yes --> B
  A -- no --> E[Reconciliation and refund-required state]
  B --> N[Confirmed appointment and post-commit notification]
```

## 5. Marketplace checkout and payment

```mermaid
flowchart TD
  C[Patient cart in browser] --> V[Server preview: catalog prices / stock / Rx eligibility]
  V --> R[Idempotent payment intent transaction]
  R --> L[Lock medicines then prescription items]
  L --> H[Inventory and entitlement reservations]
  H --> P[Razorpay Test Mode order / checkout]
  P --> A[Verify signature and authoritative capture]
  W[Signed webhook or reconciliation] --> A
  A --> T[Exactly-once order / snapshots / allocations / stock decrement]
  P --> X[Dismissal / failure / explicit cancellation]
  X --> U[Reconcile uncertain outcomes before release]
  T --> O[Patient order history]
  O --> K[Eligible cancellation: restore stock / release allocation]
  K --> Q[Refund-required queue; separate authoritative refund]
```

## 6. Doctor verification

```mermaid
flowchart TD
  P[Doctor profile] --> M[Missing credentials]
  M --> U[Owned validated credential uploads]
  U --> S[Submit registration and required document types]
  S --> R[Pending review with version]
  R --> A[Admin reviews audited credential downloads]
  A --> Y[Approve with immutable review event]
  A --> N[Reject with reason]
  N --> U
  Y --> D[Eligible public discovery and availability]
```

## 7. Medical document sharing

```mermaid
flowchart LR
  P[Enabled Patient + CSRF] --> V[2 MiB signature / PDF / image validation]
  V --> Q[Owner quota and storage locks]
  Q --> D[(Private Patient document)]
  D --> S[Patient explicitly shares existing ID with own appointment]
  S --> A[Assigned Doctor + active eligible appointment]
  A --> G[Authorized attachment download and audit]
  S --> R[Revoke / cancel / complete / no-show / reschedule]
  R --> X[Further shared download denied]
```

## 8. Health article moderation

```mermaid
flowchart TD
  D[Eligible Doctor draft] --> E[Edit Markdown and validated cover with version]
  E --> S[Submit]
  S --> P[Pending review; editing locked]
  P --> W[Withdraw to draft]
  W --> E
  P --> A[Admin review]
  A --> R[Reject with reason]
  R --> E
  A --> U[Publish]
  U --> V[Public article and publication-aware cover]
  U --> I[Eligible post-publication revision]
  I --> H[Revision snapshot and edited marker]
  U --> X[Admin archive]
```

## 9. Planned deployment

```mermaid
flowchart LR
  B[Browser] --> TLS[Chosen HTTPS origin / reverse proxy]
  TLS --> N[Proposed Render Node web service]
  N --> UI[Built client/dist and SPA fallback]
  N --> API[Same-origin Express API]
  API -- verified TLS --> PG[(Proposed Neon PostgreSQL)]
  PG --- S[Sessions / documents / covers / application records]
  N --- J[Designated scheduler while instance is awake]
  O[Owner-approved one-off operations] --> M[Backup then forward migrations]
  M --> PG
  O --> D[Protected demo / private account provisioning]
  D --> PG
```

No service or database was contacted to establish this proposed deployment. Sleeping instances limit scheduling reliability. No local filesystem persistence is assumed for medical documents/covers.

## 10. Database relationships

The complete FK graph below is generated from the read-only local schema inventory, including nullable parent references and unique child foreign keys. Standalone session/token bookkeeping tables may have no FK edge. Service rules impose additional authorization, status, expiry and concurrency requirements.

```mermaid
erDiagram
  account_verification_challenges {
    bigint id
  }
  appointment_document_shares {
    bigint id
  }
  appointments {
    bigint id
  }
  article_categories {
    bigint id
  }
  article_cover_objects {
    character_varying key
  }
  article_moderation_events {
    bigint id
  }
  article_revisions {
    bigint id
  }
  availability_blocks {
    bigint id
  }
  availability_exceptions {
    bigint id
  }
  booking_payments {
    bigint id
  }
  consultation_prescription_items {
    bigint id
  }
  consultations {
    bigint id
  }
  doctor_credential_audit_events {
    bigint id
  }
  doctor_credential_documents {
    bigint id
  }
  doctor_profiles {
    bigint user_id
  }
  doctor_specializations {
    bigint doctor_id
  }
  doctor_verification_reviews {
    bigint id
  }
  doctor_verifications {
    bigint id
  }
  document_audit_logs {
    bigint id
  }
  google_auth_nonces {
    character nonce_hash
  }
  health_articles {
    bigint id
  }
  medical_news_items {
    bigint id
  }
  medical_news_sources {
    bigint id
  }
  medicine_entitlement_reservations {
    bigint payment_id
  }
  medicine_inventory_reservations {
    bigint payment_id
  }
  medicine_order_items {
    bigint id
  }
  medicine_orders {
    bigint id
  }
  medicine_payment_webhook_events {
    text event_id
  }
  medicine_payments {
    bigint id
  }
  medicine_prescription_allocations {
    bigint id
  }
  medicines {
    bigint id
  }
  notifications {
    bigint id
  }
  password_reset_tokens {
    bigint id
  }
  patient_documents {
    bigint id
  }
  patient_profiles {
    bigint user_id
  }
  payment_webhook_events {
    bigint id
  }
  pgmigrations {
    integer id
  }
  recurring_availability_rules {
    bigint id
  }
  slots {
    bigint id
  }
  specialization_search_terms {
    bigint specialization_id
  }
  specializations {
    bigint id
  }
  user_external_identities {
    bigint id
  }
  user_sessions {
    character_varying sid
  }
  users {
    bigint id
  }
  users ||..o{ account_verification_challenges : "user_id"
  appointments ||..o{ appointment_document_shares : "appointment_id_patient_id"
  patient_documents ||..o{ appointment_document_shares : "document_id_patient_id"
  users |o..o{ appointments : "cancelled_by_user_id"
  patient_profiles ||..o{ appointments : "patient_id"
  appointments |o..o{ appointments : "rescheduled_from_appointment_id"
  slots ||..o{ appointments : "slot_id"
  users ||..o{ article_moderation_events : "actor_user_id"
  health_articles ||..o{ article_moderation_events : "article_id"
  article_revisions ||..o{ article_moderation_events : "article_id_revision_id"
  health_articles ||..o{ article_revisions : "article_id"
  article_categories ||..o{ article_revisions : "category_id"
  users ||..o{ article_revisions : "created_by_user_id"
  doctor_profiles ||..o{ availability_blocks : "doctor_id"
  recurring_availability_rules |o..o{ availability_blocks : "recurring_rule_id"
  doctor_profiles ||..o{ availability_exceptions : "doctor_id"
  appointments |o..o{ booking_payments : "appointment_id"
  doctor_profiles ||..o{ booking_payments : "doctor_id"
  patient_profiles ||..o{ booking_payments : "patient_id"
  users |o..o{ booking_payments : "refund_initiated_by_user_id"
  slots ||..o{ booking_payments : "slot_id"
  consultations ||..o{ consultation_prescription_items : "consultation_id"
  medicines |o..o{ consultation_prescription_items : "medicine_id"
  appointments ||..o| consultations : "appointment_id"
  users |o..o{ doctor_credential_audit_events : "actor_user_id"
  users ||..o{ doctor_credential_audit_events : "doctor_id"
  doctor_profiles ||..o{ doctor_credential_documents : "doctor_id"
  users ||--o| doctor_profiles : "user_id"
  doctor_profiles ||--o{ doctor_specializations : "doctor_id"
  specializations ||--o{ doctor_specializations : "specialization_id"
  users ||..o{ doctor_verification_reviews : "reviewed_by_user_id"
  doctor_verifications ||..o{ doctor_verification_reviews : "verification_id"
  doctor_profiles ||..o| doctor_verifications : "doctor_id"
  users |o..o{ doctor_verifications : "reviewed_by_user_id"
  users ||..o{ document_audit_logs : "actor_user_id"
  appointments |o..o{ document_audit_logs : "appointment_id"
  users |o..o{ health_articles : "archived_by_user_id"
  doctor_profiles ||..o{ health_articles : "author_doctor_id"
  article_categories |o..o{ health_articles : "category_id"
  article_revisions |o..o{ health_articles : "id_published_revision_number"
  users |o..o{ health_articles : "reviewed_by_user_id"
  medical_news_sources ||..o{ medical_news_items : "source_id"
  medicine_payments ||--o{ medicine_entitlement_reservations : "payment_id"
  consultation_prescription_items ||--o{ medicine_entitlement_reservations : "prescription_item_id"
  medicines ||--o{ medicine_inventory_reservations : "medicine_id"
  medicine_payments ||--o{ medicine_inventory_reservations : "payment_id"
  medicines ||..o{ medicine_order_items : "medicine_id"
  medicine_orders ||..o{ medicine_order_items : "order_id"
  users |o..o{ medicine_orders : "cancelled_by_user_id"
  patient_profiles ||..o{ medicine_orders : "patient_id"
  medicine_orders |o..o| medicine_payments : "order_id"
  patient_profiles ||..o{ medicine_payments : "patient_id"
  medicine_order_items ||..o{ medicine_prescription_allocations : "order_item_id"
  consultation_prescription_items ||..o{ medicine_prescription_allocations : "prescription_item_id"
  users ||..o{ notifications : "recipient_user_id"
  users ||..o{ password_reset_tokens : "user_id"
  patient_profiles ||..o{ patient_documents : "patient_id"
  users ||--o| patient_profiles : "user_id"
  doctor_profiles ||..o{ recurring_availability_rules : "doctor_id"
  availability_blocks ||..o{ slots : "availability_block_id"
  specializations ||--o{ specialization_search_terms : "specialization_id"
  users ||..o{ user_external_identities : "user_id"
```

Cardinality marker direction and identifying/non-identifying notation follow the [official Mermaid ER syntax](https://mermaid.js.org/syntax/entityRelationshipDiagram). PK/FK metadata determines solid identifying versus dashed non-identifying links; only the first attribute is shown per entity, with complete columns in the schema inventory.
