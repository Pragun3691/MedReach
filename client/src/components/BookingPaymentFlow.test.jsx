// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { BookingBoundaryDialog } from './BookingBoundaryDialog.jsx'

const mockNavigate = vi.fn()
const authState = vi.hoisted(() => ({
  value: { status: 'authenticated', currentUser: { id: 10, role: 'patient', fullName: 'Asha Sharma', email: 'asha@example.test' } },
}))
const apiMocks = vi.hoisted(() => ({
  bookAppointment: vi.fn(),
  rescheduleAppointment: vi.fn(),
  getPaymentConfig: vi.fn(),
  createPaymentOrder: vi.fn(),
  verifyPayment: vi.fn(),
  reconcileBookingPayment: vi.fn(),
  cancelCheckoutPayment: vi.fn(),
  listMyDocuments: vi.fn(),
  shareAppointmentDocument: vi.fn(),
}))
const razorpayMock = vi.hoisted(() => ({
  loadRazorpayCheckout: vi.fn(),
}))

vi.mock('react-router-dom', async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, useNavigate: () => mockNavigate }
})
vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => authState.value }))
vi.mock('../lib/api.js', () => apiMocks)
vi.mock('../lib/razorpay.js', () => razorpayMock)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const sampleDoctor = {
  id: 20,
  fullName: 'Dr. Vikram Rao',
  specializations: [{ id: 1, name: 'General Medicine' }],
}
const paidSlot = {
  id: 300,
  date: '2026-12-01',
  startAt: '2026-12-01T10:00:00.000Z',
  fee: 500,
}
const checkoutResponse = {
  payment: { id: 42, status: 'checkout_started' },
  checkout: { keyId: 'rzp_test_abc', orderId: 'order_123', amountPaise: 50000, currency: 'INR', mode: 'test' },
}

function mockCheckout() {
  const opened = []
  razorpayMock.loadRazorpayCheckout.mockResolvedValue(class MockRazorpay {
    constructor(options) {
      this.options = options
    }
    on(_name, handler) { this.fail = handler }
    open() { opened.push(this) }
    close() { this.options.modal.ondismiss() }
  })
  return opened
}

function paymentButton(host, label) {
  return [...host.querySelectorAll('button')].find(button => button.textContent === label)
}

async function clickPayment(host, label) {
  await act(async () => paymentButton(host, label).click())
}

let roots = []
async function renderDialog(slot = paidSlot) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter>
          <BookingBoundaryDialog doctor={sampleDoctor} onClose={vi.fn()} onUnavailable={vi.fn()} slot={slot} />
        </MemoryRouter>
      </LanguageProvider>,
    )
  })
  return host
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  apiMocks.listMyDocuments.mockResolvedValue({ documents: [] })
  apiMocks.getPaymentConfig.mockResolvedValue({ enabled: true, provider: 'razorpay', mode: 'test', keyId: 'rzp_test_abc' })
  apiMocks.createPaymentOrder.mockResolvedValue(checkoutResponse)
  apiMocks.verifyPayment.mockResolvedValue({ appointmentId: 99, payment: { id: 42, status: 'captured' } })
  apiMocks.cancelCheckoutPayment.mockResolvedValue({ payment: { id: 42, status: 'cancelled_checkout' } })
})

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount()
  })
  document.body.replaceChildren()
})

