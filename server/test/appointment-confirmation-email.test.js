import { describe, expect, it, vi } from 'vitest'
import { createAppointmentService } from '../src/services/appointment.service.js'
import { createPaymentService } from '../src/services/payment.service.js'

const sampleRow = {
  id: 77,
  patient_id: 10,
  slot_id: 5,
  rescheduled_from_appointment_id: null,
  status: 'booked',
  fee_snapshot: 550,
  cancelled_by_user_id: null,
  cancellation_reason: null,
  cancelled_at: null,
  ready_at: null,
  room_opened_at: null,
  no_show_marked_at: null,
  consultation_id: null,
  consultation_started_at: null,
  consultation_finished_at: null,
  payment_id: null,
  created_at: '2026-11-29T10:00:00.000Z',
  updated_at: '2026-11-29T10:00:00.000Z',
  patient_name: 'Asha Verma',
  patient_email: 'asha@example.test',
  doctor_id: 20,
  doctor_name: 'Dr. Vikram Rao',
  start_at: '2026-12-01T10:00:00.000Z',
  end_at: '2026-12-01T10:30:00.000Z',
  slot_is_active: true,
  replacement_appointment_id: null,
  specializations: [{ id: 1, name: 'General Medicine' }],
}

describe('Appointment booking confirmation emails', () => {
  it('sends confirmation email on direct booking and never fails booking if email delivery throws', async () => {
    const sendAppointmentConfirmationEmail = vi.fn().mockResolvedValue({ accepted: true, messageId: 'msg-1' })
    const service = createAppointmentService(
      { book: vi.fn().mockResolvedValue(sampleRow) },
      () => new Date('2026-11-29T10:00:00.000Z'),
      undefined,
      { getClientConfig: () => ({ paymentRequired: false, enabled: false }) },
      { isConfigured: true, sendAppointmentConfirmationEmail },
    )

    const booked = await service.book({ id: 10, role: 'patient', fullName: 'Asha Verma' }, 5)
    expect(booked.id).toBe(77)
    expect(sendAppointmentConfirmationEmail).toHaveBeenCalledWith({
      to: 'asha@example.test',
      patientName: 'Asha Verma',
      doctorName: 'Dr. Vikram Rao',
      appointmentId: 77,
      startAt: '2026-12-01T10:00:00.000Z',
      endAt: '2026-12-01T10:30:00.000Z',
      feeInr: 550,
    })

    const failingService = createAppointmentService(
      { book: vi.fn().mockResolvedValue(sampleRow) },
      () => new Date('2026-11-29T10:00:00.000Z'),
      undefined,
      { getClientConfig: () => ({ paymentRequired: false, enabled: false }) },
      {
        isConfigured: true,
        sendAppointmentConfirmationEmail: vi.fn().mockRejectedValue(new Error('Provider down')),
      },
    )

    const resilientBooked = await failingService.book({ id: 10, role: 'patient', fullName: 'Asha Verma' }, 5)
    expect(resilientBooked.id).toBe(77)
    expect(resilientBooked.status).toBe('booked')
  })

  it('sends confirmation email on first-time payment confirmation only and never fails payment on email error', async () => {
    const sendAppointmentConfirmationEmail = vi.fn().mockRejectedValue(new Error('Gmail 429'))
    const paymentRow = {
      id: 9,
      appointment_id: 77,
      slot_id: 5,
      doctor_id: 20,
      patient_id: 10,
      status: 'created',
      refund_status: 'none',
      amount_paise: 55000,
      refunded_paise: 0,
      currency: 'INR',
      razorpay_order_id: 'order_test_1',
    }

    const paymentService = createPaymentService({
      repository: {
        findByOrderId: vi.fn().mockResolvedValue(paymentRow),
        confirmCapturedPayment: vi.fn().mockResolvedValue({
          outcome: 'CONFIRMED',
          payment: { ...paymentRow, status: 'captured', razorpay_payment_id: 'pay_test_1' },
          appointmentId: 77,
        }),
      },
      provider: {
        verifyCheckoutSignature: () => true,
        fetchPayment: vi.fn().mockResolvedValue({
          id: 'pay_test_1',
          orderId: 'order_test_1',
          amount: 55000,
          currency: 'INR',
          status: 'captured',
        }),
      },
      appointments: {
        findById: vi.fn().mockResolvedValue(sampleRow),
      },
      emailProvider: {
        isConfigured: true,
        sendAppointmentConfirmationEmail,
      },
    })

    const res = await paymentService.verifyAndConfirm({
      patientId: 10,
      patientName: 'Asha Verma',
      razorpayOrderId: 'order_test_1',
      razorpayPaymentId: 'pay_test_1',
      razorpaySignature: 'sig',
    })

    expect(res.appointmentId).toBe(77)
    expect(res.payment.status).toBe('captured')
    expect(sendAppointmentConfirmationEmail).toHaveBeenCalledTimes(1)
  })
})
