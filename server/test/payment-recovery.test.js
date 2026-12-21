import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { createMedicinePaymentRepository } from '../src/data-access/medicine-payment.repository.js'
import { createPaymentRepository } from '../src/data-access/payment.repository.js'
import { AppError } from '../src/errors/app-error.js'
import { errorHandler } from '../src/middleware/error-handler.js'
import { createMedicinePaymentService } from '../src/services/medicine-payment.service.js'
import { createPaymentService } from '../src/services/payment.service.js'
import { createRazorpayProvider } from '../src/services/razorpay.service.js'

const credentials = { RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'synthetic' }
const attempt = { patientId: 2, slotId: 4, idempotencyKey: 'booking-fixture' }
const openRow = {
  id: 11, patient_id: 2, slot_id: 4, doctor_id: 3, status: 'created',
  amount_paise: 50000, currency: 'INR', reservation_expires_at: new Date(Date.now() + 600000),
}
const order = { id: 'order_fixture', receipt: 'medreach_pay_11', amount: 50000, currency: 'INR' }
const capture = { id: 'pay_fixture', orderId: order.id, amount: 50000, currency: 'INR', status: 'captured' }
const failedPayment = { ...capture, status: 'failed' }
const unattemptedOrder = { ...order, status: 'created', amountPaid: 0, amountDue: 50000, attempts: 0 }
const preparedRefund = {
  ...openRow, status: 'captured', refund_status: 'refund_pending',
  razorpay_payment_id: capture.id, refund_attempt_id: 'fixture-attempt',
}

