import { isMarketplaceId } from './marketplace-cart.js'

async function requestJson(path, { signal, ...options } = {}) {
  const response = await fetch(path, {
    ...options,
    signal,
    credentials: 'include',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const error = new Error(payload?.error?.message ?? 'We could not load this information.')
    error.code = payload?.error?.code
    error.status = response.status
    error.details = payload?.error?.details ?? []
    throw error
  }

  if (response.status === 204) return null

  return response.json()
}

export function listSpecializations(signal) {
  return requestJson('/api/specializations', { signal })
}
export function listPrescriptionSync({ after, signal, patientId } = {}) {
  if (after !== undefined && !isMarketplaceId(after)) return Promise.reject(new Error('Invalid prescription cursor'))
  const query = new URLSearchParams({ limit: '50' })
  if (after !== undefined) query.set('after',after)
  return requestJson(`/api/marketplace/prescription-sync?${query}`, { signal, headers:marketplacePatientHeaders(patientId) })
}

export function listMedicines(filters = {}, signal) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value !== '' && value !== undefined && value !== null) query.set(key, String(value))
  return requestJson(`/api/medicines?${query}`, { signal })
}
export function getMedicine(id, signal) {
  if (!isMarketplaceId(id)) return Promise.reject(Object.assign(new Error('Invalid medicine identifier'), { code: 'VALIDATION_ERROR', status: 400 }))
  return requestJson(`/api/medicines/${id}`, { signal })
}
export function listAdminMedicines(filters = {}, signal) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value !== '' && value !== undefined && value !== null) query.set(key, String(value))
  return requestJson(`/api/admin/medicines?${query}`, { signal })
}
export function createAdminMedicine(payload, signal) {
  return clinicalMutation('/api/admin/medicines', 'POST', payload, signal)
}
export function updateAdminMedicine(id, payload, signal) {
  if (!isMarketplaceId(id)) return Promise.reject(Object.assign(new Error('Invalid medicine identifier'), { code: 'VALIDATION_ERROR' }))
  return clinicalMutation(`/api/admin/medicines/${id}`, 'PATCH', payload, signal)
}
// The existing Admin API has no detail route. Scan the unfiltered catalog so
// renamed and inactive medicines can still be reviewed after a conflict.
export async function findAdminMedicine(id, signal) {
  if (!isMarketplaceId(id)) throw Object.assign(new Error('Invalid medicine identifier'), { code: 'VALIDATION_ERROR' })
  for (let offset = 0; ; offset += 50) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const page = await listAdminMedicines({ limit: 50, offset }, signal)
    const medicine = page.items.find(item => item.id === id)
    if (medicine) return medicine
    if (!page.items.length || offset + 50 >= page.total) throw Object.assign(new Error('Medicine not found'), { code: 'MEDICINE_NOT_FOUND', status: 404 })
  }
}
export function getMedicineEligibility(ids, { appointmentId, signal } = {}) {
  if (!ids.length || ids.length > 50 || !ids.every(isMarketplaceId) || (appointmentId !== undefined && !isMarketplaceId(appointmentId))) return Promise.reject(Object.assign(new Error('Invalid medicine identifiers'), { code: 'VALIDATION_ERROR' }))
  const query = new URLSearchParams({ medicineIds: ids.join(',') })
  if (appointmentId !== undefined) query.set('appointmentId', appointmentId)
  return requestJson(`/api/marketplace/eligibility?${query}`, { signal })
}

export function previewMedicineCheckout(items, signal, patientId) {
  return clinicalMutation('/api/marketplace/checkout/preview', 'POST', { items }, signal, marketplacePatientHeaders(patientId))
}
export function placeMedicineOrder(payload, signal, patientId) {
  return clinicalMutation('/api/marketplace/orders', 'POST', payload, signal, marketplacePatientHeaders(patientId))
}
function marketplacePatientHeaders(id){
  if(id===undefined)return {}
  if(!isMarketplaceId(id))throw Object.assign(new Error('Invalid Patient identity'),{code:'MARKETPLACE_ACCOUNT_CHANGED',status:409})
  return {'X-Marketplace-Patient':id}
}
export function listMedicineOrders({ status, offset = 0, limit = 10 } = {}, signal) {
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (status) query.set('status', status)
  return requestJson(`/api/marketplace/orders?${query}`, { signal })
}
export function getMedicineOrder(id, signal) {
  if (!isMarketplaceId(id)) return Promise.reject(Object.assign(new Error('Invalid order identifier'), { status: 404 }))
  return requestJson(`/api/marketplace/orders/${id}`, { signal })
}
export function cancelMedicineOrder(id, reason, signal) {
  if (!isMarketplaceId(id)) return Promise.reject(Object.assign(new Error('Invalid order identifier'), { status: 404 }))
  return clinicalMutation(`/api/marketplace/orders/${id}/cancel`, 'POST', reason?.trim() ? { reason: reason.trim() } : {}, signal)
}

