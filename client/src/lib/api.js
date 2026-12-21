import { openMedicineCheckout } from './medicine-checkout.js'
import { isMarketplaceId } from './marketplace-cart.js'

export async function requestJson(path, { signal, ...options } = {}) {
  let response
  try {
    response = await fetch(path, {
      ...options,
      signal,
      credentials: 'include',
      headers: {
        ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    })
  } catch (networkError) {
    if (networkError?.name === 'AbortError') throw networkError
    const error = new Error('Connection was interrupted before a response was received.')
    error.code = 'NETWORK_ERROR'
    error.uncertainOutcome = (options.method ?? 'GET').toUpperCase() !== 'GET'
    throw error
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const error = new Error(payload?.error?.message ?? 'We could not load this information.')
    error.code = payload?.error?.code ?? (response.status >= 502 ? 'SERVER_UNAVAILABLE' : undefined)
    error.status = response.status
    error.details = payload?.error?.details ?? []
    error.uncertainOutcome = !payload && response.status >= 502
    if (typeof window !== 'undefined' && path !== '/api/auth/me' && ['AUTHENTICATION_REQUIRED', 'ACCOUNT_DISABLED', 'MARKETPLACE_ACCOUNT_CHANGED'].includes(error.code)) {
      window.dispatchEvent(new Event('medreach:session-invalid'))
    }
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
  return clinicalMutation('/api/marketplace/payments/orders', 'POST', payload, signal, marketplacePatientHeaders(patientId))
    .then(result=>resumeMedicinePayment(result,signal,patientId))
}
export async function reconcileMedicineOrder(idempotencyKey, signal, patientId) {
  const result=await clinicalMutation('/api/marketplace/payments/reconcile','POST',{idempotencyKey},signal,marketplacePatientHeaders(patientId))
  if(result.resolved)return result
  return clinicalMutation('/api/marketplace/orders/reconcile','POST',{idempotencyKey},signal,marketplacePatientHeaders(patientId))
}
export function verifyMedicinePayment(payload,signal,patientId){return clinicalMutation('/api/marketplace/payments/verify','POST',payload,signal,marketplacePatientHeaders(patientId))}
export function cancelMedicinePayment(id,signal,patientId){return clinicalMutation(`/api/marketplace/payments/${id}/cancel`,'POST',{},signal,marketplacePatientHeaders(patientId))}
export function resumeMedicinePayment(result,signal,patientId){return openMedicineCheckout({verify:verifyMedicinePayment,cancel:cancelMedicinePayment},result,signal,patientId)}
export function refundMedicinePayment(id,signal){return clinicalMutation(`/api/admin/medicine-payments/${id}/refund`,'POST',{},signal)}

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
  return csrfMutation('/api/auth/logout', {})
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

async function fetchCsrfToken() {
  const { csrfToken } = await requestJson('/api/auth/csrf')
  return csrfToken
}

async function parseUploadError(response, fallbackMessage) {
  const payload = await response.json().catch(() => null)
  const error = new Error(payload?.error?.message ?? fallbackMessage)
  error.code = payload?.error?.code
  error.status = response.status
  error.details = payload?.error?.details ?? []
  return error
}

async function csrfMutation(path, body, method = 'POST') {
  // Fetch from the current session for each action; login rotates the session.
  const csrfToken = await fetchCsrfToken()
  return requestJson(path, {
    method, headers: { 'X-CSRF-Token': csrfToken }, body: JSON.stringify(body),
  })
}

export function getMyPatientProfile(signal) {
  return requestJson('/api/patients/me/profile', { signal })
}

export function updateMyPatientProfile(input) {
  return csrfMutation('/api/patients/me/profile', input, 'PATCH')
}

export function getMyDoctorProfile(signal) {
  return requestJson('/api/doctors/me/profile', { signal })
}

export function updateMyDoctorProfile(input) {
  return csrfMutation('/api/doctors/me/profile', input, 'PATCH')
}

export function listMyDocuments(signal) {
  return requestJson('/api/documents/me', { signal })
}

export async function uploadMyDocument(file) {
  const csrfToken = await fetchCsrfToken()
  const response = await fetch('/api/documents', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Document-Filename': encodeURIComponent(file.name),
      'X-CSRF-Token': csrfToken,
    },
    body: file,
  })

  if (!response.ok) {
    throw await parseUploadError(response, 'Could not upload document.')
  }

  return response.json()
}