function bookingFixture() {
  const repository = {
    findByIdempotencyKey: vi.fn().mockResolvedValue(openRow),
    findByIdForPatient: vi.fn().mockResolvedValue(openRow),
    findUnresolvedForSlot: vi.fn().mockResolvedValue(null),
    markOrderUncertain: vi.fn(),
    markOrderMismatchReconciliation: vi.fn(),
    attachOrder: vi.fn().mockResolvedValue({ ...openRow, razorpay_order_id: order.id, status: 'checkout_started' }),
    createSlotReservation: vi.fn().mockResolvedValue({ payment: openRow }),
    confirmCapturedPayment: vi.fn().mockResolvedValue({
      outcome: 'CONFIRMED', appointmentId: 45, payment: { ...openRow, status: 'captured', appointment_id: 45 },
    }),
  }
  const provider = {
    getClientConfig: () => ({ enabled: true, paymentRequired: true }),
    createOrder: vi.fn(),
    findOrderByReceipt: vi.fn().mockResolvedValue(order),
    fetchOrder: vi.fn().mockResolvedValue(unattemptedOrder),
    fetchOrderPayments: vi.fn().mockResolvedValue([capture]),
  }
  const appointments = { findById: vi.fn().mockResolvedValue(null) }
  return { repository, provider, service: createPaymentService({ repository, provider, appointments }) }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Booking payment recovery', () => {
  it.each([
    ['unattempted', [], unattemptedOrder],
    ['failed', [failedPayment], { ...unattemptedOrder, status: 'attempted', attempts: 1 }],
  ])('only resumes an expired attempt on the original order with fresh %s evidence', async (evidence, candidates, providerOrder) => {
    const { service, provider, repository } = bookingFixture()
    const original = {
      ...openRow, idempotency_key: attempt.idempotencyKey, status: 'expired', razorpay_order_id: order.id,
      reservation_expires_at: new Date(0),
    }
    repository.findByIdempotencyKey.mockResolvedValue(original)
    repository.createSlotReservation.mockResolvedValue({
      payment: { ...original, status: 'checkout_started', reservation_expires_at: openRow.reservation_expires_at },
    })
    provider.fetchOrderPayments.mockResolvedValue(candidates)
    provider.fetchOrder.mockResolvedValue(providerOrder)
    const result = await service.reconcile(attempt)
    expect(result).toMatchObject({ checkoutRetry: evidence, reservationExpired: true })
    expect(result.checkout).toBeUndefined()
    expect(repository.createSlotReservation).not.toHaveBeenCalled()

    await expect(service.createOrder({ ...attempt, resume: evidence })).resolves.toMatchObject({
      payment: { id: openRow.id }, checkout: { orderId: order.id },
    })
    expect(repository.createSlotReservation).toHaveBeenCalledExactlyOnceWith({ ...attempt, resumePaymentId: openRow.id })
    expect(provider.fetchOrder).toHaveBeenCalledTimes(2)
    expect(provider.createOrder).not.toHaveBeenCalled()
  })

  it.each([
    { status: 'paid' }, { attempts: 1 }, { amountPaid: 1 }, { id: 'order_other' }, { currency: 'USD' },
  ])('treats contradictory provider order evidence as recovery-only: %j', async changes => {
    const { service, provider, repository } = bookingFixture()
    provider.fetchOrderPayments.mockResolvedValue([])
    provider.fetchOrder.mockResolvedValue({ ...unattemptedOrder, ...changes })
    const result = await service.reconcile(attempt)
    expect(result.checkoutRetry).toBeUndefined()
    const continued = await service.createOrder({ ...attempt, resume: 'unattempted' })
    expect(continued.checkout).toBeUndefined()
    expect(repository.createSlotReservation).not.toHaveBeenCalled()
    expect(provider.createOrder).not.toHaveBeenCalled()
  })

  it('keeps resume recovery-only when the failed payment evidence is missing on the fresh read', async () => {
    const { service, repository, provider } = bookingFixture()
    provider.fetchOrderPayments.mockResolvedValue([])
    expect((await service.createOrder({ ...attempt, resume: 'failed' })).checkout).toBeUndefined()
    expect(repository.createSlotReservation).not.toHaveBeenCalled()
  })

  it('completes a capture found at the start of a resume without renewal or a new order', async () => {
    const { service, provider, repository } = bookingFixture()
    const result = await service.createOrder({ ...attempt, resume: 'failed' })
    expect(result.appointmentId).toBe(45)
    expect(result.checkout).toBeUndefined()
    expect(repository.createSlotReservation).not.toHaveBeenCalled()
    expect(provider.createOrder).not.toHaveBeenCalled()
  })

  it('never creates a replacement when the resumed key has no owner-scoped row', async () => {
    const { service, provider, repository } = bookingFixture()
    repository.findByIdempotencyKey.mockResolvedValue(null)
    await expect(service.createOrder({ ...attempt, resume: 'failed' })).rejects.toMatchObject({ code: 'PAYMENT_NOT_FOUND' })
    expect(repository.createSlotReservation).not.toHaveBeenCalled()
    expect(provider.createOrder).not.toHaveBeenCalled()
  })

  it.each([false, true])('returns an older unresolved payment to a fresh browser key (found under lock %s)', async underLock => {
    const { service, provider, repository } = bookingFixture()
    const prior = { ...openRow, status: 'expired', razorpay_order_id: order.id }
    repository.findByIdempotencyKey.mockResolvedValue(null)
    if (underLock) repository.createSlotReservation.mockResolvedValue({ payment: prior, recoveryRequired: true })
    else repository.findUnresolvedForSlot.mockResolvedValue(prior)
    const result = await service.createOrder(attempt)
    expect(result).toMatchObject({ recoveryPaymentId: 11 })
    expect(result.checkout).toBeUndefined()
    expect(repository.findUnresolvedForSlot).toHaveBeenCalledExactlyOnceWith({ patientId: 2, slotId: 4 })
    expect(provider.createOrder).not.toHaveBeenCalled()
  })

  it('keeps an ambiguous first create and empty receipt lookups on the original attempt', async () => {
    const { service, provider, repository } = bookingFixture()
    repository.findByIdempotencyKey.mockResolvedValueOnce(null)
    provider.createOrder.mockRejectedValueOnce(new Error('lost POST response'))
    provider.findOrderByReceipt.mockResolvedValueOnce(null).mockResolvedValueOnce(null)

    await expect(service.createOrder(attempt)).rejects.toMatchObject({ code: 'PAYMENT_ORDER_UNCERTAIN' })
    await expect(service.createOrder(attempt)).rejects.toMatchObject({ code: 'PAYMENT_ORDER_UNCERTAIN' })
    await expect(service.createOrder(attempt)).resolves.toMatchObject({ appointmentId: 45 })
    expect(provider.createOrder).toHaveBeenCalledOnce()
    expect(repository.createSlotReservation).toHaveBeenCalledOnce()
    expect(repository.markOrderUncertain).toHaveBeenCalled()
  })

  it.each(['created', 'uncertain', 'expired'])('recovers a %s association and lost capture callback without checkout', async status => {
    const { service, repository, provider } = bookingFixture()
    repository.findByIdForPatient.mockResolvedValue({ ...openRow, status })
    const result = await service.reconcile({ patientId: 2, paymentId: 11 })
    expect(result.appointmentId).toBe(45)
    expect(result.checkout).toBeUndefined()
    expect(repository.findByIdForPatient).toHaveBeenCalledWith({ patientId: 2, paymentId: 11 })
    expect(repository.attachOrder).toHaveBeenCalledWith({ paymentId: 11, razorpayOrderId: order.id })
    expect(repository.confirmCapturedPayment).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 11, razorpayPaymentId: capture.id }))
    expect(provider.createOrder).not.toHaveBeenCalled()
  })

  it('returns an existing appointment without creating another order, confirming again or opening checkout', async () => {
    const { service, repository, provider } = bookingFixture()
    repository.findByIdempotencyKey.mockResolvedValue({ ...openRow, status: 'captured', appointment_id: 45 })
    expect(await service.createOrder(attempt)).toMatchObject({ appointmentId: 45 })
    expect(repository.confirmCapturedPayment).not.toHaveBeenCalled()
    expect(provider.findOrderByReceipt).not.toHaveBeenCalled()
    expect(provider.createOrder).not.toHaveBeenCalled()
  })

  it('checks the original receipt after a failed attachment and failed read-back', async () => {
    const { service, repository, provider } = bookingFixture()
    repository.findByIdempotencyKey.mockResolvedValueOnce(null)
    repository.attachOrder.mockRejectedValueOnce(new Error('lost database connection'))
    repository.findByOrderId = vi.fn().mockRejectedValueOnce(new Error('read-back failed'))
    provider.createOrder.mockResolvedValueOnce(order)
    await expect(service.createOrder(attempt)).rejects.toMatchObject({ code: 'PAYMENT_ORDER_UNCERTAIN' })
    await expect(service.reconcile(attempt)).resolves.toMatchObject({ appointmentId: 45 })
    expect(provider.createOrder).toHaveBeenCalledOnce()
  })

  it.each([[{ ...capture, status: 'authorized' }], [capture, { ...capture, id: 'pay_second' }]])(
    'holds ambiguous provider payment evidence %j', async (...args) => {
      const { service, repository, provider } = bookingFixture()
      provider.fetchOrderPayments.mockResolvedValue(args)
      await expect(service.reconcile(attempt)).rejects.toMatchObject({ code: 'PAYMENT_CAPTURE_UNCERTAIN' })
      expect(repository.confirmCapturedPayment).not.toHaveBeenCalled()
      expect(provider.createOrder).not.toHaveBeenCalled()
    },
  )

  it('requires exact capture amount and currency and records the mismatch for manual review', async () => {
    const { service, repository, provider } = bookingFixture()
    provider.fetchOrderPayments.mockResolvedValue([{ ...capture, amount: 40000, currency: 'USD' }])
    await expect(service.reconcile(attempt)).rejects.toMatchObject({ code: 'PAYMENT_AMOUNT_CURRENCY_MISMATCH' })
    expect(repository.confirmCapturedPayment).not.toHaveBeenCalled()
    expect(repository.markOrderMismatchReconciliation).toHaveBeenCalledWith(expect.objectContaining({
      paymentId: 11, razorpayPaymentId: capture.id,
    }))
  })

  it('requires Patient role and CSRF and uses the session owner before provider access', async () => {
    const { service, repository, provider } = bookingFixture()
    const token = 'a'.repeat(64)
    let role = 'patient'
    repository.findByIdForPatient.mockResolvedValue(null)
    const app = createApp({
      payments: service,
      auth: { async getSessionUser() { return { id: 9, role, isEnabled: true } } },
      sessionMiddleware(req, _res, next) { req.session = { userId: 9, csrfToken: token }; next() },
    })
    const send = () => request(app).post('/api/payments/reconcile')
    await send().send({ paymentId: 11 }).expect(403)
    role = 'doctor'
    await send().set('X-CSRF-Token', token).send({ paymentId: 11 }).expect(403)
    role = 'patient'
    await send().set('X-CSRF-Token', token).send({ paymentId: 11, patientId: 2 }).expect(400)
    await send().set('X-CSRF-Token', token).send({ paymentId: 11 }).expect(404)
    expect(repository.findByIdForPatient).toHaveBeenCalledExactlyOnceWith({ patientId: 9, paymentId: 11 })
    expect(provider.findOrderByReceipt).not.toHaveBeenCalled()
  })

  it('scopes resume by payment ID to the signed-in Patient and rejects the wrong slot', async () => {
    const { service, repository, provider } = bookingFixture()
    const token = 'a'.repeat(64)
    repository.findByIdForPatient.mockResolvedValueOnce(null).mockResolvedValueOnce(openRow)
    const app = createApp({
      payments: service,
      auth: { async getSessionUser() { return { id: 2, role: 'patient', isEnabled: true } } },
      sessionMiddleware(req, _res, next) { req.session = { userId: 2, csrfToken: token }; next() },
    })
    const send = () => request(app).post('/api/payments/orders').set('X-CSRF-Token', token)
    await send().send({ paymentId: 12, slotId: 4, resume: 'unattempted' }).expect(404)
    await send().send({ paymentId: 11, slotId: 9, resume: 'unattempted' }).expect(409)
    expect(repository.findByIdForPatient.mock.calls).toEqual([
      [{ patientId: 2, paymentId: 12 }], [{ patientId: 2, paymentId: 11 }],
    ])
    expect(provider.findOrderByReceipt).not.toHaveBeenCalled()
    expect(provider.createOrder).not.toHaveBeenCalled()
  })
})

