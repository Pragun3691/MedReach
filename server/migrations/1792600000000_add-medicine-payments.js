// Additive, forward-only: historical simulated orders deliberately have no payment.
export function up(pgm) {
  pgm.sql(`
    CREATE TABLE medicine_payments (
      id bigserial PRIMARY KEY,
      patient_id bigint NOT NULL REFERENCES patient_profiles(user_id),
      idempotency_key varchar(100) NOT NULL CHECK(length(idempotency_key) BETWEEN 16 AND 100),
      payload_hash char(64) NOT NULL CHECK(payload_hash ~ '^[a-f0-9]{64}$'),
      payload jsonb NOT NULL,
      amount_paise bigint NOT NULL CHECK(amount_paise BETWEEN 1 AND 9999999999),
      currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
      mode text NOT NULL DEFAULT 'test' CHECK(mode='test'),
      status text NOT NULL DEFAULT 'creating' CHECK(status IN
        ('creating','uncertain','checkout_started','failed','cancelled','captured','reconciliation_required')),
      expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '10 minutes',
      provider_order_id text UNIQUE,
      provider_payment_id text UNIQUE,
      order_id bigint UNIQUE REFERENCES medicine_orders(id),
      captured_currency text,
      captured_amount_paise bigint CHECK(captured_amount_paise>0),
      failure_code text,
      refund_status text NOT NULL DEFAULT 'none' CHECK(refund_status IN
        ('none','refund_required','refund_pending','refund_failed','refunded')),
      provider_refund_id text UNIQUE,
      refund_failure_code text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(patient_id,idempotency_key),
      CHECK(jsonb_typeof(payload)='object'),
      CHECK(order_id IS NULL OR (status='captured' AND provider_payment_id IS NOT NULL)),
      CHECK(status<>'captured' OR order_id IS NOT NULL),
      CHECK(status<>'checkout_started' OR provider_order_id IS NOT NULL),
      CHECK(status NOT IN ('captured','reconciliation_required') OR
        (provider_payment_id IS NOT NULL AND captured_amount_paise IS NOT NULL AND captured_currency IS NOT NULL)),
      CHECK(refund_status='none' OR status IN ('captured','reconciliation_required')),
      CHECK(refund_status<>'refunded' OR provider_refund_id IS NOT NULL)
    );
    CREATE TABLE medicine_inventory_reservations (
      payment_id bigint NOT NULL REFERENCES medicine_payments(id),
      medicine_id bigint NOT NULL REFERENCES medicines(id),
      quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000),
      PRIMARY KEY(payment_id,medicine_id)
    );
    CREATE INDEX medicine_inventory_reservations_medicine ON medicine_inventory_reservations(medicine_id);
    CREATE TABLE medicine_entitlement_reservations (
      payment_id bigint NOT NULL REFERENCES medicine_payments(id),
      prescription_item_id bigint NOT NULL REFERENCES consultation_prescription_items(id),
      quantity integer NOT NULL CHECK(quantity>0),
      PRIMARY KEY(payment_id,prescription_item_id)
    );
    CREATE INDEX medicine_entitlement_reservations_prescription ON medicine_entitlement_reservations(prescription_item_id);
    CREATE TABLE medicine_payment_webhook_events (
      event_id text PRIMARY KEY,
      event_type text NOT NULL,
      processed_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
  `)
}
export function down() { throw new Error('Medicine payment history is forward-only; restore a verified backup for recovery.') }
