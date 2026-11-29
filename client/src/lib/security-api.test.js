import { afterEach, expect, it, vi } from 'vitest'
import * as api from './api.js'

afterEach(() => vi.unstubAllGlobals())

const mutations = [
  ['logout', []], ['bookAppointment', [1]],
  ...['cancelAppointment', 'markAppointmentReady', 'openAppointmentRoom', 'beginAppointmentConsultation', 'markAppointmentNoShow', 'getAppointmentVideoSession'].map(name => [name, [1]]),
  ['rescheduleAppointment', [1, 2]], ['markNotificationRead', [1]],
  ['createDoctorAvailability', [{}]], ['deleteDoctorAvailability', [1]],
  ['createAvailabilityException', [{}]], ['deleteAvailabilityException', [1]],
  ['deleteAvailabilityExceptionRange', ['range']],
  ['createDoctorRecurringAvailability', [{}]], ['stopDoctorRecurringAvailability', [1]],
]

it.each(mutations)('%s obtains a fresh session token before mutating', async (name, args) => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: 'session-token' })))
    .mockResolvedValueOnce(new Response(JSON.stringify({})))
  vi.stubGlobal('fetch', fetch)
  await api[name](...args)
  expect(fetch.mock.calls[0][0]).toBe('/api/auth/csrf')
  expect(fetch.mock.calls[1][1]).toMatchObject({ credentials: 'include', headers: { 'X-CSRF-Token': 'session-token' } })
})

it('preserves video-token cancellation during token acquisition and mutation', async () => {
  const controller = new AbortController()
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: 'session-token' })))
    .mockResolvedValueOnce(new Response(JSON.stringify({})))
  vi.stubGlobal('fetch', fetch)
  await api.getAppointmentVideoSession(1, controller.signal)
  expect(fetch.mock.calls.every(([, options]) => options.signal === controller.signal)).toBe(true)
})