describe('Provider request boundaries', () => {
  it('aborts and returns a timeout while reading a stalled response body', async () => {
    vi.useFakeTimers()
    let signal
    const json = vi.fn(() => new Promise(() => {}))
    const provider = createRazorpayProvider(credentials, async (_url, options) => {
      signal = options.signal
      return { ok: true, json }
    }, { timeoutMs: 80 })
    const expected = expect(provider.fetchPayment(capture.id)).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_TIMEOUT' })
    await vi.advanceTimersByTimeAsync(79)
    expect(json).toHaveBeenCalledOnce()
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expected
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    [400, { code: 'BAD_REQUEST_ERROR', reason: 'insufficient_balance' }, false],
    [400, { code: 'BAD_REQUEST_ERROR', reason: 'input_validation_failed' }, true],
    [502, { code: 'BAD_REQUEST_ERROR', reason: 'insufficient_balance' }, true],
  ])('classifies provider refund evidence at HTTP %i (%j)', async (status, error, uncertain) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const upstream = vi.fn(async () => Response.json({
      error: { ...error, description: 'private-provider-context-fixture' },
    }, { status }))
    const provider = createRazorpayProvider(credentials, upstream)
    const repository = {
      beginAdminRefund: vi.fn().mockResolvedValue(preparedRefund),
      failAdminRefund: vi.fn(),
      completeAdminRefund: vi.fn(),
    }
    const service = createPaymentService({ repository, provider })
    await expect(service.issueAdminRefund({ paymentId: 11, adminId: 4 })).rejects.toMatchObject({
      code: uncertain ? 'REFUND_OUTCOME_UNCERTAIN' : 'REFUND_PROVIDER_REJECTED',
    })
    expect(repository.failAdminRefund).toHaveBeenCalledWith(expect.objectContaining({ uncertain }))
    expect(upstream.mock.calls[0][1].headers).not.toHaveProperty('X-Refund-Idempotency')
    expect(warn).toHaveBeenCalledExactlyOnceWith('Payment provider returned an unsuccessful response')
    expect(JSON.stringify(repository.failAdminRefund.mock.calls)).not.toContain('private-provider-context-fixture')
  })

  it('never logs an unexpected application error or serializes its details', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn() }
    errorHandler(new Error('private-application-context-fixture'), {}, response)
    expect(log).toHaveBeenCalledExactlyOnceWith('Unhandled API request error')
    expect(response.status).toHaveBeenCalledWith(500)
    expect(response.json).toHaveBeenCalledWith({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong' } })
  })

  it('rejects multiple order matches for a single receipt', async () => {
    const provider = createRazorpayProvider(credentials, async () => Response.json({
      items: [order, { ...order, id: 'order_duplicate' }],
    }))
    await expect(provider.findOrderByReceipt(order.receipt)).rejects.toMatchObject({ code: 'PAYMENT_ORDER_UNCERTAIN' })
  })

  it('keeps an unreadable response to a refund request uncertain even when the status is 400', async () => {
    const provider = createRazorpayProvider(credentials, async () => new Response('invalid JSON', { status: 400 }))
    const repository = { beginAdminRefund: vi.fn().mockResolvedValue(preparedRefund), failAdminRefund: vi.fn() }
    await expect(createPaymentService({ repository, provider }).issueAdminRefund({ paymentId: 11, adminId: 4 }))
      .rejects.toMatchObject({ code: 'REFUND_OUTCOME_UNCERTAIN' })
    expect(repository.failAdminRefund).toHaveBeenCalledWith(expect.objectContaining({ uncertain: true }))
  })
})