export function listAdminMedicineOrders({ status, offset = 0, limit = 10 } = {}, signal) {
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (status) query.set('status', status)
  return requestJson(`/api/admin/medicine-orders?${query}`, { signal })
}
export function getAdminMedicineOrder(id, signal) {
  if (!isMarketplaceId(id)) return Promise.reject(Object.assign(new Error('Invalid order identifier'), { status: 404, code: 'MEDICINE_ORDER_NOT_FOUND' }))
  return requestJson(`/api/admin/medicine-orders/${id}`, { signal })
}
export function transitionAdminMedicineOrder(id, status, signal) {
  if (!isMarketplaceId(id) || !['confirmed', 'processing', 'shipped', 'delivered'].includes(status)) return Promise.reject(Object.assign(new Error('Invalid order transition'), { status: 400, code: 'VALIDATION_ERROR' }))
  return clinicalMutation(`/api/admin/medicine-orders/${id}/status`, 'PATCH', { status }, signal)
}
export function cancelAdminMedicineOrder(id, reason, signal) {
  if (!isMarketplaceId(id) || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000) return Promise.reject(Object.assign(new Error('Invalid cancellation'), { status: 400, code: 'VALIDATION_ERROR' }))
  return clinicalMutation(`/api/admin/medicine-orders/${id}/cancel`, 'POST', { reason: reason.trim() }, signal)
}

export function searchDoctors(searchParams, signal) {
  const query = searchParams.toString()
  return requestJson(`/api/doctors${query ? `?${query}` : ''}`, { signal })
}

export function getDoctor(doctorId, signal) {
  return requestJson(`/api/doctors/${doctorId}`, { signal })
}

export function getDoctorSlots(doctorId, date, signal) {
  const query = new URLSearchParams({ date })
  return requestJson(`/api/doctors/${doctorId}/slots?${query.toString()}`, { signal })
}

export function getCurrentUser(signal) {
  return requestJson('/api/auth/me', { signal })
}

export function login(credentials) {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  })
}

export function logout() {
  return requestJson('/api/auth/logout', { method: 'POST' })
}

export function registerPatientAccount(account) {
  return requestJson('/api/auth/register/patient', {
    method: 'POST',
    body: JSON.stringify(account),
  })
}

export function registerDoctorAccount(account) {
  return requestJson('/api/auth/register/doctor', {
    method: 'POST',
    body: JSON.stringify(account),
  })
}

async function verificationMutation(path, body) {
  // Fetch from the current session for each action; login rotates the session.
  const { csrfToken } = await requestJson('/api/auth/csrf')
  return requestJson(path, {
    method: 'POST', headers: { 'X-CSRF-Token': csrfToken }, body: JSON.stringify(body),
  })
}

export function getMyVerification(signal) {
  return requestJson('/api/doctors/me/verification', { signal })
}

export function submitMyVerification(input) {
  return verificationMutation('/api/doctors/me/verification', input)
}

export function listDoctorVerifications({ status = 'pending', offset = 0, signal } = {}) {
  return requestJson(`/api/admin/doctor-verifications?${new URLSearchParams({ status, offset, limit: 20 })}`, { signal })
}

export function getDoctorVerification(id, signal) {
  return requestJson(`/api/admin/doctor-verifications/${id}`, { signal })
}

export function reviewDoctorVerification(id, decision, input) {
  return verificationMutation(`/api/admin/doctor-verifications/${id}/${decision}`, input)
}

export function bookAppointment(slotId) {
  return requestJson('/api/appointments', {
    method: 'POST',
    body: JSON.stringify({ slotId }),
  })
}

export function listPatientAppointments(signal) {
  return requestJson('/api/appointments/me', { signal })
}

