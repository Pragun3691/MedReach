// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MedicinePaymentStatus } from '../components/MedicinePaymentUI.jsx'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { AppointmentsPage } from './AppointmentsPage.jsx'

const api = vi.hoisted(() => ({
  listPatientAppointments: vi.fn(),
  listMyPayments: vi.fn(),
  reconcileBookingPayment: vi.fn(),
  refundMedicinePayment: vi.fn(),
}))
vi.mock('../lib/api.js', () => api)
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))
vi.mock('../components/PatientAppointmentSections.jsx', () => ({ PatientAppointmentSections: () => null }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(component) {
  await act(async () => root.render(<MemoryRouter><LanguageProvider>{component}</LanguageProvider></MemoryRouter>))
}

function button(text) {
  return [...host.querySelectorAll('button')].find(element => element.textContent === text)
}

it('recovers a payment from Appointments after leaving checkout and refreshes bookings', async () => {
  api.listPatientAppointments.mockResolvedValue([])
  api.listMyPayments.mockResolvedValue({ payments: [{
    id: 42, appointmentId: null, doctorName: 'Dr. Fixture', slotStartAt: '2030-01-01T12:00:00Z',
  }] })
  api.reconcileBookingPayment.mockResolvedValue({ appointmentId: 99 })
  await render(<AppointmentsPage />)
  await act(async () => button('Find a missing booking payment').click())
  await act(async () => button('Check payment status').click())
  expect(api.reconcileBookingPayment).toHaveBeenCalledExactlyOnceWith({ paymentId: 42 })
  expect(api.listPatientAppointments).toHaveBeenCalledTimes(2)
  expect(host.querySelector('a[href="/appointments/99"]').textContent).toBe('View confirmed appointment')
})

it.each([
  { refundStatus: 'refund_pending' },
  { refundStatus: 'refund_failed', refundReviewRequired: true },
])('shows medicine refund reconciliation guidance and hides refund submission for %j', async state => {
  await render(<MedicinePaymentStatus admin payment={{
    id: '42', providerPaymentId: 'pay_fixture', providerRefundId: 'refund_fixture', ...state,
  }} />)
  expect(host.textContent).toContain('Do not send a second refund while the outcome is unclear.')
  expect(host.textContent).toContain('Provider payment ID pay_fixture')
  expect(button('Request Test Mode refund')).toBeUndefined()
  expect(api.refundMedicinePayment).not.toHaveBeenCalled()
})