it('blocks an appointment refund retry when its historic failure lacked definitive evidence', async () => {
  const query = vi.fn(async sql => ({
    rows: sql.includes('FROM users') ? [{ id: 4 }] : [{
      ...preparedRefund, refund_status: 'refund_failed', refund_failure_reason: 'A historic error',
    }],
  }))
  const repository = createPaymentRepository(() => ({ connect: async () => ({ query, release() {} }) }))
  const provider = { createRefund: vi.fn() }
  await expect(createPaymentService({ repository, provider }).issueAdminRefund({ paymentId: 11, adminId: 4 }))
    .rejects.toMatchObject({ code: 'REFUND_REVIEW_REQUIRED' })
  expect(provider.createRefund).not.toHaveBeenCalled()
})

it('recovers an expired medicine payment association and capture without creating an order or relaunching checkout', async () => {
  const medicine = { id: 17, status: 'expired', amount_paise: 50000, currency: 'INR' }
  const associated = { ...medicine, provider_order_id: order.id }
  const repository = {
    find: vi.fn().mockResolvedValue(medicine), order: vi.fn().mockResolvedValue(null),
    attach: vi.fn().mockResolvedValue(associated),
    capture: vi.fn().mockResolvedValue({ ...associated, status: 'reconciliation_required', refund_status: 'refund_required' }),
  }
  const provider = {
    getClientConfig: () => ({ enabled: true }),
    findOrderByReceipt: vi.fn().mockResolvedValue({ ...order, receipt: 'mr_med_17' }),
    fetchOrderPayments: vi.fn().mockResolvedValue([capture]),
    createOrder: vi.fn(),
  }
  const result = await createMedicinePaymentService({ repository, provider }).reconcile(2, attempt.idempotencyKey)
  expect(result).toMatchObject({ resolved: true, payment: { refundStatus: 'refund_required' } })
  expect(result.checkout).toBeUndefined()
  expect(repository.find).toHaveBeenCalledExactlyOnceWith({ patientId: 2, key: attempt.idempotencyKey })
  expect(repository.capture).toHaveBeenCalledExactlyOnceWith(17, capture)
  expect(provider.createOrder).not.toHaveBeenCalled()
})

