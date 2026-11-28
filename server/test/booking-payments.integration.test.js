import { createHmac } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { down as paymentMigrationDown } from '../migrations/1792100000000_add-booking-payments.js'
import { createApp } from '../src/app.js'
import { getPool } from '../src/db/pool.js'
import { hashPassword } from '../src/security/password.js'
import { createPaymentService } from '../src/services/payment.service.js'
import { createRazorpayProvider } from '../src/services/razorpay.service.js'

const hasDatabase = Boolean(process.env.DATABASE_URL)

function signCheckout(orderId, paymentId, secret) {
  return createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')
}

function signWebhook(bodyString, secret) {
  return createHmac('sha256', secret).update(Buffer.from(bodyString, 'utf8')).digest('hex')
}

async function getCsrf(agent) {
  const res = await agent.get('/api/auth/csrf').expect(200)
  return res.body.csrfToken
}

describe('Booking payments migration and Razorpay provider guardrails', () => {
  it('keeps migration 1792100000000 forward-only', () => {
    expect(() => paymentMigrationDown()).toThrow(/forward-only/i)
  })

  it('rejects live-mode Razorpay keys and reports unconfigured provider safely', async () => {
    const liveProvider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: 'rzp_live_1234567890',
      RAZORPAY_KEY_SECRET: 'live_secret_not_allowed',
    })
    expect(liveProvider.getClientConfig().enabled).toBe(false)
    await expect(liveProvider.createOrder({ amountPaise: 50000, receipt: 'r1' })).rejects.toMatchObject({
      status: 503,
      code: 'PAYMENT_LIVE_MODE_DISABLED',
    })

    const unconfigured = createRazorpayProvider({ PAYMENT_PROVIDER: 'razorpay' })
    expect(unconfigured.getClientConfig()).toEqual({
      enabled: false,
      provider: null,
      mode: 'test',
      keyId: null,
    })
    await expect(unconfigured.createOrder({ amountPaise: 50000, receipt: 'r2' })).rejects.toMatchObject({
      status: 503,
      code: 'PAYMENT_PROVIDER_UNAVAILABLE',
    })
  })
})

