import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { createAppointmentService } from '../src/services/appointment.service.js'
import { AppointmentDataError } from '../src/data-access/appointment.repository.js'

const token = 'e'.repeat(64)
const item = { medicineName: 'Client supplied name', medicineId: '9007199254740993', authorizedQuantity: 10, dosage: 'demo', frequency: 'daily', duration: '3 days', instructions: '' }
function context(errorCode) {
  let saved
  const repository = {
    async saveClinicalDraft(input) {
      saved = input
      if (errorCode) throw new AppointmentDataError(errorCode)
      return { id: '1', appointment_status: 'booked', notes: input.draft.notes,
        prescription_items: input.draft.prescriptionItems.map((value, index) => ({ ...value, id: String(index + 1), medicineName: value.medicineId ? 'Server Demo Name' : value.medicineName })) }
    },
  }
  const app = createApp({
    auth: { async getSessionUser() { return { id: 10, role: 'doctor', isEnabled: true } } },
    appointments: createAppointmentService(repository),
    sessionMiddleware(req, _res, next) { req.session = { userId: 10, csrfToken: token }; next() },
  })
  return { app, saved: () => saved }
}
describe('catalog-linked clinical API contracts', () => {
  it('accepts mixed linked and legacy manual items and maps exact IDs and nullable fields', async () => {
    const { app, saved } = context()
    const manual = { medicineName: 'Manual Demo', dosage: 'demo', frequency: 'daily', duration: '3 days' }
    const response = await request(app).patch('/api/appointments/1/consultation').set('X-CSRF-Token', token)
      .send({ notes: '', prescriptionItems: [item, manual], followUp: null })
    expect(response.status).toBe(200)
    expect(saved().draft.prescriptionItems[0].medicineId).toBe('9007199254740993')
    expect(response.body.consultation.prescriptionItems[0]).toMatchObject({ medicineId: item.medicineId, authorizedQuantity: 10, medicineName: 'Server Demo Name' })
    expect(response.body.consultation.prescriptionItems[1]).toMatchObject({ medicineId: null, authorizedQuantity: null, medicineName: 'Manual Demo' })
  })
  it.each(['PRESCRIPTION_MEDICINE_UNAVAILABLE', 'CLINICAL_WORKSPACE_LOCKED'])('returns the %s error contract', async code => {
    const { app } = context(code)
    const response = await request(app).patch('/api/appointments/1/consultation').set('X-CSRF-Token', token)
      .send({ notes: '', prescriptionItems: [item], followUp: null })
    expect(response.status).toBe(409)
    expect(response.body.error.code).toBe(code)
  })
  it('rejects absent CSRF before saving', async () => {
    const { app, saved } = context()
    const response = await request(app).patch('/api/appointments/1/consultation').send({ notes: '', prescriptionItems: [item], followUp: null })
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe('CSRF_INVALID')
    expect(saved()).toBeUndefined()
  })
})
