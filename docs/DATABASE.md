# Database and migrations

The repository defines 24 ordered migrations and 45 public tables including `pgmigrations`. The 30 November 2026 [schema inventory](evidence/schema-inventory.json) describes the 44-table migration-23 snapshot. Migration 24 is described below. Its connected schema has yet to be verified.

## Tables

| Table | Columns |
| --- | --- |
| account_verification_challenges | id, user_id, channel, target_value, token_digest, token_salt, attempts, max_attempts, expires_at, consumed_at, created_at |
| appointment_document_shares | id, document_id, appointment_id, patient_id, shared_at, revoked_at |
| appointments | id, patient_id, slot_id, rescheduled_from_appointment_id, status, fee_snapshot, cancelled_by_user_id, cancellation_reason, cancelled_at, ready_at, no_show_marked_at, created_at, updated_at, room_opened_at |
| article_categories | id, slug, name_en, name_hi, display_order, created_at |
| article_cover_objects | key, content_type, size_bytes, data, created_at |
| article_moderation_events | id, article_id, revision_id, article_version, action, from_status, to_status, reason, actor_user_id, created_at |
| article_revisions | id, article_id, revision_number, article_version, category_id, language, title, summary, body_markdown, cover_image_key, cover_image_mime, cover_image_size_bytes, cover_image_alt, change_type, created_by_user_id, created_at |
| availability_blocks | id, doctor_id, start_at, end_at, effective_fee, created_at, updated_at, recurring_rule_id |
| availability_exceptions | id, doctor_id, exception_date, all_day, start_time, end_time, created_at, removed_at, exception_group_id |
| booking_payments | id, patient_id, doctor_id, slot_id, appointment_id, idempotency_key, provider, mode, status, refund_status, amount_paise, fee_snapshot_inr, currency, razorpay_order_id, razorpay_payment_id, razorpay_refund_id, failure_code, failure_reason, reservation_expires_at, captured_at, refund_requested_at, refunded_at, created_at, updated_at, refunded_paise, refund_failure_reason, refund_initiated_by_user_id, refund_initiated_at, refund_attempt_id, refund_attempt_provider_id, refund_legacy_review_required |
| booking_processed_refunds | provider_refund_id (primary key), booking_payment_id (restrict-delete foreign key to booking_payments), amount_paise (positive), currency (INR), recorded_at |
| consultation_prescription_items | id, consultation_id, position, medicine_name, dosage, frequency, duration, instructions, created_at, medicine_id, authorized_quantity |
| consultations | id, appointment_id, started_at, finished_at, created_at, updated_at, notes, follow_up_interval, follow_up_unit, follow_up_target_at |
| doctor_credential_audit_events | id, doctor_id, actor_user_id, document_id, document_type, event_type, created_at |
| doctor_credential_documents | id, doctor_id, document_type, filename, mime_type, byte_size, content, created_at |
| doctor_profiles | user_id, qualification, experience_years, bio, clinic_name, clinic_city, clinic_district, default_fee, created_at, updated_at, clinic_state |
| doctor_specializations | doctor_id, specialization_id |
| doctor_verification_reviews | id, verification_id, submission_version, decision, registration_number, issuing_authority, reason, reviewed_by_user_id, reviewed_at |
| doctor_verifications | id, doctor_id, registration_number, issuing_authority, status, rejection_reason, submitted_at, reviewed_by_user_id, reviewed_at, created_at, updated_at, version |
| document_audit_logs | id, actor_user_id, actor_role, action, document_id, appointment_id, created_at |
| google_auth_nonces | nonce_hash, session_id, expires_at, consumed_at, created_at |
| health_articles | id, author_doctor_id, category_id, language, title, summary, body_markdown, cover_image_key, cover_image_mime, cover_image_size_bytes, cover_image_alt, status, version, published_revision_number, rejection_reason, archive_reason, submitted_at, reviewed_by_user_id, reviewed_at, published_at, last_edited_after_publish_at, archived_by_user_id, archived_at, created_at, updated_at |
| medical_news_items | id, source_id, external_guid, canonical_url, title, summary, category, language, published_at, fetched_at, created_at, updated_at |
| medical_news_sources | id, source_key, name, attribution_label, feed_url, homepage_url, default_category, language, is_active, etag, last_modified_header, last_fetched_at, last_success_at, consecutive_failures, last_error_code, created_at, updated_at |
| medicine_entitlement_reservations | payment_id, prescription_item_id, quantity |
| medicine_inventory_reservations | payment_id, medicine_id, quantity |
| medicine_order_items | id, order_id, medicine_id, quantity, medicine_name_snapshot, medicine_name_hi_snapshot, manufacturer_snapshot, strength_snapshot, dosage_form_snapshot, selling_unit_snapshot, unit_price_snapshot, line_total, prescription_classification_snapshot, created_at |
| medicine_orders | id, patient_id, idempotency_key, checkout_payload_hash, status, total_amount, confirmed_at, processing_at, shipped_at, delivered_at, cancelled_by_user_id, cancellation_reason, cancelled_at, created_at, updated_at |
| medicine_payment_webhook_events | event_id, event_type, processed_at |
| medicine_payments | id, patient_id, idempotency_key, payload_hash, payload, amount_paise, currency, mode, status, expires_at, provider_order_id, provider_payment_id, order_id, captured_currency, captured_amount_paise, failure_code, refund_status, provider_refund_id, refund_failure_code, created_at, updated_at |
| medicine_prescription_allocations | id, order_item_id, prescription_item_id, allocated_quantity, released_at, created_at |
| medicines | id, name, name_hi, manufacturer, strength, dosage_form, category, description, description_hi, prescription_classification, selling_unit, price, stock_quantity, image_path, is_active, created_at, updated_at |
| notifications | id, recipient_user_id, type, message, is_read, action_path, created_at |
| password_reset_tokens | id, user_id, token_digest, expires_at, consumed_at, created_at |
| patient_documents | id, patient_id, filename, mime_type, byte_size, content, created_at |
| patient_profiles | user_id, date_of_birth, gender, city, district, blood_group, allergies, created_at, updated_at, state |
| payment_webhook_events | id, provider, event_id, event_type, razorpay_order_id, razorpay_payment_id, processed_at |
| pgmigrations | id, name, run_on |
| recurring_availability_rules | id, doctor_id, weekdays, start_time, end_time, starts_on, ends_on, effective_fee, status, materialized_through, created_at, updated_at |
| slots | id, availability_block_id, start_at, end_at, is_active, created_at |
| specialization_search_terms | specialization_id, term |
| specializations | id, name, created_at |
| user_external_identities | id, user_id, provider, provider_subject, provider_email, created_at |
| user_sessions | sid, sess, expire |
| users | id, full_name, email, password_hash, role, is_enabled, created_at, updated_at, email_verified_at, mobile_number, mobile_verified_at, onboarding_required |

