export const shorthands = undefined

export function up(pgm) {
  pgm.addColumns('booking_payments', {
    refunded_paise: { type: 'integer', notNull: true, default: 0 },
    refund_failure_reason: { type: 'text', notNull: false },
    refund_initiated_by_user_id: {
      type: 'bigint',
      notNull: false,
      references: 'users(id)',
      onDelete: 'RESTRICT',
    },
    refund_initiated_at: { type: 'timestamptz', notNull: false },
  })

  pgm.dropConstraint('booking_payments', 'booking_payments_status_valid')
  pgm.addConstraint(
    'booking_payments',
    'booking_payments_status_valid',
    "CHECK (status IN ('created', 'checkout_started', 'uncertain', 'captured', 'failed', 'expired', 'cancelled_checkout', 'reconciliation_required'))",
  )

  pgm.dropConstraint('booking_payments', 'booking_payments_refund_status_valid')
  pgm.addConstraint(
    'booking_payments',
    'booking_payments_refund_status_valid',
    "CHECK (refund_status IN ('none', 'refund_required', 'refund_pending', 'refund_failed', 'partially_refunded', 'refunded'))",
  )

  pgm.addConstraint(
    'booking_payments',
    'booking_payments_refunded_paise_valid',
    'CHECK (refunded_paise >= 0 AND refunded_paise <= amount_paise)',
  )
}

export function down() {
  throw new Error('Payment refund tracking migration is forward-only')
}
