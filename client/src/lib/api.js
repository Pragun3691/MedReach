async function requestJson(path, { signal, ...options } = {}) {
  let response
  try {
    response = await fetch(path, {
      ...options,
      signal,
      credentials: 'include',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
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
    throw error
  }

  if (response.status === 204) return null

  return response.json()
}

export function listSpecializations(signal) {
  return requestJson('/api/specializations', { signal })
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
  return requestJson('/api/appointments', {
    method: 'POST',
    body: JSON.stringify({ slotId }),
  })
}

export function getPaymentConfig(signal) {
  return requestJson('/api/payments/config', { signal })
}

export function createPaymentOrder(slotId, idempotencyKey) {
  return csrfMutation('/api/payments/orders', {
    slotId,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  })
}

export function verifyPayment(payload) {
  return csrfMutation('/api/payments/verify', payload)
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
  return requestJson(`/api/appointments/${appointmentId}/consultation`, {
    method: 'PATCH',
    body: JSON.stringify(draft),
  })
}

export function finishAppointmentConsultation(appointmentId) {
  return requestJson(`/api/appointments/${appointmentId}/consultation/finish`, { method: 'POST' })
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