## Ordering and preservation

Migrations are ordered by timestamp/name, tracked in pgmigrations and serialized by the migration runner. The inventory above describes the November 2026 checkpoint. The final migration in source adds appointment reservation and refund protections. Do not edit previously applied migrations or run a down/reset to repeat a task.

| Order | Migration |
| --- | --- |
| 1 | 1788175200000_create-public-discovery-schema.js |
| 2 | 1788175300000_create-authentication-schema.js |
| 3 | 1788175400000_create-appointment-booking-schema.js |
| 4 | 1788775500000_create-consultation-lifecycle.js |
| 5 | 1789375600000_add-consultation-clinical-workspace.js |
| 6 | 1790000000000_add_search_aliases.js |
| 7 | 1790100000000_add-recurring-availability-rules.js |
| 8 | 1790200000000_add-availability-exceptions.js |
| 9 | 1790300000000_add-availability-exception-groups.js |
| 10 | 1790400000000_secure-doctor-verification.js |
| 11 | 1790500000000_add-patient-medical-documents.js |
| 12 | 1790700000000_add-account-verification-and-recovery.js |
| 13 | 1790800000000_add-google-identity.js |
| 14 | 1790900000000_add-doctor-credential-documents.js |
| 15 | 1791000000000_add-profile-state-columns.js |
| 16 | 1791100000000_add-durable-google-nonces.js |
| 17 | 1792100000000_add-booking-payments.js |
| 18 | 1792100000100_add-payment-refund-tracking.js |
| 19 | 1792200000000_create-medicine-marketplace-schema.js |
| 20 | 1792300000000_create-health-articles-schema.js |
| 21 | 1792400000000_create-medical-news-schema.js |
| 22 | 1792500000000_create-article-cover-objects.js |
| 23 | 1792600000000_add-medicine-payments.js |
| 24 | 1792700000000_harden-booking-payments.js |