describe('Medicine refund retry', () => {
  function fixture(initial = {}) {
    let row = {
      id: 11, patient_id: 2, refund_status: 'refund_required', provider_payment_id: capture.id,
      captured_currency: 'INR', captured_amount_paise: 50000, ...initial,
    }
    const query = vi.fn(async (sql, values) => {
      if (sql.includes('FROM users') || sql.includes('SELECT patient_id FROM medicine_payments')) return { rows: [row] }
      if (sql.includes('SELECT * FROM medicine_payments')) return { rows: [row] }
      if (sql.includes('provider_refund_id=NULL')) {
        row = { ...row, refund_status: 'refund_pending', provider_refund_id: null, refund_failure_code: null }
      } else if (sql.includes('SET provider_refund_id=$2')) {
        const [, provider_refund_id, status] = values
        row = { ...row, provider_refund_id, refund_status: status === 'processed' ? 'refunded' : 'refund_failed',
          refund_failure_code: status === 'failed' ? 'REFUND_DEFINITIVELY_FAILED' : null }
      } else if (sql.includes('SET refund_status=$2')) {
        const [, refund_status, refund_failure_code] = values
        row = { ...row, refund_status, refund_failure_code }
      }
      return { rows: [row] }
    })
    const repository = createMedicinePaymentRepository(() => ({ query, connect: async () => ({ query, release() {} }) }))
    const provider = { createRefund: vi.fn() }
    return { repository, provider, service: createMedicinePaymentService({ repository, provider }), read: () => row }
  }

  const refund = { id: 'refund_first', paymentId: capture.id, amount: 50000, currency: 'INR', status: 'failed' }

  it('accepts a new refund ID after a validated failed attempt and preserves the processed result', async () => {
    const { service, provider, repository, read } = fixture()
    const completed = { ...refund, status: 'processed', id: 'refund_second' }
    provider.createRefund.mockResolvedValueOnce(refund).mockResolvedValueOnce(completed)
    await expect(service.refund(4, 11)).resolves.toMatchObject({ payment: { refundStatus: 'refund_failed' } })
    expect(read().provider_refund_id).toBe(refund.id)
    await expect(service.refund(4, 11)).resolves.toMatchObject({ payment: { refundStatus: 'refunded' } })
    await repository.refundResult(11, { ...completed, status: 'pending' })
    expect(read()).toMatchObject({ provider_refund_id: completed.id, refund_status: 'refunded' })
    expect(provider.createRefund).toHaveBeenCalledTimes(2)
  })

  it('blocks a second provider request after an ambiguous error', async () => {
    const { service, provider, read } = fixture()
    provider.createRefund.mockRejectedValueOnce(new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'private-fixture'))
    await expect(service.refund(4, 11)).rejects.toMatchObject({ code: 'REFUND_OUTCOME_UNCERTAIN' })
    await expect(service.refund(4, 11)).rejects.toMatchObject({ code: 'REFUND_NOT_ELIGIBLE' })
    expect(read()).toMatchObject({ refund_status: 'refund_pending', refund_failure_code: 'REFUND_OUTCOME_UNCERTAIN' })
    expect(provider.createRefund).toHaveBeenCalledOnce()
  })

  it('requires manual review for historic failed statuses without definite evidence', async () => {
    const { service, provider } = fixture({ refund_status: 'refund_failed', refund_failure_code: 'REFUND_PROVIDER_REJECTED' })
    await expect(service.refund(4, 11)).rejects.toMatchObject({ code: 'REFUND_REVIEW_REQUIRED' })
    expect(provider.createRefund).not.toHaveBeenCalled()
  })

  it('retries a previously verified failed refund that was stored with an old provider ID', async () => {
    const { service, provider, read } = fixture({ refund_status: 'refund_failed', provider_refund_id: refund.id })
    provider.createRefund.mockResolvedValue({ ...refund, status: 'processed', id: 'refund_replacement' })
    await expect(service.refund(4, 11)).resolves.toMatchObject({ payment: { refundStatus: 'refunded' } })
    expect(read().provider_refund_id).toBe('refund_replacement')
  })
})

