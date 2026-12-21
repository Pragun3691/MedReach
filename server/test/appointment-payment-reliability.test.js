import { describe, expect, it, vi } from 'vitest'
import { createPaymentRepository } from '../src/data-access/payment.repository.js'
import { createPaymentService } from '../src/services/payment.service.js'
import { createRazorpayProvider } from '../src/services/razorpay.service.js'

const orderId = 'order_fixture'
const paymentId = 'pay_fixture'
const row = {
  id: 1, patient_id: 2, doctor_id: 3, slot_id: 4, status: 'checkout_started',
  razorpay_order_id: orderId, amount_paise: 50000, currency: 'INR',
  reservation_expires_at: new Date(Date.now() + 600000),
}
const payment = { id: paymentId, orderId, amount: 50000, currency: 'INR', status: 'captured' }
const verify = { patientId: 2, razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: 'mock' }
const orderRequest = { patientId: 2, slotId: 4, idempotencyKey: 'booking-fixture' }

function delivery(overrides = {}) {
  const { orderId: order_id, ...entity } = payment
  return {
    rawBodyBuffer: Buffer.from(JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { ...entity, order_id, ...overrides } } },
    })),
    signature: 'mock',
    eventIdHeader: 'event_fixture',
  }
}

function setupOrder({ reconcile = false } = {}) {
  const reservation = { ...row, status: reconcile ? 'uncertain' : 'created', razorpay_order_id: null }
  const repository = {
    findByIdempotencyKey: vi.fn().mockResolvedValue(reconcile ? reservation : null),
    findUnresolvedForSlot: vi.fn().mockResolvedValue(null),
    createSlotReservation: vi.fn().mockResolvedValue({ payment: reservation }),
    attachOrder: vi.fn().mockResolvedValue(null),
    findByOrderId: vi.fn().mockResolvedValue(null),
    markOrderUncertain: vi.fn(),
  }
  const order = { id: orderId, amount: 50000, currency: 'INR' }
  const provider = {
    getClientConfig: () => ({ enabled: true, paymentRequired: true }),
    createOrder: vi.fn().mockResolvedValue(order),
    findOrderByReceipt: vi.fn().mockResolvedValue({ ...order, receipt: 'medreach_pay_1' }),
    fetchOrderPayments: vi.fn().mockResolvedValue([]),
  }
  return { repository, provider, service: createPaymentService({ repository, provider }) }
}