### Migration 24 preflight

After verifying the approved target and its exact ordered migration-23 ledger, run these aggregate queries inside a read-only transaction. Review the results before authorizing migration 24. Pause payment writes for the migration and ensure a target-bound backup has been verified and can be restored.

```sql
SELECT count(*) AS slots_with_overlapping_live_holds
FROM (
  SELECT slot_id FROM booking_payments
  WHERE status IN ('created', 'checkout_started', 'uncertain')
    AND reservation_expires_at > clock_timestamp()
  GROUP BY slot_id HAVING count(*) > 1
) conflicts;

SELECT
  count(*) FILTER (WHERE status IN ('created', 'checkout_started', 'uncertain')
    AND reservation_expires_at <= clock_timestamp()) AS expired_holds,
  count(*) FILTER (WHERE refunded_paise > 0 AND refunded_paise < amount_paise) AS legacy_partial_refunds,
  count(*) FILTER (WHERE refund_status = 'refund_pending') AS pending_refunds,
  count(*) FILTER (WHERE failure_code IN ('WEBHOOK_AMOUNT_CURRENCY_MISMATCH', 'PAYMENT_ORDER_MISMATCH'))
    AS mismatch_review_cases
FROM booking_payments;
```

Resolve overlapping live holds before migration. Review pending refunds and record their reconciliation plan before changing the application version. The migration locks `booking_payments`, expires only stale holds, adds a unique slot index that includes uncertain holds, and flags legacy partial refunds for review. It preserves appointment rows, payment amounts, and recorded refund totals. It creates an empty `booking_processed_refunds` ledger with one row per confirmed provider refund ID and adds nullable fields for tracking in-flight refund responses. There is no provider call or inferred refund history.

The migration is forward-only. A duplicate live hold aborts the transactional migration. For post-commit recovery, use the verified backup and an owner-approved [restore procedure](PRODUCTION-DATABASE-MIGRATION-PREPARATION.md). Production finalization grants the application role ledger `SELECT` and `INSERT` only. The provisioner and PUBLIC have no ledger access. A migration-24 backup must include its table definition and data entry.

## Important relationships and invariants

Users own role-specific profiles. Doctor approval is separate from profile existence. Availability blocks own slots; appointments reference a Patient and slot; consultation/prescription records reference that appointment. Appointment-specific shares connect existing owned Patient documents; they do not duplicate medical blobs. Doctor credential/audit tables are separate from Patient clinical documents.

Booking payments preserve quoted fees, reservations, authoritative capture/refund states and webhook deduplication. Medicine orders/items preserve historical price/product snapshots; prescription allocations track consumed quantities. Pending medicine payments own separate stock and entitlement reservations. Row locks and application transactions coordinate concurrency; constraints protect referenced identities/status/money/quantity ranges. Cart quantities and processed prescription synchronization markers remain browser-local; financial reservations and final orders are server/database records.

Articles reference categories and author Doctors, with revisions and moderation events. PostgreSQL article_cover_objects store durable validated cover bytes. News sources/items are a separate cached editorial feed. Private document bytea and hashes must not be exported into public examples. user_sessions is deliberately database-backed and must exist before startup.

See [diagrams](DIAGRAMS.md) for the complete FK graph. Ownership, payment capture and expiry rules span services and transactions; a foreign key alone does not authorize an operation. Development records are not test fixtures.

## Operator commands

For a deliberately configured disposable local installation only: npm --prefix server run migrate:up. For a production operation, first review each pending SQL change, target identity, effects/dependencies/order, reversibility and verified backup/recovery plan, then obtain explicit owner approval of that exact operation. Only then use npm run migrate:production with securely injected environment. Production supports forward migration only. No migration is part of normal startup or coordinated seeding.

Local development is the existing postgres database on port 55459, not a replacement medreach database. Tests require explicit loopback medreach_test and a restricted role; see [testing](TESTING.md). New demo fixtures and protected deployment provisioning are documented in [synthetic data](SYNTHETIC-DATA.md).
