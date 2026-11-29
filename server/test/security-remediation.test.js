import { gzipSync } from 'node:zlib'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { createAppointmentService } from '../src/services/appointment.service.js'
import { createRecurringAvailabilitySchema } from '../src/validation/availability.schemas.js'
import { serializeLegacyBigintId } from '../src/lib/marketplace-ids.js'

const token = 'a'.repeat(64)
const routes = [
  ['post', '/api/appointments', 'patient'],
  ...['cancel', 'reschedule', 'ready', 'video-token'].map(action => ['post', `/api/appointments/1/${action}`, 'patient']),
  ...['open-room', 'begin-consultation', 'no-show'].map(action => ['post', `/api/appointments/1/${action}`, 'doctor']),
  ['patch', '/api/notifications/1/read', 'patient'],
  ['post', '/api/doctors/me/availability', 'doctor'],
  ['delete', '/api/doctors/me/availability/1', 'doctor'],
  ['post', '/api/doctors/me/availability/rules', 'doctor'],
  ['delete', '/api/doctors/me/availability/rules/1', 'doctor'],
  ['post', '/api/doctors/me/availability/exceptions', 'doctor'],
  ['delete', '/api/doctors/me/availability/exceptions/1', 'doctor'],
  ['delete', '/api/doctors/me/availability/exceptions/ranges/00000000-0000-4000-8000-000000000001', 'doctor'],
  ['post', '/api/auth/logout', 'patient'],
]

describe('central security regressions', () => {
  it('keeps legacy safe numeric response IDs while preserving adjacent bigint identities exactly', () => {
    expect(serializeLegacyBigintId('10')).toBe(10)
    expect(serializeLegacyBigintId('9007199254740992')).toBe('9007199254740992')
    expect(serializeLegacyBigintId('9007199254740993')).toBe('9007199254740993')
    expect(() => serializeLegacyBigintId(9007199254740992)).toThrow()
  })
  it.each(routes)('%s %s rejects missing, forged, malformed, stale and foreign-session CSRF before mutation', async (method, path, role) => {
    const mutation = vi.fn(async () => ({}))
    const services = new Proxy({}, { get: () => mutation })
    const destroy = vi.fn(callback => callback())
    const app = createApp({
      auth: { getSessionUser: async id => ({ id, role, isEnabled: true }) },
      appointments: services, availability: services, notifications: services,
      sessionMiddleware(req, _res, next) {
        req.session = { userId: '9007199254740993', csrfToken: token, destroy }
        next()
      },
    })
    // Tokens from a prior/other session have the right shape but a different value.
    for (const candidate of [null, 'b'.repeat(64), 'malformed', 'c'.repeat(64), 'd'.repeat(64)]) {
      let pending = request(app)[method](path)
      if (candidate !== null) pending = pending.set('X-CSRF-Token', candidate)
      const response = await pending.send({})
      expect(response.status).toBe(403)
      expect(response.body.error.code).toBe('CSRF_INVALID')
    }
    expect(mutation).not.toHaveBeenCalled()
    expect(destroy).not.toHaveBeenCalled()
  })

  it('accepts the owning CSRF token and preserves the exact Patient identity', async () => {
    const book = vi.fn(async () => ({ id: 1 }))
    const app = createApp({
      auth: { getSessionUser: async id => ({ id, role: 'patient', isEnabled: true }) },
      appointments: { book },
      sessionMiddleware(req, _res, next) { req.session = { userId: '9007199254740993', csrfToken: token }; next() },
    })
    expect((await request(app).post('/api/appointments').set('X-CSRF-Token', token).send({ slotId: 1 })).status).toBe(201)
    expect(book).toHaveBeenCalledWith(expect.objectContaining({ id: '9007199254740993' }), 1)
  })

  it.each(['patient', 'doctor'])('denies adjacent bigint %s ownership rather than rounding', async role => {
    const service = createAppointmentService({ findById: async () => ({ patient_id: '9007199254740992', doctor_id: '9007199254740992' }) })
    await expect(service.getById(1, { id: '9007199254740993', role })).rejects.toMatchObject({ code: 'APPOINTMENT_ACCESS_DENIED' })
  })

  it('bounds invalid recurring weekdays and preserves strict validation', () => {
    const input = { weekdays: Array(10000).fill(1), startTime: '09:00', endTime: '10:00', startsOn: '2026-12-01' }
    expect(createRecurringAvailabilitySchema.safeParse(input).success).toBe(false)
    expect(createRecurringAvailabilitySchema.safeParse({ ...input, weekdays: [1], unexpected: true }).success).toBe(false)
  })

  it('handles malformed JSON, compressed JSON and oversized requests without losing the process', async () => {
    const app = createApp()
    const malformed = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{')
    expect(malformed.status).toBe(400)
    const compressed = await request(app).post('/api/auth/login')
      .set('Content-Type', 'application/json').set('Content-Encoding', 'gzip')
      .serialize(body => body)
      .send(gzipSync(Buffer.from('{')))
    expect(compressed.status).toBeGreaterThanOrEqual(400)
    expect(compressed.status).toBeLessThan(500)
    const oversized = await request(app).post('/api/auth/login').send({ padding: 'x'.repeat(1024 * 1024) })
    expect(oversized.status).toBe(413)
    expect((await request(app).get('/api/health')).status).toBe(200)
  })
})
