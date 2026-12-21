export function up(pgm) {
  pgm.sql(`
    ALTER TABLE booking_payments
      ADD COLUMN refund_attempt_id uuid,
      ADD COLUMN refund_attempt_provider_id varchar(100),
      ADD COLUMN refund_legacy_review_required boolean NOT NULL DEFAULT false;

    UPDATE booking_payments
       SET status = 'expired', updated_at = clock_timestamp()
     WHERE status IN ('created', 'checkout_started', 'uncertain')
       AND reservation_expires_at <= clock_timestamp();

    CREATE UNIQUE INDEX booking_payments_held_slot_unique ON booking_payments(slot_id)
      WHERE status IN ('created', 'checkout_started', 'uncertain');

    -- The old aggregate and last refund ID cannot reconstruct every historic refund.
    UPDATE booking_payments SET refund_legacy_review_required = true
      WHERE refunded_paise > 0 AND refunded_paise < amount_paise;

    CREATE TABLE booking_processed_refunds (
      provider_refund_id varchar(100) PRIMARY KEY,
      booking_payment_id bigint NOT NULL REFERENCES booking_payments(id) ON DELETE RESTRICT,
      amount_paise integer NOT NULL CHECK (amount_paise > 0),
      currency varchar(3) NOT NULL CHECK (currency = 'INR'),
      recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX booking_processed_refunds_payment_idx ON booking_processed_refunds(booking_payment_id);
  `)
}

export function down() {
  throw new Error('Booking refund history is forward-only; restore a verified backup for recovery.')
}