describe('Appointment payment reliability', () => {
  it.each([false, true])('requires a persisted association for checkout (receipt recovery %s)', async reconcile => {
    const { repository, provider, service } = setupOrder({ reconcile })
    await expect(service.createOrder(orderRequest)).rejects.toMatchObject({ code: 'PAYMENT_ORDER_UNCERTAIN' })
    expect(repository.findByOrderId).toHaveBeenCalledWith(orderId)
    expect(repository.markOrderUncertain).toHaveBeenCalledOnce()
    expect(provider.createOrder).toHaveBeenCalledTimes(reconcile ? 0 : 1)
  })

  it('reads back a matching association when the write acknowledgement is lost', async () => {
    const { repository, service } = setupOrder()
    repository.attachOrder.mockRejectedValueOnce(new Error('lost acknowledgement'))
    repository.findByOrderId.mockResolvedValueOnce(row)
    await expect(service.createOrder(orderRequest)).resolves.toMatchObject({
      payment: { razorpayOrderId: orderId }, checkout: { orderId },
    })
    expect(repository.markOrderUncertain).not.toHaveBeenCalled()
  })

  it.each([{ id: 'pay_other' }, { orderId: 'order_other' }, { status: 'authorized' },
    { amount: 50001 }, { amount: '50000' }, { currency: 'USD' }])(
    'rejects an invalid fetched payment %j', async overrides => {
      const repository = { findByOrderId: vi.fn().mockResolvedValue(row), confirmCapturedPayment: vi.fn() }
      const provider = { verifyCheckoutSignature: () => true, fetchPayment: async () => ({ ...payment, ...overrides }) }
      await expect(createPaymentService({ repository, provider }).verifyAndConfirm(verify)).rejects.toMatchObject({ status: 409 })
      expect(repository.confirmCapturedPayment).not.toHaveBeenCalled()
    },
  )

  it('rejects string amounts from the provider HTTP response without coercing them', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ...payment, order_id: orderId, amount: '50000' }))
    const provider = createRazorpayProvider({
      RAZORPAY_KEY_ID: 'rzp_test_fixture',
      RAZORPAY_KEY_SECRET: 'synthetic',
    }, fetchMock)
    vi.spyOn(provider, 'verifyCheckoutSignature').mockReturnValue(true)
    const repository = { findByOrderId: vi.fn().mockResolvedValue(row), confirmCapturedPayment: vi.fn() }
    const service = createPaymentService({ repository, provider })
    await expect(service.verifyAndConfirm(verify)).rejects.toMatchObject({ code: 'PAYMENT_AMOUNT_MISMATCH' })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(repository.confirmCapturedPayment).not.toHaveBeenCalled()
  })

  it.each([{ id: null }, { order_id: null }, { status: 'authorized' }, { amount: 0 },
    { amount: '50000' }, { currency: 'inr' }])('rejects invalid signed capture fields %j', async overrides => {
    const repository = { confirmCapturedPayment: vi.fn() }
    const service = createPaymentService({ repository, provider: { verifyWebhookSignature: () => true } })
    await expect(service.handleWebhook(delivery(overrides))).rejects.toMatchObject({ code: 'WEBHOOK_PAYLOAD_INVALID' })
    expect(repository.confirmCapturedPayment).not.toHaveBeenCalled()
  })

  it('does not mark an early delivery and rolls back a transient failure before identical retry', async () => {
    let associated = false
    let fail = true
    let pendingEvent = false
    let committedEvent = false
    const client = {
      release: vi.fn(),
      query: vi.fn(async sql => {
        if (sql === 'COMMIT') { committedEvent ||= pendingEvent; pendingEvent = false }
        if (sql === 'ROLLBACK') pendingEvent = false
        if (sql.startsWith('SELECT id FROM booking_payments')) return { rows: associated ? [{ id: row.id }] : [] }
        if (sql.includes('INSERT INTO payment_webhook_events')) {
          if (committedEvent) return { rows: [] }
          pendingEvent = true
          return { rows: [{ id: 1 }] }
        }
        if (sql.includes('SELECT bp.*')) {
          if (fail) throw new Error('transient database failure')
          return { rows: [row] }
        }
        if (sql.includes('UPDATE booking_payments')) return { rows: [row] }
        return { rows: [] }
      }),
    }
    const repository = createPaymentRepository(() => ({ connect: async () => client }))
    const service = createPaymentService({ repository, provider: { verifyWebhookSignature: () => true } })
    const message = delivery({ amount: 49999 })
    await expect(service.handleWebhook(message)).rejects.toMatchObject({ status: 503 })
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO payment_webhook_events'))).toBe(false)
    associated = true
    await expect(service.handleWebhook(message)).rejects.toThrow('transient database failure')
    expect(client.query).toHaveBeenCalledWith('ROLLBACK')
    expect(committedEvent).toBe(false)
    fail = false
    await expect(service.handleWebhook(message)).resolves.toMatchObject({ reconciliationRequired: true })
    await expect(service.handleWebhook(message)).resolves.toMatchObject({ duplicate: true })
    expect(committedEvent).toBe(true)
    expect(client.query.mock.calls.filter(([sql]) => sql.includes('UPDATE booking_payments'))).toHaveLength(1)
  })

  it.each(['payment.failed', 'refund.processed'])('rolls back the event if the %s update fails', async eventType => {
    const client = {
      release: vi.fn(),
      query: vi.fn(async sql => {
        if (sql.startsWith('SELECT id FROM booking_payments')) return { rows: [{ id: row.id }] }
        if (sql.includes('INSERT INTO payment_webhook_events')) return { rows: [{ id: 1 }] }
        if (sql.startsWith('SELECT * FROM booking_payments')) return { rows: [{
          ...row, status: 'captured', refund_status: 'refund_required', refunded_paise: 0, razorpay_payment_id: paymentId,
        }] }
        if (sql.includes('INSERT INTO booking_processed_refunds')) return { rows: [{ provider_refund_id: 'refund_fixture' }] }
        if (sql.includes('UPDATE booking_payments')) throw new Error('transient update failure')
        return { rows: [] }
      }),
    }
    const repository = createPaymentRepository(() => ({ connect: async () => client }))
    const service = createPaymentService({ repository, provider: { verifyWebhookSignature: () => true } })
    const payload = eventType === 'payment.failed'
      ? { payment: { entity: { id: paymentId, order_id: orderId } } }
      : { refund: { entity: { id: 'refund_fixture', payment_id: paymentId, amount: 50000, currency: 'INR', status: 'processed' } } }
    await expect(service.handleWebhook({
      rawBodyBuffer: Buffer.from(JSON.stringify({ event: eventType, payload })),
      signature: 'mock',
      eventIdHeader: 'update_failure_fixture',
    })).rejects.toThrow('transient update failure')
    const statements = client.query.mock.calls.map(([sql]) => sql)
    expect(statements.slice(0, 3)).toEqual([
      'BEGIN', expect.stringContaining('FOR UPDATE'), expect.stringContaining('INSERT INTO payment_webhook_events'),
    ])
    expect(statements.at(-2)).toContain('UPDATE booking_payments')
    expect(statements.at(-1)).toBe('ROLLBACK')
    expect(client.release).toHaveBeenCalledOnce()
  })
})