export function listDoctorAppointments(signal) {
  return requestJson('/api/doctors/me/appointments', { signal })
}

export function listDoctorAvailability(signal) {
  return requestJson('/api/doctors/me/availability', { signal })
}

export function createDoctorAvailability(availability) {
  return requestJson('/api/doctors/me/availability', {
    method: 'POST',
    body: JSON.stringify(availability),
  })
}

export function deleteDoctorAvailability(blockId) {
  return requestJson(`/api/doctors/me/availability/${blockId}`, { method: 'DELETE' })
}

export function getAvailabilityExceptions(signal) {
  return requestJson('/api/doctors/me/availability/exceptions', { signal })
}

export function createAvailabilityException(exception) {
  return requestJson('/api/doctors/me/availability/exceptions', {
    method: 'POST',
    body: JSON.stringify(exception),
  })
}

export function deleteAvailabilityException(exceptionId) {
  return requestJson(`/api/doctors/me/availability/exceptions/${exceptionId}`, { method: 'DELETE' })
}

export function deleteAvailabilityExceptionRange(rangeId) {
  return requestJson(`/api/doctors/me/availability/exceptions/ranges/${rangeId}`, { method: 'DELETE' })
}

export function listDoctorRecurringAvailability(signal) {
  return requestJson('/api/doctors/me/availability/rules', { signal })
}

export function createDoctorRecurringAvailability(rule) {
  return requestJson('/api/doctors/me/availability/rules', {
    method: 'POST',
    body: JSON.stringify(rule),
  })
}

export function stopDoctorRecurringAvailability(ruleId) {
  return requestJson(`/api/doctors/me/availability/rules/${ruleId}`, { method: 'DELETE' })
}

export function getAppointment(appointmentId, signal) {
  return requestJson(`/api/appointments/${appointmentId}`, { signal })
}

export function cancelAppointment(appointmentId, reason) {
  return requestJson(`/api/appointments/${appointmentId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function rescheduleAppointment(appointmentId, slotId) {
  return requestJson(`/api/appointments/${appointmentId}/reschedule`, {
    method: 'POST',
    body: JSON.stringify({ slotId }),
  })
}

export function markAppointmentReady(appointmentId) {
  return requestJson(`/api/appointments/${appointmentId}/ready`, { method: 'POST' })
}

export function openAppointmentRoom(appointmentId) {
  return requestJson(`/api/appointments/${appointmentId}/open-room`, { method: 'POST' })
}

export function beginAppointmentConsultation(appointmentId) {
  return requestJson(`/api/appointments/${appointmentId}/begin-consultation`, { method: 'POST' })
}

export function getAppointmentConsultation(appointmentId, signal) {
  return requestJson(`/api/appointments/${appointmentId}/consultation`, { signal })
}

export function saveAppointmentConsultation(appointmentId, draft) {
  return clinicalMutation(`/api/appointments/${appointmentId}/consultation`, 'PATCH', draft)
}

export function finishAppointmentConsultation(appointmentId) {
  return clinicalMutation(`/api/appointments/${appointmentId}/consultation/finish`, 'POST')
}

async function clinicalMutation(path, method, body, signal, headers={}) {
  const { csrfToken } = await requestJson('/api/auth/csrf', { signal })
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  return requestJson(path, { method, headers: { 'X-CSRF-Token': csrfToken, ...headers },
    signal,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
}

export function markAppointmentNoShow(appointmentId) {
  return requestJson(`/api/appointments/${appointmentId}/no-show`, { method: 'POST' })
}

export function getAppointmentVideoSession(appointmentId, signal) {
  return requestJson(`/api/appointments/${appointmentId}/video-token`, {
    method: 'POST',
    signal,
  })
}

export function listNotifications({ limit = 20, offset = 0, signal } = {}) {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  return requestJson(`/api/notifications?${query.toString()}`, { signal })
}

export function markNotificationRead(notificationId) {
  return requestJson(`/api/notifications/${notificationId}/read`, { method: 'PATCH' })
}

export function getHomeDiscovery(signal) {
  return Promise.all([
    listSpecializations(signal),
    searchDoctors(new URLSearchParams({ limit: '2', offset: '0' }), signal),
  ]).then(([specializations, doctors]) => ({
    specializations: specializations.items,
    doctors: doctors.items,
  }))
}
