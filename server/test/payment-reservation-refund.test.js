import { describe, expect, it, vi } from 'vitest'
import { createPaymentRepository } from '../src/data-access/payment.repository.js'
import { createPaymentService } from '../src/services/payment.service.js'

const paymentId = 'pay_fixture'
const orderId = 'order_fixture'
const baseRow = {
  id: 1, doctor_id: 2, patient_id: 3, slot_id: 4, razorpay_payment_id: paymentId,
  status: 'captured', currency: 'INR', amount_paise: 50000, refund_status: 'refund_pending',
  refunded_paise: 0, refund_attempt_id: 'attempt_fixture',
}
const firstRefund = { id: 'refund_first', paymentId, amount: 12000, currency: 'INR', status: 'processed' }

function refundFixture(initial = {}) {
  let row = { ...baseRow, ...initial }
  const ledger = new Map()
  const query = vi.fn(async (sql, params = []) => {
    if (sql.startsWith('SELECT * FROM booking_payments') || sql.includes('SELECT id FROM booking_payments')) return { rows: [row] }
    if (sql.includes('SELECT id FROM users')) return { rows: [{ id: 5 }] }
    if (sql.includes('SELECT booking_payment_id')) return { rows: [ledger.get(params[0])].filter(Boolean) }
    if (sql.includes('INSERT INTO booking_processed_refunds')) {
      const [id, booking_payment_id, amount_paise, currency] = params
      ledger.set(id, { booking_payment_id, amount_paise, currency })
      return { rows: [{ provider_refund_id: id }] }
    }
    if (sql.includes('INSERT INTO payment_webhook_events')) return { rows: [{ id: 1 }] }
    if (sql.includes('SET refunded_paise')) {
      const [, refunded_paise, refund_status, razorpay_refund_id, refund_attempt_id, refund_attempt_provider_id] = params
      row = { ...row, refunded_paise, refund_status, razorpay_refund_id, refund_attempt_id, refund_attempt_provider_id }
      return { rows: [row] }
    }
    return { rows: [] }
  })
  const client = { query, release: vi.fn() }
  const repository = createPaymentRepository(() => ({ connect: async () => client }))
  function webhook(refund, eventId) {
    return repository.markRefundProcessed({ webhook: { eventId, eventType: 'refund.processed', paymentId }, refund })
  }
  return { repository, ledger, query, webhook, state: () => row }
}