describe.skipIf(!hasDatabase)('Booking payments PostgreSQL & API integration', () => {
  let pool
  let doctorId
  let paidSlotId
  let freeSlotId
  const testKeyId = 'rzp_test_medreach123'
  const testKeySecret = 'test_key_secret_for_vitest_only'
  const testWebhookSecret = 'test_webhook_secret_for_vitest_only'

  function createMockedApp(fetchImpl) {
    const provider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testKeySecret,
      RAZORPAY_WEBHOOK_SECRET: testWebhookSecret,
    }, fetchImpl)
    return createApp({
      payments: createPaymentService({ provider }),
    })
  }

  beforeAll(async () => {
    pool = getPool()
  })

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE payment_webhook_events, booking_payments, notifications, appointments, slots, availability_blocks, doctor_verifications, doctor_specializations, doctor_profiles, patient_profiles, specializations, user_sessions, users RESTART IDENTITY CASCADE',
    )

    const spec = await pool.query("INSERT INTO specializations (name) VALUES ('General Medicine') RETURNING id")
    const specId = spec.rows[0].id
    const pwHash = await hashPassword('MedReachTest2026!')

    const docUser = await pool.query(
      "INSERT INTO users (full_name, email, password_hash, role, is_enabled) VALUES ('Dr. Payment Test', 'doc.pay@example.test', $1, 'doctor', TRUE) RETURNING id",
      [pwHash],
    )
    doctorId = Number(docUser.rows[0].id)
    await pool.query(
      "INSERT INTO doctor_profiles (user_id, qualification, experience_years, default_fee) VALUES ($1, 'MBBS, MD', 10, 500.00)",
      [doctorId],
    )
    await pool.query('INSERT INTO doctor_specializations (doctor_id, specialization_id) VALUES ($1, $2)', [doctorId, specId])
    await pool.query(
      "INSERT INTO doctor_verifications (doctor_id, registration_number, issuing_authority, status, submitted_at, reviewed_by_user_id, reviewed_at) VALUES ($1, 'REG-PAY-1', 'Test Council', 'approved', NOW(), $1, NOW())",
      [doctorId],
    )

    const paidBlock = await pool.query(
      "INSERT INTO availability_blocks (doctor_id, start_at, end_at, effective_fee) VALUES ($1, NOW() + INTERVAL '2 days', NOW() + INTERVAL '2 days 1 hour', 500.00) RETURNING id",
      [doctorId],
    )
    const paidSlot = await pool.query(
      "INSERT INTO slots (availability_block_id, start_at, end_at, is_active) VALUES ($1, NOW() + INTERVAL '2 days', NOW() + INTERVAL '2 days 30 minutes', TRUE) RETURNING id",
      [paidBlock.rows[0].id],
    )
    paidSlotId = Number(paidSlot.rows[0].id)

    const freeBlock = await pool.query(
      "INSERT INTO availability_blocks (doctor_id, start_at, end_at, effective_fee) VALUES ($1, NOW() + INTERVAL '3 days', NOW() + INTERVAL '3 days 1 hour', 0.00) RETURNING id",
      [doctorId],
    )
    const freeSlot = await pool.query(
      "INSERT INTO slots (availability_block_id, start_at, end_at, is_active) VALUES ($1, NOW() + INTERVAL '3 days', NOW() + INTERVAL '3 days 30 minutes', TRUE) RETURNING id",
      [freeBlock.rows[0].id],
    )
    freeSlotId = Number(freeSlot.rows[0].id)
  })

  afterAll(async () => {
    await pool.query(
      'TRUNCATE payment_webhook_events, booking_payments, notifications, appointments, slots, availability_blocks, doctor_verifications, doctor_specializations, doctor_profiles, patient_profiles, specializations, user_sessions, users RESTART IDENTITY CASCADE',
    )
  })

  async function registerAndLoginPatient(app, email, name = 'Patient Pay') {
    const agent = request.agent(app)
    await agent.post('/api/auth/register/patient').send({
      fullName: name,
      email,
      password: 'PatientPassword2026!',
    }).expect(201)
    await agent.post('/api/auth/login').send({
      email,
      password: 'PatientPassword2026!',
    }).expect(200)
    const csrf = await getCsrf(agent)
    return { agent, csrf }
  }

  it('completes paid booking with server-authoritative fee, idempotency, payment details, and refund-required cancellation', async () => {
    let orderCounter = 0
    const mockFetch = async (url, init) => {
      if (url.endsWith('/orders')) {
        orderCounter += 1
        const body = JSON.parse(init.body)
        expect(body.amount).toBe(50000)
        expect(body.currency).toBe('INR')
        return new Response(JSON.stringify({ id: `order_test_${orderCounter}`, amount: 50000, currency: 'INR', status: 'created' }), { status: 200 })
      }
      if (url.includes('/payments/')) {
        return new Response(JSON.stringify({ id: 'pay_test_1', order_id: 'order_test_1', amount: 50000, currency: 'INR', status: 'captured' }), { status: 200 })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }
    const app = createMockedApp(mockFetch)
    const patient = await registerAndLoginPatient(app, 'pat1@example.test')
    const otherPatient = await registerAndLoginPatient(app, 'pat2@example.test', 'Other Patient')

    // Client cannot pass tampered amount/currency
    await patient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patient.csrf)
      .send({ slotId: paidSlotId, amountPaise: 100 })
      .expect(400)

    // Idempotent order creation reuses same order
    const order1 = await patient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patient.csrf)
      .send({ slotId: paidSlotId, idempotencyKey: 'idem-key-123456' })
      .expect(201)
    expect(order1.body.checkout.orderId).toBe('order_test_1')
    expect(order1.body.checkout.amountPaise).toBe(50000)

    const orderRetry = await patient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patient.csrf)
      .send({ slotId: paidSlotId, idempotencyKey: 'idem-key-123456' })
      .expect(201)
    expect(orderRetry.body.checkout.orderId).toBe('order_test_1')
    expect(orderCounter).toBe(1)

    // Concurrent booking by second patient is blocked while reservation is active
    await otherPatient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', otherPatient.csrf)
      .send({ slotId: paidSlotId })
      .expect(409)

    // Wrong patient cannot verify or view payment
    await otherPatient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', otherPatient.csrf)
      .send({
        razorpayOrderId: 'order_test_1',
        razorpayPaymentId: 'pay_test_1',
        razorpaySignature: signCheckout('order_test_1', 'pay_test_1', testKeySecret),
      })
      .expect(404)

    await otherPatient.agent.get(`/api/payments/${order1.body.payment.id}`).expect(404)

    // Invalid signature rejected without confirming appointment
    await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({
        razorpayOrderId: 'order_test_1',
        razorpayPaymentId: 'pay_test_1',
        razorpaySignature: '0'.repeat(64),
      })
      .expect(400)

    // Valid signature & authoritative payment verification confirms appointment
    const verified = await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({
        razorpayOrderId: 'order_test_1',
        razorpayPaymentId: 'pay_test_1',
        razorpaySignature: signCheckout('order_test_1', 'pay_test_1', testKeySecret),
      })
      .expect(200)
    const appointmentId = verified.body.appointmentId
    expect(appointmentId).toBeGreaterThan(0)

    // Duplicate verification returns idempotently without creating a second appointment
    const verifyAgain = await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({
        razorpayOrderId: 'order_test_1',
        razorpayPaymentId: 'pay_test_1',
        razorpaySignature: signCheckout('order_test_1', 'pay_test_1', testKeySecret),
      })
      .expect(200)
    expect(verifyAgain.body.appointmentId).toBe(appointmentId)

    // Appointment detail includes payment info; cancelling sets refund_required honestly
    const detail = await patient.agent.get(`/api/appointments/${appointmentId}`).expect(200)
    expect(detail.body.appointment.payment).toMatchObject({
      status: 'captured',
      refundStatus: 'none',
      amountPaise: 50000,
      razorpayOrderId: 'order_test_1',
      razorpayPaymentId: 'pay_test_1',
    })

    const cancelled = await patient.agent.post(`/api/appointments/${appointmentId}/cancel`)
      .send({ reason: 'Cannot attend' })
      .expect(200)
    expect(cancelled.body.appointment.status).toBe('cancelled')
    expect(cancelled.body.appointment.payment.refundStatus).toBe('refund_required')
  })

  it('rejects order mismatch, amount mismatch, currency mismatch, uncaptured payment, and provider timeout', async () => {
    let providerResponse = { id: 'pay_bad', order_id: 'order_wrong', amount: 50000, currency: 'INR', status: 'captured' }
    let failOrder = false
    const app = createMockedApp(async url => {
      if (url.endsWith('/orders')) {
        if (failOrder) throw new Error('ETIMEDOUT')
        return new Response(JSON.stringify({ id: 'order_check_1', amount: 50000, currency: 'INR', status: 'created' }), { status: 200 })
      }
      return new Response(JSON.stringify(providerResponse), { status: 200 })
    })
    const patient = await registerAndLoginPatient(app, 'pat.mismatch@example.test')

    // Provider timeout releases slot reservation cleanly
    failOrder = true
    await patient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patient.csrf)
      .send({ slotId: paidSlotId })
      .expect(503)

    failOrder = false
    await patient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patient.csrf)
      .send({ slotId: paidSlotId })
      .expect(201)

    const sig = signCheckout('order_check_1', 'pay_bad', testKeySecret)

    // Order mismatch
    const r1 = await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({ razorpayOrderId: 'order_check_1', razorpayPaymentId: 'pay_bad', razorpaySignature: sig })
      .expect(409)
    expect(r1.body.error.code).toBe('PAYMENT_ORDER_MISMATCH')

    // Amount mismatch
    providerResponse = { id: 'pay_bad', order_id: 'order_check_1', amount: 100, currency: 'INR', status: 'captured' }
    const r2 = await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({ razorpayOrderId: 'order_check_1', razorpayPaymentId: 'pay_bad', razorpaySignature: sig })
      .expect(409)
    expect(r2.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH')

    // Currency mismatch
    providerResponse = { id: 'pay_bad', order_id: 'order_check_1', amount: 50000, currency: 'USD', status: 'captured' }
    const r3 = await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({ razorpayOrderId: 'order_check_1', razorpayPaymentId: 'pay_bad', razorpaySignature: sig })
      .expect(409)
    expect(r3.body.error.code).toBe('PAYMENT_CURRENCY_MISMATCH')

    // Uncaptured (authorized only)
    providerResponse = { id: 'pay_bad', order_id: 'order_check_1', amount: 50000, currency: 'INR', status: 'authorized' }
    const r4 = await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({ razorpayOrderId: 'order_check_1', razorpayPaymentId: 'pay_bad', razorpaySignature: sig })
      .expect(409)
    expect(r4.body.error.code).toBe('PAYMENT_NOT_CAPTURED')
  })

  it('handles checkout cancellation, reservation expiry, late payment reconciliation, webhooks, and free booking regression', async () => {
    let orderSeq = 0
    const makeApp = () => createMockedApp(async url => {
      if (url.endsWith('/orders')) {
        orderSeq += 1
        return new Response(JSON.stringify({ id: `order_late_${orderSeq}`, amount: 50000, currency: 'INR', status: 'created' }), { status: 200 })
      }
      return new Response(JSON.stringify({ id: 'pay_late_1', order_id: 'order_late_2', amount: 50000, currency: 'INR', status: 'captured' }), { status: 200 })
    })

    const app = makeApp()
    const patA = await registerAndLoginPatient(app, 'pat.a@example.test', 'Patient A')
    const patB = await registerAndLoginPatient(app, 'pat.b@example.test', 'Patient B')

    // Free slot rejects payment order creation and books directly via /api/appointments
    const freeOrder = await patA.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patA.csrf)
      .send({ slotId: freeSlotId })
      .expect(409)
    expect(freeOrder.body.error.code).toBe('FREE_SLOT_NO_PAYMENT')
    await patA.agent.post('/api/appointments').send({ slotId: freeSlotId }).expect(201)

    // Checkout cancellation releases slot immediately
    const cancelledOrder = await patA.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patA.csrf)
      .send({ slotId: paidSlotId })
      .expect(201)
    await patA.agent.post(`/api/payments/${cancelledOrder.body.payment.id}/cancel-checkout`)
      .set('X-CSRF-Token', patA.csrf)
      .send({})
      .expect(200)

    // Patient B reserves, then reservation expires, then Patient A reserves & captures first
    const patBOrder = await patB.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patB.csrf)
      .send({ slotId: paidSlotId })
      .expect(201)
    await pool.query("UPDATE booking_payments SET reservation_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [patBOrder.body.payment.id])

    const patAOrder = await patA.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patA.csrf)
      .send({ slotId: paidSlotId })
      .expect(201)

    // Simulate backend restart before webhook arrives for Patient A
    const restartedApp = makeApp()
    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_a_webhook', order_id: patAOrder.body.checkout.orderId, amount: 50000, currency: 'INR', status: 'captured' } } },
    })

    // Forged webhook signature rejected
    await request(restartedApp)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', '0'.repeat(64))
      .send(webhookBody)
      .expect(401)

    // Valid webhook confirms Patient A's appointment
    const wh1 = await request(restartedApp)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'evt_1')
      .set('X-Razorpay-Signature', signWebhook(webhookBody, testWebhookSecret))
      .send(webhookBody)
      .expect(200)
    expect(wh1.body.confirmed).toBe(true)

    // Duplicate webhook deduplicated
    const whDup = await request(restartedApp)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'evt_1')
      .set('X-Razorpay-Signature', signWebhook(webhookBody, testWebhookSecret))
      .send(webhookBody)
      .expect(200)
    expect(whDup.body.duplicate).toBe(true)

    // Late payment for Patient B's expired order triggers reconciliation_required + refund_required without double-booking
    const lateVerify = await patB.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patB.csrf)
      .send({
        razorpayOrderId: patBOrder.body.checkout.orderId,
        razorpayPaymentId: 'pay_late_1',
        razorpaySignature: signCheckout(patBOrder.body.checkout.orderId, 'pay_late_1', testKeySecret),
      })
      .expect(409)
    expect(lateVerify.body.error.code).toBe('SLOT_UNAVAILABLE_REFUND_REQUIRED')

    const patBPayment = await patB.agent.get(`/api/payments/${patBOrder.body.payment.id}`).expect(200)
    expect(patBPayment.body.payment.status).toBe('reconciliation_required')
    expect(patBPayment.body.payment.refundStatus).toBe('refund_required')

    // Refund processed webhook updates refund_status to refunded
    const refundBody = JSON.stringify({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_test_1', payment_id: 'pay_late_1' } } },
    })
    await request(restartedApp)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'evt_refund_1')
      .set('X-Razorpay-Signature', signWebhook(refundBody, testWebhookSecret))
      .send(refundBody)
      .expect(200)

    const patBRefunded = await patB.agent.get(`/api/payments/${patBOrder.body.payment.id}`).expect(200)
    expect(patBRefunded.body.payment.refundStatus).toBe('refunded')
    expect(patBRefunded.body.payment.razorpayRefundId).toBe('rfnd_test_1')
  })
})
