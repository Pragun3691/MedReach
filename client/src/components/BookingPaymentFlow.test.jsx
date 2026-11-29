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
  apiMocks.listMyDocuments.mockResolvedValue({ documents: [] })
  apiMocks.getPaymentConfig.mockResolvedValue({ enabled: true, provider: 'razorpay', mode: 'test', keyId: 'rzp_test_abc' })
  apiMocks.createPaymentOrder.mockResolvedValue({
    payment: { id: 42 },
    checkout: { keyId: 'rzp_test_abc', orderId: 'order_123', amountPaise: 50000, currency: 'INR', mode: 'test' },
  })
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

  it('handles checkout dismissal by releasing slot reservation and supporting Hindi labels', async () => {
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
    expect(apiMocks.cancelCheckoutPayment).toHaveBeenCalledWith(42)
    expect(host.textContent).toContain('भुगतान चेकआउट रद्द कर दिया गया')
  })
})