describe('BookingBoundaryDialog Razorpay payment flow', () => {
  it('resumes the same order after a dismissed checkout is confirmed unattempted', async () => {
    const checkout = mockCheckout()
    const host = await renderDialog()
    await clickPayment(host, 'Pay ₹500 & Book')
    await act(async () => checkout[0].options.modal.ondismiss())
    apiMocks.reconcileBookingPayment.mockResolvedValueOnce({
      payment: checkoutResponse.payment, checkoutRetry: 'unattempted',
    })
    await clickPayment(host, 'Check payment status')
    expect(checkout).toHaveLength(1)
    await clickPayment(host, 'Continue original checkout')
    const key = apiMocks.createPaymentOrder.mock.calls[0][1]
    expect(apiMocks.createPaymentOrder).toHaveBeenLastCalledWith(300, key, { resume: 'unattempted' })
    expect(checkout.map(instance => instance.options.order_id)).toEqual(['order_123', 'order_123'])
    expect(apiMocks.cancelCheckoutPayment).not.toHaveBeenCalled()
  })

  it('waits for confirmed failure after a gateway failure before offering the original checkout', async () => {
    const checkout = mockCheckout()
    const host = await renderDialog()
    await clickPayment(host, 'Pay ₹500 & Book')
    await act(async () => checkout[0].fail())
    apiMocks.reconcileBookingPayment.mockRejectedValueOnce(Object.assign(new Error('Awaiting capture status'), {
      code: 'PAYMENT_CAPTURE_UNCERTAIN',
    })).mockResolvedValueOnce({ payment: { id: 42, status: 'failed' }, checkoutRetry: 'failed' })
    await clickPayment(host, 'Check payment status')
    expect(paymentButton(host, 'Continue original checkout')).toBeUndefined()
    await clickPayment(host, 'Check payment status')
    await clickPayment(host, 'Continue original checkout')
    expect(apiMocks.createPaymentOrder).toHaveBeenLastCalledWith(300, apiMocks.createPaymentOrder.mock.calls[0][1], { resume: 'failed' })
    expect(checkout.map(instance => instance.options.order_id)).toEqual(['order_123', 'order_123'])
  })

  it('keeps an abruptly reopened checkout in recovery until the server confirms expiry and no charge', async () => {
    const checkout = mockCheckout()
    const first = await renderDialog()
    await clickPayment(first, 'Pay ₹500 & Book')
    await act(async () => roots.pop().unmount())
    const second = await renderDialog()
    apiMocks.reconcileBookingPayment.mockResolvedValueOnce({
      payment: checkoutResponse.payment, checkoutRetry: 'unattempted', reservationExpired: false,
    }).mockResolvedValueOnce({
      payment: checkoutResponse.payment, checkoutRetry: 'unattempted', reservationExpired: true,
    })
    await clickPayment(second, 'Check payment status')
    expect(paymentButton(second, 'Continue original checkout')).toBeUndefined()
    await clickPayment(second, 'Check payment status')
    await clickPayment(second, 'Continue original checkout')
    expect(apiMocks.createPaymentOrder).toHaveBeenLastCalledWith(300, apiMocks.createPaymentOrder.mock.calls[0][1], { resume: 'unattempted' })
    expect(checkout).toHaveLength(2)
  })

  it('switches a fresh browser to the original payment found by the server', async () => {
    const checkout = mockCheckout()
    apiMocks.createPaymentOrder.mockResolvedValueOnce({ payment: { id: 42, status: 'expired' }, recoveryPaymentId: 42 })
    apiMocks.reconcileBookingPayment.mockResolvedValueOnce({
      payment: { id: 42, status: 'expired' }, reservationExpired: true, checkoutRetry: 'unattempted',
    })
    const host = await renderDialog()
    await clickPayment(host, 'Pay ₹500 & Book')
    expect(checkout).toHaveLength(0)
    await clickPayment(host, 'Check payment status')
    expect(apiMocks.reconcileBookingPayment).toHaveBeenCalledExactlyOnceWith({ paymentId: 42, checkRetry: true })
    await clickPayment(host, 'Continue original checkout')
    expect(apiMocks.createPaymentOrder).toHaveBeenLastCalledWith(300, undefined, { paymentId: 42, resume: 'unattempted' })
    expect(checkout[0].options.order_id).toBe('order_123')
  })

  it('keeps a lost successful callback in recovery even after expiry and stale unattempted evidence', async () => {
    const checkout = mockCheckout()
    const first = await renderDialog()
    await clickPayment(first, 'Pay ₹500 & Book')
    apiMocks.verifyPayment.mockRejectedValueOnce(new Error('Verification response lost'))
    await act(async () => checkout[0].options.handler({ razorpay_payment_id: 'pay_fixture' }))
    await act(async () => roots.pop().unmount())
    const second = await renderDialog()
    apiMocks.reconcileBookingPayment.mockResolvedValueOnce({
      payment: checkoutResponse.payment, checkoutRetry: 'unattempted', reservationExpired: true,
    })
    await clickPayment(second, 'Check payment status')
    expect(paymentButton(second, 'Continue original checkout')).toBeUndefined()
    expect(apiMocks.createPaymentOrder).toHaveBeenCalledOnce()
    expect(checkout).toHaveLength(1)
  })

  it.each([true, false])('handles a late capture during continuation (booked %s)', async booked => {
    const checkout = mockCheckout()
    const host = await renderDialog()
    await clickPayment(host, 'Pay ₹500 & Book')
    await act(async () => checkout[0].options.modal.ondismiss())
    apiMocks.reconcileBookingPayment.mockResolvedValueOnce({
      payment: { id: 42, status: 'expired' }, checkoutRetry: 'failed', reservationExpired: true,
    })
    await clickPayment(host, 'Check payment status')
    apiMocks.createPaymentOrder.mockResolvedValueOnce(booked
      ? { appointmentId: 99, payment: { id: 42, status: 'captured' } }
      : { payment: { id: 42, status: 'reconciliation_required', failureCode: 'LATE_PAYMENT_SLOT_UNAVAILABLE' } })
    await clickPayment(host, 'Continue original checkout')
    expect(checkout).toHaveLength(1)
    if (booked) {
      expect(mockNavigate).toHaveBeenCalledWith('/appointments/99')
    } else {
      expect(host.textContent).toContain('refund')
      expect(paymentButton(host, 'Check payment status')).toBeDefined()
      expect(mockNavigate).not.toHaveBeenCalled()
    }
  })
  it('disables paid booking safely when payment is required and Razorpay Test Mode is not configured', async () => {
    apiMocks.getPaymentConfig.mockResolvedValueOnce({ enabled: false, paymentRequired: true, provider: null, mode: 'test', keyId: null })
    const host = await renderDialog(paidSlot)
    expect(host.textContent).toContain('Test mode')
    expect(host.textContent).toContain('Razorpay Test Mode is not configured yet')
    const payButton = [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Pay'))
    expect(payButton.disabled).toBe(true)
  })

  it('never offers direct paid booking when a provider policy disables payments', async () => {
    apiMocks.getPaymentConfig.mockResolvedValueOnce({ enabled: false, paymentRequired: false, provider: null, mode: 'test', keyId: null, enforcement: 'disabled' })
    const host = await renderDialog(paidSlot)
    const payButton = [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Pay'))
    expect(payButton.disabled).toBe(true)
    expect([...host.querySelectorAll('button')].some(btn => btn.textContent.includes('Confirm appointment'))).toBe(false)
  })

  it('creates order, opens Razorpay Checkout, verifies on backend, and navigates only after verification', async () => {
    let checkoutOptions = null
    razorpayMock.loadRazorpayCheckout.mockResolvedValueOnce(class MockRazorpay {
      constructor(options) {
        checkoutOptions = options
      }
      on() {}
      open() {}
    })

    const host = await renderDialog(paidSlot)
    const payButton = [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Pay ₹500 & Book'))
    await act(async () => payButton.click())

    expect(apiMocks.createPaymentOrder).toHaveBeenCalledWith(300, expect.any(String))
    expect(checkoutOptions.order_id).toBe('order_123')
    expect(mockNavigate).not.toHaveBeenCalled()

    await act(async () => {
      await checkoutOptions.handler({
        razorpay_order_id: 'order_123',
        razorpay_payment_id: 'pay_456',
        razorpay_signature: 'a'.repeat(64),
      })
    })

    expect(apiMocks.verifyPayment).toHaveBeenCalledWith({
      razorpayOrderId: 'order_123',
      razorpayPaymentId: 'pay_456',
      razorpaySignature: 'a'.repeat(64),
    })
    expect(mockNavigate).toHaveBeenCalledWith('/appointments/99')
  })

  it('keeps a dismissed checkout recoverable and supports Hindi labels', async () => {
    localStorage.setItem('medreach.language', 'hi')
    let checkoutOptions = null
    razorpayMock.loadRazorpayCheckout.mockResolvedValueOnce(class MockRazorpay {
      constructor(options) {
        checkoutOptions = options
      }
      on() {}
      open() {}
    })

    const host = await renderDialog(paidSlot)
    expect(host.textContent).toContain('टेस्ट मोड')
    const payButton = [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('भुगतान करें और बुक करें'))
    await act(async () => payButton.click())

    await act(async () => {
      await checkoutOptions.modal.ondismiss()
    })
    expect(apiMocks.cancelCheckoutPayment).not.toHaveBeenCalled()
    expect(host.textContent).toContain('बुकिंग के भुगतान की पुष्टि अभी नहीं हुई है')
    expect(host.textContent).toContain('भुगतान की स्थिति देखें')
  })

  it('retains the key across an ambiguous order failure and reopening the booking dialog', async () => {
    apiMocks.createPaymentOrder.mockRejectedValueOnce(new Error('Response lost'))
      .mockResolvedValueOnce({ payment: { id: 42, status: 'captured' }, appointmentId: 99 })
    const first = await renderDialog()
    await act(async () => [...first.querySelectorAll('button')].find(btn => btn.textContent.includes('Pay ₹500 & Book')).click())
    expect(first.textContent).toContain('Response lost')
    await act(async () => roots.pop().unmount())

    const second = await renderDialog()
    await act(async () => [...second.querySelectorAll('button')].find(btn => btn.textContent.includes('Pay ₹500 & Book')).click())
    expect(apiMocks.createPaymentOrder).toHaveBeenCalledTimes(2)
    expect(apiMocks.createPaymentOrder.mock.calls[0]).toEqual(apiMocks.createPaymentOrder.mock.calls[1])
    expect(razorpayMock.loadRazorpayCheckout).not.toHaveBeenCalled()
    expect(mockNavigate).toHaveBeenCalledWith('/appointments/99')
  })

  it('recovers ambiguous verification without reopening checkout or requesting another order', async () => {
    let options
    razorpayMock.loadRazorpayCheckout.mockResolvedValueOnce(class MockRazorpay {
      constructor(config) { options = config }
      on() {}
      open() {}
    })
    apiMocks.verifyPayment.mockRejectedValueOnce(new Error('Verification response lost'))
    apiMocks.reconcileBookingPayment.mockResolvedValueOnce({ payment: { id: 42, status: 'captured' }, appointmentId: 99 })
    const host = await renderDialog()
    await act(async () => [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Pay ₹500 & Book')).click())
    await act(async () => options.handler({ razorpay_order_id: 'order_123', razorpay_payment_id: 'pay_fixture' }))
    await act(async () => [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Check payment status').click())
    expect(apiMocks.reconcileBookingPayment).toHaveBeenCalledExactlyOnceWith({
      idempotencyKey: apiMocks.createPaymentOrder.mock.calls[0][1],
    })
    expect(apiMocks.createPaymentOrder).toHaveBeenCalledOnce()
    expect(razorpayMock.loadRazorpayCheckout).toHaveBeenCalledOnce()
    expect(mockNavigate).toHaveBeenCalledWith('/appointments/99')
  })
})