async function downloadBinaryFromUrl(url, fallbackFilename = 'document') {
  const response = await fetch(url, {
    credentials: 'include',
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const error = new Error(payload?.error?.message ?? 'Could not download document.')
    error.code = payload?.error?.code
    error.status = response.status
    throw error
  }

  const blob = await response.blob()
  const objectUrl = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = fallbackFilename
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function downloadMyDocument(documentId, fallbackFilename = 'document') {
  return downloadBinaryFromUrl(`/api/documents/${documentId}/download`, fallbackFilename)
}

export async function deleteMyDocument(documentId) {
  const { csrfToken } = await requestJson('/api/auth/csrf')
  return requestJson(`/api/documents/${documentId}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken },
  })
}

export function listAppointmentDocuments(appointmentId, signal) {
  return requestJson(`/api/appointments/${appointmentId}/documents`, { signal })
}

export function shareAppointmentDocument(appointmentId, documentId) {
  return csrfMutation(`/api/appointments/${appointmentId}/documents/${documentId}/share`, {}, 'POST')
}

export function shareAppointmentDocuments(appointmentId, documentIds) {
  return csrfMutation(`/api/appointments/${appointmentId}/documents/share`, { documentIds }, 'POST')
}

export async function revokeAppointmentDocument(appointmentId, documentId) {
  const { csrfToken } = await requestJson('/api/auth/csrf')
  return requestJson(`/api/appointments/${appointmentId}/documents/${documentId}/share`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken },
  })
}

export function downloadAppointmentDocument(appointmentId, documentId, fallbackFilename = 'document') {
  return downloadBinaryFromUrl(`/api/appointments/${appointmentId}/documents/${documentId}/download`, fallbackFilename)
}

export function getMyVerification(signal) {
  return requestJson('/api/doctors/me/verification', { signal })
}

export function submitMyVerification(input) {
  return csrfMutation('/api/doctors/me/verification', input)
}

export function listDoctorVerifications({ status = 'pending', offset = 0, signal } = {}) {
  return requestJson(`/api/admin/doctor-verifications?${new URLSearchParams({ status, offset, limit: 20 })}`, { signal })
}

export function getDoctorVerification(id, signal) {
  return requestJson(`/api/admin/doctor-verifications/${id}`, { signal })
}

export function reviewDoctorVerification(id, decision, input) {
  return csrfMutation(`/api/admin/doctor-verifications/${id}/${decision}`, input)
}

export function bookAppointment(slotId) {
  return csrfMutation('/api/appointments', { slotId })
}

export function getPaymentConfig(signal) {
  return requestJson('/api/payments/config', { signal })
}

export function createPaymentOrder(slotId, idempotencyKey, { resume, paymentId } = {}) {
  return csrfMutation('/api/payments/orders', {
    slotId,
    ...(paymentId ? { paymentId } : idempotencyKey ? { idempotencyKey } : {}),
    ...(resume ? { resume } : {}),
  })
}

export function verifyPayment(payload) {
  return csrfMutation('/api/payments/verify', payload)
}

export function reconcileBookingPayment(attempt) {
  return csrfMutation('/api/payments/reconcile', attempt)
}

export function cancelCheckoutPayment(paymentId) {
  return csrfMutation(`/api/payments/${paymentId}/cancel-checkout`, {})
}

export function listMyPayments(signal) {
  return requestJson('/api/payments/me', { signal })
}

export function listAdminRefunds(status, signal) {
  const query = status ? `?${new URLSearchParams({ status }).toString()}` : ''
  return requestJson(`/api/admin/payments/refunds${query}`, { signal })
}

export function issueAdminRefund(paymentId) {
  return csrfMutation(`/api/admin/payments/${paymentId}/refund`, {})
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
  return csrfMutation('/api/doctors/me/availability', availability)
}

export function deleteDoctorAvailability(blockId) {
  return csrfMutation(`/api/doctors/me/availability/${blockId}`, undefined, 'DELETE')
}

export function getAvailabilityExceptions(signal) {
  return requestJson('/api/doctors/me/availability/exceptions', { signal })
}

export function createAvailabilityException(exception) {
  return csrfMutation('/api/doctors/me/availability/exceptions', exception)
}

export function deleteAvailabilityException(exceptionId) {
  return csrfMutation(`/api/doctors/me/availability/exceptions/${exceptionId}`, undefined, 'DELETE')
}

export function deleteAvailabilityExceptionRange(rangeId) {
  return csrfMutation(`/api/doctors/me/availability/exceptions/ranges/${rangeId}`, undefined, 'DELETE')
}

export function listDoctorRecurringAvailability(signal) {
  return requestJson('/api/doctors/me/availability/rules', { signal })
}

export function createDoctorRecurringAvailability(rule) {
  return csrfMutation('/api/doctors/me/availability/rules', rule)
}

export function stopDoctorRecurringAvailability(ruleId) {
  return csrfMutation(`/api/doctors/me/availability/rules/${ruleId}`, undefined, 'DELETE')
}

export function getAppointment(appointmentId, signal) {
  return requestJson(`/api/appointments/${appointmentId}`, { signal })
}

export function cancelAppointment(appointmentId, reason) {
  return csrfMutation(`/api/appointments/${appointmentId}/cancel`, reason ? { reason } : {})
}

export function rescheduleAppointment(appointmentId, slotId) {
  return csrfMutation(`/api/appointments/${appointmentId}/reschedule`, { slotId })
}

export function markAppointmentReady(appointmentId) {
  return csrfMutation(`/api/appointments/${appointmentId}/ready`, {})
}

export function openAppointmentRoom(appointmentId) {
  return csrfMutation(`/api/appointments/${appointmentId}/open-room`, {})
}

export function beginAppointmentConsultation(appointmentId) {
  return csrfMutation(`/api/appointments/${appointmentId}/begin-consultation`, {})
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
  return csrfMutation(`/api/appointments/${appointmentId}/no-show`, {})
}

export function getAppointmentVideoSession(appointmentId, signal) {
  return clinicalMutation(`/api/appointments/${appointmentId}/video-token`, 'POST', undefined, signal)
}

export function listNotifications({ limit = 20, offset = 0, signal } = {}) {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  return requestJson(`/api/notifications?${query.toString()}`, { signal })
}

export function markNotificationRead(notificationId) {
  return csrfMutation(`/api/notifications/${notificationId}/read`, {}, 'PATCH')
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

export function getVerificationStatus(signal) {
  return requestJson('/api/auth/verification-status', { signal })
}

export function updateAccountContact(input) {
  return csrfMutation('/api/auth/contact', input, 'PATCH')
}

export function requestEmailVerification() {
  return csrfMutation('/api/auth/verify-email/request', {})
}

export function confirmEmailVerification(token) {
  return requestJson('/api/auth/verify-email/confirm', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
}

export function requestMobileOtp(mobileNumber) {
  return csrfMutation('/api/auth/verify-mobile/request', mobileNumber ? { mobileNumber } : {})
}

export function confirmMobileOtp(otp) {
  return csrfMutation('/api/auth/verify-mobile/confirm', { otp })
}

export function requestPasswordReset(email) {
  return requestJson('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

export function resetPassword({ token, password }) {
  return requestJson('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  })
}

export function getGoogleAuthConfig(signal) {
  return requestJson('/api/auth/google/config', { signal })
}

export function signInWithGoogle(credential, role = 'patient') {
  return requestJson('/api/auth/google', {
    method: 'POST',
    body: JSON.stringify({ credential, role }),
  })
}

export function linkGoogleAccount({ credential, currentPassword }) {
  return csrfMutation('/api/auth/google/link', { credential, currentPassword })
}

export function completeGoogleOnboarding(input) {
  return csrfMutation('/api/auth/google/complete-onboarding', input)
}

export function completeDoctorGoogleOnboarding(input) {
  return csrfMutation('/api/auth/google/complete-doctor-onboarding', input)
}

export function listMyCredentialDocuments(signal) {
  return requestJson('/api/doctors/me/verification/documents', { signal })
}

export async function uploadMyCredentialDocument(file, documentType) {
  const csrfToken = await fetchCsrfToken()
  const headers = new Headers({
    'Content-Type': file.type || 'application/octet-stream',
    'X-CSRF-Token': csrfToken,
    'X-Credential-Type': documentType,
    'X-Document-Filename': encodeURIComponent(file.name),
  })
  const response = await fetch('/api/doctors/me/verification/documents', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: file,
  })
  if (!response.ok) {
    throw await parseUploadError(response, 'Could not upload credential document.')
  }
  return response.json()
}

export function downloadMyCredentialDocument(documentId, filename) {
  return downloadBinaryFromUrl(`/api/doctors/me/verification/documents/${documentId}/download`, filename)
}

export function deleteMyCredentialDocument(documentId) {
  return csrfMutation(`/api/doctors/me/verification/documents/${documentId}`, undefined, 'DELETE')
}

export function listAdminVerificationDocuments(verificationId, signal) {
  return requestJson(`/api/admin/doctor-verifications/${verificationId}/documents`, { signal })
}

export function downloadAdminVerificationDocument(verificationId, documentId, filename) {
  return downloadBinaryFromUrl(`/api/admin/doctor-verifications/${verificationId}/documents/${documentId}/download`, filename)
}

export function listMedicinePayments(admin,signal){return requestJson(admin?'/api/admin/medicine-payments/refunds':'/api/marketplace/payments/me',{signal})}