describe('Appointment refund accounting', () => {
  it('counts each provider refund once even after a newer partial refund', async () => {
    const fixture = refundFixture({ refund_status: 'refund_required', refund_attempt_id: null })
    await fixture.webhook(firstRefund, 'delivery_1')
    await fixture.webhook({ ...firstRefund, id: 'refund_second', amount: 7000 }, 'delivery_2')
    await fixture.webhook(firstRefund, 'delivery_3')
    expect(fixture.state()).toMatchObject({ refunded_paise: 19000, refund_status: 'partially_refunded' })
    expect(fixture.ledger.size).toBe(2)
  })

  it.each(['pending', 'failed', 'processed'])('preserves a confirmed total after delayed %s response', async status => {
    const fixture = refundFixture({ refund_attempt_provider_id: firstRefund.id })
    await fixture.webhook(firstRefund, 'delivery_1')
    const result = await fixture.repository.completeAdminRefund({
      paymentId: baseRow.id, attemptId: baseRow.refund_attempt_id, refund: { ...firstRefund, status },
    })
    expect(result).toMatchObject({ refunded_paise: 12000, refund_status: 'partially_refunded', refund_attempt_id: null })
    expect(fixture.ledger.size).toBe(1)
  })

  it('holds an unrelated in-flight refund while recording an external partial refund', async () => {
    const fixture = refundFixture({ refund_attempt_provider_id: 'refund_pending_fixture' })
    await fixture.webhook(firstRefund, 'delivery_1')
    expect(fixture.state()).toMatchObject({ refunded_paise: 12000, refund_status: 'refund_pending' })
    expect(fixture.state().refund_attempt_provider_id).toBe('refund_pending_fixture')
  })

  it.each([{ amount: 50001 }, { amount: '12000' }, { paymentId: 'pay_other' },
    { id: '' }, { currency: 'USD' }, { status: 'unknown' }])('rejects invalid refund evidence %j', async changes => {
    const fixture = refundFixture()
    await expect(fixture.webhook({ ...firstRefund, ...changes }, 'delivery_1')).rejects.toMatchObject({ code: 'REFUND_DETAILS_MISMATCH' })
    expect(fixture.ledger.size).toBe(0)
    expect(fixture.query).toHaveBeenCalledWith('ROLLBACK')
  })

  it.each([{ failure_code: 'WEBHOOK_AMOUNT_CURRENCY_MISMATCH' }, { refund_legacy_review_required: true }])(
    'blocks provider refunds when reconciliation is required %j', async changes => {
      const { repository } = refundFixture({ refund_status: 'refund_required', ...changes })
      const createRefund = vi.fn()
      const service = createPaymentService({ repository, provider: { createRefund } })
      await expect(service.issueAdminRefund({ paymentId: 1, adminId: 5 })).rejects.toMatchObject({ code: 'REFUND_REVIEW_REQUIRED' })
      expect(createRefund).not.toHaveBeenCalled()
    },
  )

  it('keeps a malformed provider response pending for reconciliation', async () => {
    const repository = {
      beginAdminRefund: vi.fn().mockResolvedValue(baseRow),
      completeAdminRefund: vi.fn(),
      failAdminRefund: vi.fn(),
    }
    const service = createPaymentService({
      repository,
      provider: { createRefund: async () => ({ ...firstRefund, amount: 60000 }) },
    })
    await expect(service.issueAdminRefund({ paymentId: 1, adminId: 5 }))
      .rejects.toMatchObject({ code: 'REFUND_OUTCOME_UNCERTAIN', status: 503 })
    expect(repository.completeAdminRefund).not.toHaveBeenCalled()
    expect(repository.failAdminRefund).toHaveBeenCalledWith(expect.objectContaining({
      attemptId: baseRow.refund_attempt_id, uncertain: true,
    }))
  })
})

describe('Appointment slot holds', () => {
  it.each([[true, true], [false, false]])('routes a capture to refund review after locking (future %s, other hold %s)', async (isFuture, reserved) => {
    const query = vi.fn(async (sql, values) => {
      if (sql.includes('SELECT bp.*')) return { rows: [{ ...baseRow, status: 'expired' }] }
      if (sql.includes('FOR UPDATE OF s,')) return { rows: [{
        id: baseRow.slot_id, is_active: true, is_future: true, doctor_is_enabled: true,
        doctor_email: 'doctor@example.test', verification_status: 'approved',
      }] }
      if (sql.includes('AS is_reserved')) {
        expect(sql).toContain("'uncertain'")
        expect(sql).toContain('start_at > clock_timestamp()')
        expect(values).toEqual([baseRow.slot_id, baseRow.id])
        return { rows: [{ is_future: isFuture, is_reserved: reserved, is_booked: false }] }
      }
      if (sql.includes('UPDATE booking_payments')) return { rows: [{ ...baseRow, refund_status: 'refund_required' }] }
      return { rows: [] }
    })
    const repository = createPaymentRepository(() => ({ connect: async () => ({ query, release() {} }) }))
    await expect(repository.confirmCapturedPayment({ paymentId: baseRow.id, razorpayPaymentId: paymentId, razorpayOrderId: orderId }))
      .resolves.toMatchObject({ outcome: 'RECONCILIATION_REQUIRED', payment: { refund_status: 'refund_required' } })
    const statements = query.mock.calls.map(([sql]) => sql)
    expect(statements.findIndex(sql => sql.includes('AS is_reserved'))).toBeGreaterThan(statements.findIndex(sql => sql.includes('FOR UPDATE OF s,')))
    expect(statements.some(sql => sql.includes('INSERT INTO appointments'))).toBe(false)
  })
})
