export const shorthands = undefined

export function up(pgm) {
  // Provisional MedReach Booking Payments range (1792100000000-1792199999999);
  // avoids the Health Hub reserved range (1792000000000-1792099999999).
  pgm.createTable('booking_payments', {
    id: { type: 'bigserial', primaryKey: true },
    patient_id: {
      type: 'bigint',
      notNull: true,
      references: 'patient_profiles(user_id)',
      onDelete: 'RESTRICT',
    },
    doctor_id: {
      type: 'bigint',
      notNull: true,
      references: 'doctor_profiles(user_id)',
      onDelete: 'RESTRICT',
    },
    slot_id: {
      type: 'bigint',
      notNull: true,
      references: 'slots(id)',
      onDelete: 'RESTRICT',
    },
    appointment_id: {
      type: 'bigint',
      notNull: false,
      references: 'appointments(id)',
      onDelete: 'RESTRICT',
    },
    idempotency_key: { type: 'varchar(120)', notNull: false },
    provider: { type: 'varchar(30)', notNull: true, default: 'razorpay' },
    mode: { type: 'varchar(10)', notNull: true, default: 'test' },
    status: { type: 'varchar(40)', notNull: true, default: 'created' },
    refund_status: { type: 'varchar(30)', notNull: true, default: 'none' },
    amount_paise: { type: 'integer', notNull: true },
    fee_snapshot_inr: { type: 'numeric(10,2)', notNull: true },
    currency: { type: 'char(3)', notNull: true, default: 'INR' },
    razorpay_order_id: { type: 'varchar(100)', notNull: false },
    razorpay_payment_id: { type: 'varchar(100)', notNull: false },
    razorpay_refund_id: { type: 'varchar(100)', notNull: false },
    failure_code: { type: 'varchar(80)', notNull: false },
    failure_reason: { type: 'text', notNull: false },
    reservation_expires_at: { type: 'timestamptz', notNull: true },
    captured_at: { type: 'timestamptz', notNull: false },
    refund_requested_at: { type: 'timestamptz', notNull: false },
    refunded_at: { type: 'timestamptz', notNull: false },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  })

  pgm.addConstraint('booking_payments', 'booking_payments_mode_test_only', "CHECK (mode = 'test')")
  pgm.addConstraint(
    'booking_payments',
    'booking_payments_status_valid',
    "CHECK (status IN ('created', 'checkout_started', 'captured', 'failed', 'expired', 'cancelled_checkout', 'reconciliation_required'))",
  )
  pgm.addConstraint(
    'booking_payments',
    'booking_payments_refund_status_valid',
    "CHECK (refund_status IN ('none', 'refund_required', 'refunded'))",
  )
  pgm.addConstraint('booking_payments', 'booking_payments_amount_positive', 'CHECK (amount_paise > 0 AND fee_snapshot_inr > 0)')
  pgm.addConstraint('booking_payments', 'booking_payments_currency_inr', "CHECK (currency = 'INR')")

  pgm.createIndex('booking_payments', ['slot_id'], {
    name: 'booking_payments_active_slot_unique',
    unique: true,
    where: "status IN ('created', 'checkout_started')",
  })
  pgm.createIndex('booking_payments', ['razorpay_order_id'], {
    name: 'booking_payments_razorpay_order_unique',
    unique: true,
    where: 'razorpay_order_id IS NOT NULL',
  })
  pgm.createIndex('booking_payments', ['razorpay_payment_id'], {
    name: 'booking_payments_razorpay_payment_unique',
    unique: true,
    where: 'razorpay_payment_id IS NOT NULL',
  })
  pgm.createIndex('booking_payments', ['appointment_id'], {
    name: 'booking_payments_appointment_unique',
    unique: true,
    where: 'appointment_id IS NOT NULL',
  })
  pgm.createIndex('booking_payments', ['patient_id', 'idempotency_key'], {
    name: 'booking_payments_patient_idempotency_unique',
    unique: true,
    where: 'idempotency_key IS NOT NULL',
  })
  pgm.createIndex('booking_payments', ['patient_id', { name: 'created_at', sort: 'DESC' }], {
    name: 'booking_payments_patient_created_idx',
  })

  pgm.createTable('payment_webhook_events', {
    id: { type: 'bigserial', primaryKey: true },
    provider: { type: 'varchar(30)', notNull: true, default: 'razorpay' },
    event_id: { type: 'varchar(160)', notNull: true, unique: true },
    event_type: { type: 'varchar(80)', notNull: true },
    razorpay_order_id: { type: 'varchar(100)', notNull: false },
    razorpay_payment_id: { type: 'varchar(100)', notNull: false },
    processed_at: { type: 'timestamptz', notNull: true, default: pgm.func('current_timestamp') },
  })
}

export function down() {
  throw new Error('Booking payments migration is forward-only')
}
