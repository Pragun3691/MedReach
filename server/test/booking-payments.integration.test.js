import { createHmac } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { down as paymentMigrationDown } from '../migrations/1792100000000_add-booking-payments.js'
import { down as refundMigrationDown } from '../migrations/1792100000100_add-payment-refund-tracking.js'
import { createApp } from '../src/app.js'
import { appointmentRepository } from '../src/data-access/appointment.repository.js'
import { createPaymentRepository } from '../src/data-access/payment.repository.js'
import { getPool } from '../src/db/pool.js'
import { assertConnectedTestDatabase } from '../src/config/test-database.js'
import { hashPassword } from '../src/security/password.js'
import { createAppointmentService } from '../src/services/appointment.service.js'
import { createPaymentService } from '../src/services/payment.service.js'
import { createRazorpayProvider } from '../src/services/razorpay.service.js'

const hasDatabase = Boolean(process.env.TEST_DATABASE_URL)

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
  it('keeps migrations 1792100000000 and 1792100000100 forward-only', () => {
    expect(() => paymentMigrationDown()).toThrow(/forward-only/i)
    expect(() => refundMigrationDown()).toThrow(/forward-only/i)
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
      enforcement: 'auto',
      paymentRequired: false,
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

  function createMockedApp(fetchImpl, repository) {
    const provider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testKeySecret,
      RAZORPAY_WEBHOOK_SECRET: testWebhookSecret,
    }, fetchImpl)
    return createApp({
      payments: createPaymentService({ provider, repository }),
    })
  }

  beforeAll(async () => {
    pool = getPool()
    await assertConnectedTestDatabase(pool)
  })

  beforeEach(async () => {
    await assertConnectedTestDatabase(pool)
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

  it('retries an early signed capture and rolls back the event and booking on transient fulfillment failure', async () => {
    let failNotification = true
    const repository = createPaymentRepository(() => ({
      query: pool.query.bind(pool),
      async connect() {
        const client = await pool.connect()
        return {
          release: () => client.release(),
          query(sql, values) {
            if (failNotification && sql.includes('INSERT INTO notifications')) {
              failNotification = false
              return client.query('SELECT 1 / 0')
            }
            return client.query(sql, values)
          },
        }
      },
    }))
    const app = createMockedApp(vi.fn().mockRejectedValue(new Error('unexpected provider call')), repository)
    const email = 'early-payment@example.test'
    await registerAndLoginPatient(app, email)
    const { rows: [patient] } = await pool.query('SELECT id FROM users WHERE email = $1', [email])
    const { payment } = await repository.createSlotReservation({ patientId: patient.id, slotId: paidSlotId })
    const body = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: {
        id: 'pay_early_fixture', order_id: 'order_early_fixture', amount: 50000, currency: 'INR', status: 'captured',
      } } },
    })
    const deliver = () => request(app).post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'early-capture-fixture')
      .set('X-Razorpay-Signature', signWebhook(body, testWebhookSecret))
      .send(body)
    async function counts() {
      return (await pool.query(`SELECT
        (SELECT count(*)::int FROM payment_webhook_events) AS events,
        (SELECT count(*)::int FROM appointments) AS appointments,
        (SELECT count(*)::int FROM notifications WHERE type = 'appointment_booked') AS notifications`)).rows[0]
    }

    await deliver().expect(503).expect(response => {
      expect(response.body.error.code).toBe('WEBHOOK_PAYMENT_NOT_ASSOCIATED')
    })
    expect(await counts()).toEqual({ events: 0, appointments: 0, notifications: 0 })
    await repository.attachOrder({ paymentId: payment.id, razorpayOrderId: 'order_early_fixture' })
    await deliver().expect(500)
    expect(await counts()).toEqual({ events: 0, appointments: 0, notifications: 0 })
    expect(await repository.findByOrderId('order_early_fixture')).toMatchObject({ status: 'checkout_started', appointment_id: null })

    const responses = await Promise.all([deliver().expect(200), deliver().expect(200)])
    expect(responses.map(response => response.body)).toEqual(expect.arrayContaining([
      expect.objectContaining({ confirmed: true }), expect.objectContaining({ duplicate: true }),
    ]))
    expect(await counts()).toEqual({ events: 1, appointments: 1, notifications: 2 })
  })

  it('withholds checkout when the provider order association is not persisted', async () => {
    const repository = createPaymentRepository(() => pool)
    const attachOrder = vi.spyOn(repository, 'attachOrder').mockResolvedValueOnce(null)
    const providerFetch = vi.fn(async () => new Response(JSON.stringify({
      id: 'order_unattached_fixture', amount: 50000, currency: 'INR', status: 'created',
    }), { status: 200 }))
    const app = createMockedApp(providerFetch, repository)
    const { agent, csrf } = await registerAndLoginPatient(app, 'unattached-payment@example.test')
    const response = await agent.post('/api/payments/orders').set('X-CSRF-Token', csrf)
      .send({ slotId: paidSlotId, idempotencyKey: 'unattached-order-fixture' }).expect(503)
    expect(response.body.error.code).toBe('PAYMENT_ORDER_UNCERTAIN')
    expect(response.body.checkout).toBeUndefined()
    expect(attachOrder).toHaveBeenCalledOnce()
    expect(providerFetch).toHaveBeenCalledOnce()
    expect(await repository.findByOrderId('order_unattached_fixture')).toBeNull()
    expect((await pool.query('SELECT status FROM booking_payments')).rows).toEqual([{ status: 'uncertain' }])
  })

  it('hides an uncertain hold, then records late capture for refund without displacing the replacement hold', async () => {
    const repository = createPaymentRepository(() => pool)
    const { createAvailabilityRepository } = await import('../src/data-access/availability.repository.js')
    const app = createMockedApp(vi.fn().mockRejectedValue(new Error('unexpected provider call')), repository)
    const first = 'first-hold@example.test'
    const second = 'second-hold@example.test'
    await registerAndLoginPatient(app, first)
    const other = await registerAndLoginPatient(app, second)
    const patients = (await pool.query('SELECT id FROM users WHERE email IN ($1, $2) ORDER BY email', [first, second])).rows
    const held = (await repository.createSlotReservation({ patientId: patients[0].id, slotId: paidSlotId })).payment
    await repository.markOrderUncertain({ paymentId: held.id, failureCode: 'PAYMENT_ORDER_UNCERTAIN' })
    const { rows: [slot] } = await pool.query(
      "SELECT to_char(start_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day FROM slots WHERE id = $1",
      [paidSlotId],
    )
    const publicSlots = await request(app).get(`/api/doctors/${doctorId}/slots?date=${slot.day}`).expect(200)
    expect(publicSlots.body.items.map(entry => entry.id)).not.toContain(paidSlotId)
    const availability = createAvailabilityRepository(() => pool)
    const doctorSlots = await availability.listForDoctor(doctorId, new Date())
    expect(doctorSlots.find(entry => Number(entry.slot_id) === paidSlotId)?.slot_is_reserved).toBe(true)
    await expect(repository.createSlotReservation({ patientId: patients[1].id, slotId: paidSlotId }))
      .rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    await other.agent.post('/api/appointments').set('X-CSRF-Token', other.csrf).send({ slotId: paidSlotId }).expect(409)

    await repository.attachOrder({ paymentId: held.id, razorpayOrderId: 'order_late_hold_fixture' })
    await pool.query("UPDATE booking_payments SET reservation_expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [held.id])
    const replacement = (await repository.createSlotReservation({ patientId: patients[1].id, slotId: paidSlotId })).payment
    const body = JSON.stringify({
      event: 'payment.captured', payload: { payment: { entity: {
        id: 'pay_late_hold_fixture', order_id: 'order_late_hold_fixture', amount: 50000, currency: 'INR', status: 'captured',
      } } },
    })
    const capture = await request(app).post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json').set('X-Razorpay-Signature', signWebhook(body, testWebhookSecret))
      .send(body).expect(200)
    expect(capture.body.reconciliationRequired).toBe(true)
    expect(await repository.findByOrderId('order_late_hold_fixture')).toMatchObject({
      status: 'reconciliation_required', refund_status: 'refund_required', appointment_id: null,
    })
    expect((await pool.query('SELECT status FROM booking_payments WHERE id = $1', [replacement.id])).rows[0].status).toBe('created')
  })

  it('completes paid booking with server-authoritative fee, idempotency, payment details, and refund-required cancellation', async () => {
    let orderCounter = 0
    const mockFetch = async (url, init) => {
      if (url.endsWith('/orders/order_test_1/payments')) return Response.json({ items: [] })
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

    const cancelled = await patient.agent.post(`/api/appointments/${appointmentId}/cancel`).set("X-CSRF-Token", patient.csrf)
      .send({ reason: 'Cannot attend' })
      .expect(200)
    expect(cancelled.body.appointment.status).toBe('cancelled')
    expect(cancelled.body.appointment.payment.refundStatus).toBe('refund_required')
  })

  it('rejects order mismatch, amount mismatch, currency mismatch, uncaptured payment, and provider timeout', async () => {
    let providerResponse = { id: 'pay_bad', order_id: 'order_wrong', amount: 50000, currency: 'INR', status: 'captured' }
    let receiptFound = false
    let creates = 0
    const app = createMockedApp(async url => {
      if (url.endsWith('/orders')) {
        creates += 1
        throw new Error('ETIMEDOUT')
      }
      if (url.includes('/orders?receipt=')) {
        const receipt = new URL(url).searchParams.get('receipt')
        return Response.json({ items: receiptFound ? [{ id: 'order_check_1', receipt, amount: 50000, currency: 'INR' }] : [] })
      }
      if (url.endsWith('/orders/order_check_1/payments')) return Response.json({ items: [] })
      return new Response(JSON.stringify(providerResponse), { status: 200 })
    })
    const patient = await registerAndLoginPatient(app, 'pat.mismatch@example.test')

    // A timeout keeps the attempt until its receipt becomes visible.
    const booking = { slotId: paidSlotId, idempotencyKey: 'provider-timeout-fixture' }
    await patient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patient.csrf)
      .send(booking)
      .expect(503)

    receiptFound = true
    await patient.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patient.csrf)
      .send(booking)
      .expect(201)
    expect(creates).toBe(1)

    const sig = signCheckout('order_check_1', 'pay_bad', testKeySecret)

    // Order mismatch
    const r1 = await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({ razorpayOrderId: 'order_check_1', razorpayPaymentId: 'pay_bad', razorpaySignature: sig })
      .expect(409)
    expect(r1.body.error.code).toBe('PAYMENT_ORDER_MISMATCH')

    providerResponse = { id: 'pay_other', order_id: 'order_check_1', amount: 50000, currency: 'INR', status: 'captured' }
    await patient.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', patient.csrf)
      .send({ razorpayOrderId: 'order_check_1', razorpayPaymentId: 'pay_bad', razorpaySignature: sig })
      .expect(409).expect(response => {
        expect(response.body.error.code).toBe('PAYMENT_ORDER_MISMATCH')
      })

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
      if (url.endsWith('/orders/order_late_1/payments')) return Response.json({ items: [] })
      if (url.endsWith('/orders/order_late_1')) {
        return Response.json({ id: 'order_late_1', amount: 50000, currency: 'INR', status: 'created', attempts: 0, amount_paid: 0, amount_due: 50000 })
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
    await patA.agent.post('/api/appointments').set("X-CSRF-Token", patA.csrf).send({ slotId: freeSlotId }).expect(201)

    // Checkout cancellation releases slot immediately
    const cancelledOrder = await patA.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patA.csrf)
      .send({ slotId: paidSlotId })
      .expect(201)
    await patA.agent.post(`/api/payments/${cancelledOrder.body.payment.id}/cancel-checkout`)
      .set('X-CSRF-Token', patA.csrf)
      .send({})
      .expect(200)

    // Patient B reserves and expires. Patient A renews the original order and captures first.
    const patBOrder = await patB.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patB.csrf)
      .send({ slotId: paidSlotId })
      .expect(201)
    await pool.query("UPDATE booking_payments SET reservation_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [patBOrder.body.payment.id])

    const patAOrder = await patA.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', patA.csrf)
      .send({ slotId: paidSlotId, paymentId: cancelledOrder.body.payment.id, resume: 'unattempted' })
      .expect(201)
    expect(patAOrder.body.checkout.orderId).toBe(cancelledOrder.body.checkout.orderId)
    expect(orderSeq).toBe(2)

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
      payload: { refund: { entity: { id: 'rfnd_test_1', payment_id: 'pay_late_1', amount: 50000, currency: 'INR', status: 'processed' } } },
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

  it('blocks direct booking bypass, concurrent reservations, missing webhook secret, out-of-order webhooks, unapproved doctors, and unverified contacts', async () => {
    let seq = 0
    const provider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testKeySecret,
      RAZORPAY_WEBHOOK_SECRET: testWebhookSecret,
    }, async url => {
      if (url.endsWith('/orders')) {
        seq += 1
        return new Response(JSON.stringify({ id: `order_sec_${seq}`, amount: 50000, currency: 'INR', status: 'created' }), { status: 200 })
      }
      return new Response(JSON.stringify({ id: 'pay_sec_1', order_id: 'order_sec_1', amount: 50000, currency: 'INR', status: 'captured' }), { status: 200 })
    })

    const app = createApp({
      payments: createPaymentService({ provider }),
      appointments: createAppointmentService(appointmentRepository, () => new Date(), undefined, provider),
    })

    const p1 = await registerAndLoginPatient(app, 'sec1@example.test', 'Sec One')
    const p2 = await registerAndLoginPatient(app, 'sec2@example.test', 'Sec Two')

    // 0. Missing or invalid CSRF tokens are rejected (403 CSRF_INVALID) on all payment mutations
    for (const [path, payload] of [
      ['/api/payments/orders', { slotId: paidSlotId }],
      ['/api/payments/verify', { razorpayOrderId: 'order_x', razorpayPaymentId: 'pay_x', razorpaySignature: 'a'.repeat(64) }],
      ['/api/payments/1/cancel-checkout', {}],
    ]) {
      const noCsrf = await p1.agent.post(path).send(payload).expect(403)
      expect(noCsrf.body.error.code).toBe('CSRF_INVALID')
      const badCsrf = await p1.agent.post(path).set('X-CSRF-Token', 'f'.repeat(64)).send(payload).expect(403)
      expect(badCsrf.body.error.code).toBe('CSRF_INVALID')
    }

    // 1. Direct /api/appointments bypass blocked on paid slot when payment provider is enabled; free slot still allowed
    const bypassAttempt = await p1.agent.post('/api/appointments').set("X-CSRF-Token", p1.csrf).send({ slotId: paidSlotId }).expect(409)
    expect(bypassAttempt.body.error.code).toBe('PAYMENT_REQUIRED')
    const freeBooking = await p1.agent.post('/api/appointments').set("X-CSRF-Token", p1.csrf).send({ slotId: freeSlotId }).expect(201)
    const unpaidReschedule = await p1.agent.post(`/api/appointments/${freeBooking.body.appointment.id}/reschedule`)
      .set('X-CSRF-Token', p1.csrf).send({ slotId: paidSlotId }).expect(409)
    expect(unpaidReschedule.body.error.code).toBe('PAYMENT_REQUIRED')
    expect((await pool.query('SELECT status FROM appointments WHERE id=$1', [freeBooking.body.appointment.id])).rows[0].status).toBe('booked')

    // 2. Concurrent reservation race allows exactly one 201 and one 409
    const [race1, race2] = await Promise.all([
      p1.agent.post('/api/payments/orders').set('X-CSRF-Token', p1.csrf).send({ slotId: paidSlotId }),
      p2.agent.post('/api/payments/orders').set('X-CSRF-Token', p2.csrf).send({ slotId: paidSlotId }),
    ])
    expect([race1.status, race2.status].sort((a, b) => a - b)).toEqual([201, 409])
    const winner = race1.status === 201 ? { ...p1, orderId: race1.body.checkout.orderId } : { ...p2, orderId: race2.body.checkout.orderId }

    // Confirm winner's appointment
    const verified = await winner.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', winner.csrf)
      .send({
        razorpayOrderId: winner.orderId,
        razorpayPaymentId: 'pay_sec_1',
        razorpaySignature: signCheckout(winner.orderId, 'pay_sec_1', testKeySecret),
      })
      .expect(200)
    const apptId = verified.body.appointmentId

    // 3. Out-of-order payment.failed webhook cannot overwrite captured payment
    const failedWh = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_sec_1', order_id: winner.orderId, error_code: 'BAD_CARD' } } },
    })
    await request(app)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'evt_late_fail')
      .set('X-Razorpay-Signature', signWebhook(failedWh, testWebhookSecret))
      .send(failedWh)
      .expect(200)
    const afterFailWh = await winner.agent.get(`/api/appointments/${apptId}`).expect(200)
    expect(afterFailWh.body.appointment.payment.status).toBe('captured')

    // 4. Rescheduling a paid appointment transfers payment cleanly to same-fee slot and blocks higher-fee slot
    const sameFeeBlock = await pool.query(
      "INSERT INTO availability_blocks (doctor_id, start_at, end_at, effective_fee) VALUES ($1, NOW() + INTERVAL '4 days', NOW() + INTERVAL '4 days 1 hour', 500.00) RETURNING id",
      [doctorId],
    )
    const sameFeeSlot = await pool.query(
      "INSERT INTO slots (availability_block_id, start_at, end_at, is_active) VALUES ($1, NOW() + INTERVAL '4 days', NOW() + INTERVAL '4 days 30 minutes', TRUE) RETURNING id",
      [sameFeeBlock.rows[0].id],
    )
    const highFeeBlock = await pool.query(
      "INSERT INTO availability_blocks (doctor_id, start_at, end_at, effective_fee) VALUES ($1, NOW() + INTERVAL '5 days', NOW() + INTERVAL '5 days 1 hour', 900.00) RETURNING id",
      [doctorId],
    )
    const highFeeSlot = await pool.query(
      "INSERT INTO slots (availability_block_id, start_at, end_at, is_active) VALUES ($1, NOW() + INTERVAL '5 days', NOW() + INTERVAL '5 days 30 minutes', TRUE) RETURNING id",
      [highFeeBlock.rows[0].id],
    )

    const blockedReschedule = await winner.agent.post(`/api/appointments/${apptId}/reschedule`).set("X-CSRF-Token", winner.csrf)
      .send({ slotId: Number(highFeeSlot.rows[0].id) })
      .expect(409)
    expect(blockedReschedule.body.error.code).toBe('RESCHEDULE_PAYMENT_MISMATCH')

    const rescheduled = await winner.agent.post(`/api/appointments/${apptId}/reschedule`).set("X-CSRF-Token", winner.csrf)
      .send({ slotId: Number(sameFeeSlot.rows[0].id) })
      .expect(200)
    expect(rescheduled.body.appointment.payment.status).toBe('captured')

    const cancelledRescheduled = await winner.agent.post(`/api/appointments/${rescheduled.body.appointment.id}/cancel`).set("X-CSRF-Token", winner.csrf)
      .send({ reason: 'Changed mind' })
      .expect(200)
    expect(cancelledRescheduled.body.appointment.payment.refundStatus).toBe('refund_required')

    // 5. Missing RAZORPAY_WEBHOOK_SECRET rejects all webhook requests (401) while checkout config stays enabled
    const noWebhookProvider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testKeySecret,
    })
    expect(noWebhookProvider.getClientConfig().enabled).toBe(true)
    const noWebhookApp = createApp({ payments: createPaymentService({ provider: noWebhookProvider }) })
    await request(noWebhookApp)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .send(failedWh)
      .expect(401)

    // 6. Enforcement policies:
    // 6a. PAYMENT_ENFORCEMENT=required without keys fails closed (503) on both /api/payments/orders and /api/appointments
    const requiredNoKeys = createRazorpayProvider({ PAYMENT_PROVIDER: 'razorpay', PAYMENT_ENFORCEMENT: 'required' })
    const disabledApp = createApp({
      payments: createPaymentService({ provider: requiredNoKeys }),
      appointments: createAppointmentService(appointmentRepository, () => new Date(), undefined, requiredNoKeys),
    })
    const pDisabled = await registerAndLoginPatient(disabledApp, 'disabled.pay@example.test')
    const unavailRes = await pDisabled.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', pDisabled.csrf)
      .send({ slotId: Number(highFeeSlot.rows[0].id) })
      .expect(503)
    expect(unavailRes.body.error.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE')
    const disabledBypass = await pDisabled.agent.post('/api/appointments').set("X-CSRF-Token", pDisabled.csrf)
      .send({ slotId: Number(highFeeSlot.rows[0].id) })
      .expect(503)
    expect(disabledBypass.body.error.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE')

    // 6b. A disabled-provider policy cannot authorize an unpaid paid appointment.
    const legacyProvider = createRazorpayProvider({ PAYMENT_PROVIDER: 'razorpay', PAYMENT_ENFORCEMENT: 'disabled' })
    const legacyApp = createApp({
      payments: createPaymentService({ provider: legacyProvider }),
      appointments: createAppointmentService(appointmentRepository, () => new Date(), undefined, legacyProvider),
    })
    const pLegacy = await registerAndLoginPatient(legacyApp, 'legacy.pay@example.test')
    await pLegacy.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', pLegacy.csrf)
      .send({ slotId: Number(highFeeSlot.rows[0].id) })
      .expect(409)
    const blockedLegacy = await pLegacy.agent.post('/api/appointments').set("X-CSRF-Token", pLegacy.csrf)
      .send({ slotId: Number(highFeeSlot.rows[0].id) })
      .expect(503)
    expect(blockedLegacy.body.error.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE')
    expect((await pool.query('SELECT id FROM appointments WHERE slot_id=$1', [highFeeSlot.rows[0].id])).rows).toHaveLength(0)
    for (const enforcement of ['auto', 'disabled']) {
      const configured = createRazorpayProvider({ PAYMENT_ENFORCEMENT: enforcement, RAZORPAY_KEY_ID: testKeyId, RAZORPAY_KEY_SECRET: testKeySecret })
      const guardedApp = createApp({ appointments: createAppointmentService(appointmentRepository, () => new Date(), undefined, configured) })
      const guardedPatient = await registerAndLoginPatient(guardedApp, `guarded-${enforcement}@example.test`)
      const rejected = await guardedPatient.agent.post('/api/appointments').set('X-CSRF-Token', guardedPatient.csrf)
        .send({ slotId: Number(highFeeSlot.rows[0].id) }).expect(409)
      expect(rejected.body.error.code).toBe('PAYMENT_REQUIRED')
    }

    // 7. Unapproved doctor slot is rejected (409 SLOT_UNAVAILABLE)
    await pool.query("UPDATE doctor_verifications SET status = 'pending' WHERE doctor_id = $1", [doctorId])
    const unapprovedRes = await p1.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', p1.csrf)
      .send({ slotId: Number(highFeeSlot.rows[0].id) })
      .expect(409)
    expect(unapprovedRes.body.error.code).toBe('SLOT_UNAVAILABLE')
    await pool.query("UPDATE doctor_verifications SET status = 'approved' WHERE doctor_id = $1", [doctorId])

    // 8. Contact verification enforcement blocks unverified patient when enabled
    vi.stubEnv('REQUIRE_VERIFIED_EMAIL', 'true')
    const blockedVerified = await p1.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', p1.csrf)
      .send({ slotId: Number(highFeeSlot.rows[0].id) })
      .expect(403)
    expect(blockedVerified.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED')
    vi.unstubAllEnvs()
  })

  it('reconciles uncertain order timeouts via receipt lookup and executes admin-only full refunds safely', async () => {
    let createAttempts = 0
    let receiptFound = false
    let refundStatusToReturn = 'processed'
    const provider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testKeySecret,
      RAZORPAY_WEBHOOK_SECRET: testWebhookSecret,
    }, async (url, init) => {
      if (url.endsWith('/orders') && init?.method === 'POST') {
        createAttempts += 1
        throw new Error('ETIMEDOUT')
      }
      if (url.includes('/orders?receipt=')) {
        const receipt = decodeURIComponent(url.split('receipt=')[1])
        return new Response(JSON.stringify({
          items: receiptFound ? [{ id: 'order_reconciled_1', receipt, amount: 50000, currency: 'INR', status: 'created' }] : [],
        }), { status: 200 })
      }
      if (url.endsWith('/orders/order_reconciled_1/payments')) return Response.json({ items: [] })
      if (url.includes('/payments/pay_rec_1/refund')) {
        return new Response(JSON.stringify({
          id: 'rfnd_admin_1',
          payment_id: 'pay_rec_1',
          amount: 50000,
          currency: 'INR',
          status: refundStatusToReturn,
        }), { status: 200 })
      }
      if (url.includes('/payments/pay_rec_1')) {
        return new Response(JSON.stringify({
          id: 'pay_rec_1',
          order_id: 'order_reconciled_1',
          amount: 50000,
          currency: 'INR',
          status: 'captured',
        }), { status: 200 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const app = createApp({
      payments: createPaymentService({ provider }),
      appointments: createAppointmentService(appointmentRepository, () => new Date(), undefined, provider),
    })

    const adminHash = await hashPassword('AdminRefund2026!')
    await pool.query(
      "INSERT INTO users (full_name, email, password_hash, role, is_enabled) VALUES ('Admin Refund', 'admin.refund@example.test', $1, 'admin', TRUE)",
      [adminHash],
    )

    const pat = await registerAndLoginPatient(app, 'reconcile.pat@example.test', 'Reconcile Pat')

    // 1. Timeout where Razorpay actually created the order -> receipt lookup recovers order without duplicate POST
    receiptFound = true
    const recOrder = await pat.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', pat.csrf)
      .send({ slotId: paidSlotId, idempotencyKey: 'reconcile-idem-1' })
      .expect(201)
    expect(recOrder.body.checkout.orderId).toBe('order_reconciled_1')
    expect(createAttempts).toBe(1)

    // Verify and cancel to trigger refund_required
    const verified = await pat.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', pat.csrf)
      .send({
        razorpayOrderId: 'order_reconciled_1',
        razorpayPaymentId: 'pay_rec_1',
        razorpaySignature: signCheckout('order_reconciled_1', 'pay_rec_1', testKeySecret),
      })
      .expect(200)

    await pat.agent.post(`/api/appointments/${verified.body.appointmentId}/cancel`).set("X-CSRF-Token", pat.csrf)
      .send({ reason: 'Need refund' })
      .expect(200)

    // 2. Non-admin cannot list or trigger admin refund
    await pat.agent.get('/api/admin/payments/refunds').expect(403)
    await pat.agent.post(`/api/admin/payments/${recOrder.body.payment.id}/refund`)
      .set('X-CSRF-Token', pat.csrf)
      .send({})
      .expect(403)

    // 3. Admin lists refund_required and issues full refund with CSRF
    const admin = request.agent(app)
    await admin.post('/api/auth/login').send({ email: 'admin.refund@example.test', password: 'AdminRefund2026!' }).expect(200)
    const adminCsrf = await getCsrf(admin)

    const queue = await admin.get('/api/admin/payments/refunds?status=refund_required').expect(200)
    expect(queue.body.payments).toHaveLength(1)
    expect(queue.body.payments[0].outstandingRefundPaise).toBe(50000)

    const refunded = await admin.post(`/api/admin/payments/${recOrder.body.payment.id}/refund`)
      .set('X-CSRF-Token', adminCsrf)
      .send({})
      .expect(200)
    expect(refunded.body.payment.refundStatus).toBe('refunded')
    expect(refunded.body.payment.refundedPaise).toBe(50000)
    expect(refunded.body.payment.outstandingRefundPaise).toBe(0)
    expect(refunded.body.payment.razorpayRefundId).toBe('rfnd_admin_1')

    // 4. Duplicate refund request is blocked (409 REFUND_NOT_ELIGIBLE)
    const dupRefund = await admin.post(`/api/admin/payments/${recOrder.body.payment.id}/refund`)
      .set('X-CSRF-Token', adminCsrf)
      .send({})
      .expect(409)
    expect(dupRefund.body.error.code).toBe('REFUND_NOT_ELIGIBLE')
  })

  it('retries a definite rejection, blocks ambiguous and concurrent refunds, tracks partial refunds, and deduplicates webhooks', async () => {
    const refundIdempotencyHeaders = []
    let refundMode = 'reject_502'
    let releaseSlowRefund = null

    const provider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testKeySecret,
      RAZORPAY_WEBHOOK_SECRET: testWebhookSecret,
    }, async (url, init) => {
      if (url.endsWith('/orders')) {
        return new Response(JSON.stringify({ id: 'order_idem_1', amount: 50000, currency: 'INR', status: 'created' }), { status: 200 })
      }
      if (url.includes('/payments/pay_idem_1/refund')) {
        refundIdempotencyHeaders.push(init?.headers?.['X-Refund-Idempotency'] ?? null)
        if (refundMode === 'reject_502') {
          return new Response(JSON.stringify({
            error: {
              code: 'BAD_REQUEST_ERROR',
              reason: 'input_validation_failed',
              field: 'amount',
              step: 'payment_refund',
              source: 'business',
              description: 'Your account does not have enough balance to carry out the refund operation.',
            },
          }), { status: 400 })
        }
        if (refundMode === 'timeout_503') {
          throw new Error('network timeout')
        }
        if (refundMode === 'slow_partial') {
          await new Promise(resolve => { releaseSlowRefund = resolve })
          return new Response(JSON.stringify({
            id: 'rfnd_partial_1',
            payment_id: 'pay_idem_1',
            amount: 20000,
            currency: 'INR',
            status: 'pending',
          }), { status: 200 })
        }
        return new Response(JSON.stringify({
          id: 'rfnd_partial_2',
          payment_id: 'pay_idem_1',
          amount: 30000,
          currency: 'INR',
          status: 'processed',
        }), { status: 200 })
      }
      if (url.includes('/payments/pay_idem_1')) {
        return new Response(JSON.stringify({
          id: 'pay_idem_1',
          order_id: 'order_idem_1',
          amount: 50000,
          currency: 'INR',
          status: 'captured',
        }), { status: 200 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const app = createApp({
      payments: createPaymentService({ provider }),
      appointments: createAppointmentService(appointmentRepository, () => new Date(), undefined, provider),
    })

    const adminHash = await hashPassword('AdminIdem2026!')
    await pool.query(
      "INSERT INTO users (full_name, email, password_hash, role, is_enabled) VALUES ('Admin Idem', 'admin.idem@example.test', $1, 'admin', TRUE)",
      [adminHash],
    )

    const pat = await registerAndLoginPatient(app, 'idem.pat@example.test', 'Idem Pat')
    const created = await pat.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', pat.csrf)
      .send({ slotId: paidSlotId, idempotencyKey: 'idem-order-1' })
      .expect(201)

    const verified = await pat.agent.post('/api/payments/verify')
      .set('X-CSRF-Token', pat.csrf)
      .send({
        razorpayOrderId: 'order_idem_1',
        razorpayPaymentId: 'pay_idem_1',
        razorpaySignature: signCheckout('order_idem_1', 'pay_idem_1', testKeySecret),
      })
      .expect(200)

    await pat.agent.post(`/api/appointments/${verified.body.appointmentId}/cancel`).set("X-CSRF-Token", pat.csrf)
      .send({ reason: 'Refund test' })
      .expect(200)

    const admin = request.agent(app)
    await admin.post('/api/auth/login').send({ email: 'admin.idem@example.test', password: 'AdminIdem2026!' }).expect(200)
    const adminCsrf = await getCsrf(admin)

    // 1. A structured balance rejection records a sanitized failure and permits a retry.
    refundMode = 'reject_502'
    const failedRefundRes = await admin.post(`/api/admin/payments/${created.body.payment.id}/refund`)
      .set('X-CSRF-Token', adminCsrf)
      .send({})
      .expect(502)
    expect(failedRefundRes.body.error.code).toBe('REFUND_PROVIDER_REJECTED')

    const afterFail = await pool.query('SELECT refund_status, refunded_paise, refund_failure_reason FROM booking_payments WHERE id = $1', [created.body.payment.id])
    expect(afterFail.rows[0].refund_status).toBe('refund_failed')
    expect(afterFail.rows[0].refunded_paise).toBe(0)
    expect(afterFail.rows[0].refund_failure_reason).toContain('Check the payment and provider balance')

    // 2. Concurrent slow partial refund: second request blocked with 409 REFUND_NOT_ELIGIBLE
    refundMode = 'slow_partial'
    const firstReq = admin.post(`/api/admin/payments/${created.body.payment.id}/refund`)
      .set('X-CSRF-Token', adminCsrf)
      .send({})
      .then(res => res)
    // Wait briefly until firstReq enters provider.createRefund
    for (let i = 0; i < 40 && !releaseSlowRefund; i += 1) {
      await new Promise(r => setTimeout(r, 15))
    }
    expect(releaseSlowRefund).toBeTypeOf('function')

    const concurrentReq = await admin.post(`/api/admin/payments/${created.body.payment.id}/refund`)
      .set('X-CSRF-Token', adminCsrf)
      .send({})
      .expect(409)
    expect(concurrentReq.body.error.code).toBe('REFUND_NOT_ELIGIBLE')

    // The signed partial refund arrives before the provider responds to the Admin request.
    const dupWebhookBody = JSON.stringify({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_partial_1', payment_id: 'pay_idem_1', amount: 20000, currency: 'INR', status: 'processed' } } },
    })
    const dupSig = signWebhook(dupWebhookBody, testWebhookSecret)
    try {
      await request(app)
        .post('/api/payments/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', dupSig)
        .set('X-Razorpay-Event-Id', 'evt_partial_dup_2')
        .send(dupWebhookBody)
        .expect(200)
      expect((await pool.query('SELECT refunded_paise FROM booking_payments WHERE id = $1', [created.body.payment.id])).rows[0].refunded_paise).toBe(20000)
    } finally {
      releaseSlowRefund()
    }
    const partialRes = await firstReq
    expect(partialRes.status).toBe(200)
    expect(partialRes.body.payment.refundStatus).toBe('partially_refunded')
    expect(partialRes.body.payment.refundedPaise).toBe(20000)
    expect(partialRes.body.payment.outstandingRefundPaise).toBe(30000)
    expect(refundIdempotencyHeaders).toEqual([null, null])
    await request(app)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', dupSig)
      .set('X-Razorpay-Event-Id', 'evt_partial_dup_1')
      .send(dupWebhookBody)
      .expect(200)

    const afterDupHook = await pool.query('SELECT refunded_paise, refund_status FROM booking_payments WHERE id = $1', [created.body.payment.id])
    expect(afterDupHook.rows[0]).toEqual({ refunded_paise: 20000, refund_status: 'partially_refunded' })

    // 4. Ambiguous 503 timeout on remaining 30000 paise keeps refund_pending, then webhook completes it
    refundMode = 'timeout_503'
    await admin.post(`/api/admin/payments/${created.body.payment.id}/refund`)
      .set('X-CSRF-Token', adminCsrf)
      .send({})
      .expect(503)
    expect(refundIdempotencyHeaders).toEqual([null, null, null])

    const afterTimeout = await pool.query('SELECT refund_status FROM booking_payments WHERE id = $1', [created.body.payment.id])
    expect(afterTimeout.rows[0].refund_status).toBe('refund_pending')

    const finalWebhookBody = JSON.stringify({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_partial_2', payment_id: 'pay_idem_1', amount: 30000, currency: 'INR', status: 'processed' } } },
    })
    await request(app)
      .post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', signWebhook(finalWebhookBody, testWebhookSecret))
      .set('X-Razorpay-Event-Id', 'evt_partial_final_2')
      .send(finalWebhookBody)
      .expect(200)

    const finalRow = await pool.query('SELECT refunded_paise, refund_status FROM booking_payments WHERE id = $1', [created.body.payment.id])
    expect(finalRow.rows[0]).toEqual({ refunded_paise: 50000, refund_status: 'refunded' })

    // An older refund with a third delivery ID cannot be counted after a newer refund.
    await request(app).post('/api/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json').set('X-Razorpay-Signature', dupSig)
      .set('X-Razorpay-Event-Id', 'evt_partial_dup_after_newer_refund').send(dupWebhookBody).expect(200)
    const ledger = await pool.query('SELECT amount_paise FROM booking_processed_refunds ORDER BY provider_refund_id')
    expect(ledger.rows).toEqual([{ amount_paise: 20000 }, { amount_paise: 30000 }])
  })

  it('rejects receipt-based order reconciliation when receipt, amount, or currency mismatches', async () => {
    const provider = createRazorpayProvider({
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testKeySecret,
    }, async (url, init) => {
      if (init?.method === 'POST' && url.endsWith('/orders')) {
        throw new Error('timeout')
      }
      if (url.includes('/orders?receipt=')) {
        const receipt = decodeURIComponent(url.split('receipt=')[1])
        return new Response(JSON.stringify({
          items: [{
            id: 'order_wrong_amt',
            receipt,
            amount: 99900,
            currency: 'INR',
            status: 'created',
          }],
        }), { status: 200 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const app = createApp({
      payments: createPaymentService({ provider }),
      appointments: createAppointmentService(appointmentRepository, () => new Date(), undefined, provider),
    })

    const pat = await registerAndLoginPatient(app, 'mismatch.rec@example.test', 'Mismatch Rec')
    const res = await pat.agent.post('/api/payments/orders')
      .set('X-CSRF-Token', pat.csrf)
      .send({ slotId: paidSlotId, idempotencyKey: 'mismatch-rec-1' })
      .expect(409)
    expect(res.body.error.code).toBe('PAYMENT_ORDER_MISMATCH')
  })
})