it('checks wall clock after acquiring the slot lock before creating a paid reservation', async () => {
  const query = vi.fn(async sql => {
    if (sql.includes('SELECT ab.doctor_id')) return { rows: [{ doctor_id: 3 }] }
    if (sql.includes('FOR UPDATE OF s,')) {
      return { rows: [{ id: 4, is_active: true, is_future: true, doctor_is_enabled: true, verification_status: 'approved' }] }
    }
    if (sql.includes('AS is_reserved')) {
      expect(sql).toContain('start_at > clock_timestamp()')
      return { rows: [{ is_future: false, is_booked: false, is_reserved: false }] }
    }
    return { rows: [] }
  })
  const repository = createPaymentRepository(() => ({ connect: async () => ({ query, release() {} }) }))
  await expect(repository.createSlotReservation(attempt)).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' })
  const statements = query.mock.calls.map(([sql]) => sql)
  expect(statements.findIndex(sql => sql.includes('AS is_reserved'))).toBeGreaterThan(statements.findIndex(sql => sql.includes('FOR UPDATE OF s,')))
  expect(statements.some(sql => sql.includes('INSERT INTO booking_payments'))).toBe(false)
})

it.each([true, false])('renews the same booking payment only when no other Patient holds the slot (held %s)', async held => {
  const original = { ...openRow, status: 'expired', razorpay_order_id: order.id }
  const query = vi.fn(async (sql, values) => {
    if (sql.includes('SELECT ab.doctor_id')) return { rows: [{ doctor_id: 3 }] }
    if (sql.includes('WHERE id = $1 AND patient_id = $2')) return { rows: [original] }
    if (sql.includes('FOR UPDATE OF s,')) {
      return { rows: [{ id: 4, doctor_id: 3, start_at: new Date(Date.now() + 600000),
        is_active: true, doctor_is_enabled: true, verification_status: 'approved', default_fee: 500 }] }
    }
    if (sql.includes('AS is_reserved')) return { rows: [{ is_future: true, is_booked: false, is_reserved: held }] }
    if (sql.includes("SET status = 'checkout_started'")) {
      expect(values[0]).toBe(original.id)
      return { rows: [{ ...original, status: 'checkout_started' }] }
    }
    return { rows: [] }
  })
  const repository = createPaymentRepository(() => ({ connect: async () => ({ query, release() {} }) }))
  const result = repository.createSlotReservation({ ...attempt, resumePaymentId: original.id })
  if (held) {
    await expect(result).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    expect(query.mock.calls.some(([sql]) => sql.includes("SET status = 'checkout_started'"))).toBe(false)
  } else {
    await expect(result).resolves.toMatchObject({ payment: { id: original.id, razorpay_order_id: order.id, status: 'checkout_started' } })
  }
  expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO booking_payments'))).toBe(false)
})
