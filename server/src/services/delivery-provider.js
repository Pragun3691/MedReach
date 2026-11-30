import { AppError } from '../errors/app-error.js'

const BREVO_EMAIL_ENDPOINT = 'https://api.brevo.com/v3/smtp/email'
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const GMAIL_SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
const DEFAULT_TIMEOUT_MS = 8000
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function sanitizeHeaderValue(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim()
}

const ALLOWED_BREVO_ERROR_CODES = new Set([
  'unauthorized',
  'permission_denied',
  'invalid_parameter',
  'missing_parameter',
  'too_many_requests',
  'not_enough_credits',
  'account_under_validation',
  'out_of_range',
  'method_not_allowed',
])

const ALLOWED_GOOGLE_ERROR_CODES = new Set([
  'invalid_grant',
  'invalid_client',
  'unauthorized_client',
  'access_denied',
  'invalid_request',
  'temporarily_unavailable',
  'rate_limit_exceeded',
  'user_rate_limit_exceeded',
  'quota_exceeded',
  'backend_error',
])

function normalizeBaseUrl(rawUrl) {
  const candidate = typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl.trim() : 'http://localhost:5173'
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '')
  } catch {
    return null
  }
}

async function readSanitizedBrevoDiagnostic(response) {
  let providerCode = null
  try {
    const body = await response.json()
    if (typeof body?.code === 'string' && ALLOWED_BREVO_ERROR_CODES.has(body.code)) {
      providerCode = body.code
    }
  } catch {
    // Ignore non-JSON error payloads from provider.
  }
  return {
    providerStatus: response.status,
    ...(providerCode ? { providerCode } : {}),
  }
}

async function readSanitizedGoogleDiagnostic(response) {
  let providerCode = null
  try {
    const body = await response.json()
    const rawCode = typeof body?.error === 'string'
      ? body.error
      : typeof body?.error?.status === 'string'
        ? body.error.status.toLowerCase()
        : null
    if (rawCode && ALLOWED_GOOGLE_ERROR_CODES.has(rawCode)) {
      providerCode = rawCode
    }
  } catch {
    // Ignore non-JSON error payloads from provider.
  }
  return {
    providerStatus: response.status,
    ...(providerCode ? { providerCode } : {}),
  }
}

function formatAppointmentWindow(startAt, endAt) {
  if (!startAt) return 'Scheduled consultation'
  const start = new Date(startAt)
  if (Number.isNaN(start.getTime())) return 'Scheduled consultation'
  const formatter = new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
  const startLabel = formatter.format(start)
  if (!endAt) return `${startLabel} IST`
  const end = new Date(endAt)
  if (Number.isNaN(end.getTime())) return `${startLabel} IST`
  const timeFormatter = new Intl.DateTimeFormat('en-IN', {
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
  return `${startLabel} – ${timeFormatter.format(end)} IST`
}

function attachStandardEmailMethods({ sendTransactionalEmail, baseUrl }) {
  return {
    isConfigured: true,
    sendTransactionalEmail,

    async sendVerificationEmail({ to, token }) {
      const verifyUrl = `${baseUrl}/verify-email?token=${encodeURIComponent(token)}`
      const safeUrl = escapeHtml(verifyUrl)
      return sendTransactionalEmail({
        to,
        subject: 'Verify your MedReach email address',
        textContent: `Verify your MedReach email address by opening this link (valid for 30 minutes):\n\n${verifyUrl}\n\nIf you did not request this, you can safely ignore this email.`,
        htmlContent: `<p>Verify your MedReach email address by clicking the link below (valid for 30 minutes):</p><p><a href="${safeUrl}">Verify email address</a></p><p>If you did not request this, you can safely ignore this email.</p>`,
      })
    },

    async sendPasswordResetEmail({ to, fullName, token }) {
      const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`
      const safeName = escapeHtml(fullName || 'there')
      const safeUrl = escapeHtml(resetUrl)
      return sendTransactionalEmail({
        to,
        subject: 'Reset your MedReach password',
        textContent: `Hi ${fullName || 'there'},\n\nUse this single-use link to reset your MedReach password (valid for 30 minutes):\n\n${resetUrl}\n\nIf you did not request a password reset, you can safely ignore this email.`,
        htmlContent: `<p>Hi ${safeName},</p><p>Use this single-use link to reset your MedReach password (valid for 30 minutes):</p><p><a href="${safeUrl}">Reset password</a></p><p>If you did not request a password reset, you can safely ignore this email.</p>`,
      })
    },

    async sendAppointmentConfirmationEmail({
      to,
      patientName,
      doctorName,
      appointmentId,
      startAt,
      endAt,
      feeInr,
    }) {
      const appointmentUrl = `${baseUrl}/appointments/${encodeURIComponent(String(appointmentId))}`
      const windowLabel = formatAppointmentWindow(startAt, endAt)
      const feeLabel = feeInr != null && Number(feeInr) > 0 ? `INR ${Number(feeInr)}` : 'Free / No charge'
      const cleanPatient = patientName || 'there'
      const cleanDoctor = doctorName || 'your doctor'
      const safePatient = escapeHtml(cleanPatient)
      const safeDoctor = escapeHtml(cleanDoctor)
      const safeWindow = escapeHtml(windowLabel)
      const safeFee = escapeHtml(feeLabel)
      const safeUrl = escapeHtml(appointmentUrl)

      return sendTransactionalEmail({
        to,
        subject: `MedReach appointment confirmed (#${appointmentId})`,
        textContent: `Hi ${cleanPatient},\n\nYour appointment (#${appointmentId}) with ${cleanDoctor} is confirmed.\nSchedule: ${windowLabel}\nConsultation fee: ${feeLabel}\n\nView appointment details:\n${appointmentUrl}`,
        htmlContent: `<p>Hi ${safePatient},</p><p>Your appointment (<strong>#${escapeHtml(appointmentId)}</strong>) with <strong>${safeDoctor}</strong> is confirmed.</p><ul><li><strong>Schedule:</strong> ${safeWindow}</li><li><strong>Consultation fee:</strong> ${safeFee}</li></ul><p><a href="${safeUrl}">View appointment details</a></p>`,
      })
    },
  }
}

export function createUnconfiguredEmailProvider() {
  return {
    isConfigured: false,
    async sendVerificationEmail() {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email verification delivery is not configured on this server',
      )
    },
    async sendPasswordResetEmail() {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Password reset email delivery is not configured on this server',
      )
    },
    async sendAppointmentConfirmationEmail() {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Appointment confirmation email delivery is not configured on this server',
      )
    },
  }
}

function buildMimeRawMessage({ senderEmail, senderName, to, subject, textContent, htmlContent }) {
  const cleanFromEmail = sanitizeHeaderValue(senderEmail)
  const cleanFromName = sanitizeHeaderValue(senderName)
  const cleanTo = sanitizeHeaderValue(to)
  const cleanSubject = sanitizeHeaderValue(subject)
  const boundary = `medreach-alt-${Date.now().toString(36)}`
  const fromHeader = cleanFromName ? `${cleanFromName} <${cleanFromEmail}>` : cleanFromEmail

  const parts = [
    `From: ${fromHeader}`,
    `To: ${cleanTo}`,
    `Subject: ${cleanSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    textContent ?? '',
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    htmlContent ?? `<p>${escapeHtml(textContent ?? '')}</p>`,
    '',
    `--${boundary}--`,
  ]

  return Buffer.from(parts.join('\r\n'), 'utf8').toString('base64url')
}

export function createGmailEmailProvider({
  clientId = process.env.GMAIL_CLIENT_ID ?? '',
  clientSecret = process.env.GMAIL_CLIENT_SECRET ?? '',
  refreshToken = process.env.GMAIL_REFRESH_TOKEN ?? '',
  senderEmail = process.env.GMAIL_SENDER_EMAIL ?? '',
  senderName = process.env.GMAIL_SENDER_NAME ?? 'MedReach',
  appBaseUrl = process.env.APP_BASE_URL ?? 'http://localhost:5173',
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  tokenEndpoint = GOOGLE_TOKEN_ENDPOINT,
  sendEndpoint = GMAIL_SEND_ENDPOINT,
} = {}) {
  const cleanClientId = typeof clientId === 'string' ? clientId.trim() : ''
  const cleanClientSecret = typeof clientSecret === 'string' ? clientSecret.trim() : ''
  const cleanRefreshToken = typeof refreshToken === 'string' ? refreshToken.trim() : ''
  const cleanSenderEmail = typeof senderEmail === 'string' ? senderEmail.trim() : ''
  const cleanSenderName = typeof senderName === 'string' && senderName.trim() ? senderName.trim() : 'MedReach'
  const baseUrl = normalizeBaseUrl(appBaseUrl)

  if (
    !cleanClientId
    || !cleanClientSecret
    || !cleanRefreshToken
    || !EMAIL_PATTERN.test(cleanSenderEmail)
    || !baseUrl
    || typeof fetchImpl !== 'function'
  ) {
    return createUnconfiguredEmailProvider()
  }

  async function fetchAccessToken() {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let response
    try {
      const body = new URLSearchParams({
        client_id: cleanClientId,
        client_secret: cleanClientSecret,
        refresh_token: cleanRefreshToken,
        grant_type: 'refresh_token',
      })
      response = await fetchImpl(tokenEndpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: controller.signal,
      })
    } catch {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery service is temporarily unavailable. Please try again shortly.',
      )
    } finally {
      clearTimeout(timer)
    }

    if (response.status === 429) {
      const diagnostic = await readSanitizedGoogleDiagnostic(response)
      const err = new AppError(
        429,
        'DELIVERY_RATE_LIMITED',
        'Email delivery is temporarily rate-limited. Please try again shortly.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    if (response.status === 400 || response.status === 401 || response.status === 403) {
      const diagnostic = await readSanitizedGoogleDiagnostic(response)
      const err = new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery is not available due to server authorization.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    if (!response.ok) {
      const diagnostic = await readSanitizedGoogleDiagnostic(response)
      const err = new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery authorization could not be completed.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    let payload = null
    try {
      payload = await response.json()
    } catch {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery authorization response could not be verified.',
      )
    }

    if (typeof payload?.access_token !== 'string' || !payload.access_token.trim()) {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery authorization did not return an access token.',
      )
    }

    return payload.access_token
  }

  async function sendTransactionalEmail({ to, subject, textContent, htmlContent }) {
    const cleanTo = typeof to === 'string' ? to.trim() : ''
    if (!EMAIL_PATTERN.test(cleanTo)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Recipient email address is invalid')
    }

    const accessToken = await fetchAccessToken()
    const raw = buildMimeRawMessage({
      senderEmail: cleanSenderEmail,
      senderName: cleanSenderName,
      to: cleanTo,
      subject,
      textContent,
      htmlContent,
    })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let response
    try {
      response = await fetchImpl(sendEndpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
        signal: controller.signal,
      })
    } catch {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery service is temporarily unavailable. Please try again shortly.',
      )
    } finally {
      clearTimeout(timer)
    }

    if (response.status === 401 || response.status === 403) {
      const diagnostic = await readSanitizedGoogleDiagnostic(response)
      const err = new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery is not available due to server authorization.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    if (response.status === 429) {
      const diagnostic = await readSanitizedGoogleDiagnostic(response)
      const err = new AppError(
        429,
        'DELIVERY_RATE_LIMITED',
        'Email delivery is temporarily rate-limited. Please try again shortly.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    if (!response.ok) {
      const diagnostic = await readSanitizedGoogleDiagnostic(response)
      const err = new AppError(
        502,
        'DELIVERY_FAILED',
        'Email delivery could not be completed. Please try again.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    let payload = null
    try {
      payload = await response.json()
    } catch {
      throw new AppError(
        502,
        'DELIVERY_FAILED',
        'Email delivery response could not be verified.',
      )
    }

    if (typeof payload?.id !== 'string' || !payload.id.trim()) {
      throw new AppError(
        502,
        'DELIVERY_FAILED',
        'Email delivery was not confirmed by the provider.',
      )
    }

    return { accepted: true, messageId: payload.id }
  }

  return attachStandardEmailMethods({ sendTransactionalEmail, baseUrl })
}

export function createBrevoEmailProvider({
  apiKey = process.env.BREVO_API_KEY ?? '',
  senderEmail = process.env.BREVO_SENDER_EMAIL ?? '',
  senderName = process.env.BREVO_SENDER_NAME ?? 'MedReach',
  appBaseUrl = process.env.APP_BASE_URL ?? 'http://localhost:5173',
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  endpoint = BREVO_EMAIL_ENDPOINT,
} = {}) {
  const cleanApiKey = typeof apiKey === 'string' ? apiKey.trim() : ''
  const cleanSenderEmail = typeof senderEmail === 'string' ? senderEmail.trim() : ''
  const cleanSenderName = typeof senderName === 'string' && senderName.trim() ? senderName.trim() : 'MedReach'
  const baseUrl = normalizeBaseUrl(appBaseUrl)

  if (!cleanApiKey || !EMAIL_PATTERN.test(cleanSenderEmail) || !baseUrl || typeof fetchImpl !== 'function') {
    return createUnconfiguredEmailProvider()
  }

  async function sendTransactionalEmail({ to, subject, textContent, htmlContent }) {
    const cleanTo = typeof to === 'string' ? to.trim() : ''
    if (!EMAIL_PATTERN.test(cleanTo)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Recipient email address is invalid')
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let response
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'api-key': cleanApiKey,
        },
        body: JSON.stringify({
          sender: {
            email: cleanSenderEmail,
            name: cleanSenderName,
          },
          to: [{ email: cleanTo }],
          subject,
          textContent,
          htmlContent,
        }),
        signal: controller.signal,
      })
    } catch {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery service is temporarily unavailable. Please try again shortly.',
      )
    } finally {
      clearTimeout(timer)
    }

    if (response.status === 401 || response.status === 403) {
      const diagnostic = await readSanitizedBrevoDiagnostic(response)
      const err = new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email delivery is not available due to server configuration.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    if (response.status === 429) {
      const diagnostic = await readSanitizedBrevoDiagnostic(response)
      const err = new AppError(
        429,
        'DELIVERY_RATE_LIMITED',
        'Email delivery is temporarily rate-limited. Please try again shortly.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    if (!response.ok) {
      const diagnostic = await readSanitizedBrevoDiagnostic(response)
      const err = new AppError(
        502,
        'DELIVERY_FAILED',
        'Email delivery could not be completed. Please try again.',
      )
      err.providerDiagnostic = diagnostic
      throw err
    }

    let payload = null
    try {
      payload = await response.json()
    } catch {
      throw new AppError(
        502,
        'DELIVERY_FAILED',
        'Email delivery response could not be verified.',
      )
    }

    if (typeof payload?.messageId !== 'string' || !payload.messageId.trim()) {
      throw new AppError(
        502,
        'DELIVERY_FAILED',
        'Email delivery was not confirmed by the provider.',
      )
    }

    return { accepted: true, messageId: payload.messageId }
  }

  return attachStandardEmailMethods({ sendTransactionalEmail, baseUrl })
}

export function createEmailProvider(envConfig = process.env) {
  const mode = typeof envConfig?.EMAIL_PROVIDER === 'string'
    ? envConfig.EMAIL_PROVIDER.trim().toLowerCase()
    : ''

  if (mode === 'disabled') {
    return createUnconfiguredEmailProvider()
  }
  if (mode === 'brevo') {
    return createBrevoEmailProvider({
      apiKey: envConfig?.BREVO_API_KEY ?? '',
      senderEmail: envConfig?.BREVO_SENDER_EMAIL ?? '',
      senderName: envConfig?.BREVO_SENDER_NAME ?? 'MedReach',
      appBaseUrl: envConfig?.APP_BASE_URL ?? 'http://localhost:5173',
    })
  }
  if (mode === 'gmail') {
    return createGmailEmailProvider({
      clientId: envConfig?.GMAIL_CLIENT_ID ?? '',
      clientSecret: envConfig?.GMAIL_CLIENT_SECRET ?? '',
      refreshToken: envConfig?.GMAIL_REFRESH_TOKEN ?? '',
      senderEmail: envConfig?.GMAIL_SENDER_EMAIL ?? '',
      senderName: envConfig?.GMAIL_SENDER_NAME ?? 'MedReach',
      appBaseUrl: envConfig?.APP_BASE_URL ?? 'http://localhost:5173',
    })
  }

  const hasGmail = Boolean(
    envConfig?.GMAIL_CLIENT_ID
    && envConfig?.GMAIL_CLIENT_SECRET
    && envConfig?.GMAIL_REFRESH_TOKEN
    && envConfig?.GMAIL_SENDER_EMAIL,
  )
  if (hasGmail) {
    return createGmailEmailProvider({
      clientId: envConfig.GMAIL_CLIENT_ID,
      clientSecret: envConfig.GMAIL_CLIENT_SECRET,
      refreshToken: envConfig.GMAIL_REFRESH_TOKEN,
      senderEmail: envConfig.GMAIL_SENDER_EMAIL,
      senderName: envConfig.GMAIL_SENDER_NAME ?? 'MedReach',
      appBaseUrl: envConfig.APP_BASE_URL ?? 'http://localhost:5173',
    })
  }

  if (envConfig?.BREVO_API_KEY && envConfig?.BREVO_SENDER_EMAIL) {
    return createBrevoEmailProvider({
      apiKey: envConfig.BREVO_API_KEY,
      senderEmail: envConfig.BREVO_SENDER_EMAIL,
      senderName: envConfig.BREVO_SENDER_NAME ?? 'MedReach',
      appBaseUrl: envConfig.APP_BASE_URL ?? 'http://localhost:5173',
    })
  }

  return createUnconfiguredEmailProvider()
}

export function createUnconfiguredSmsProvider() {
  return {
    isConfigured: false,
    async sendMobileOtp() {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Mobile OTP delivery is not configured on this server',
      )
    },
  }
}

export async function sendBookingConfirmationEmailSafely(emailProvider, appointmentRow) {
  if (!emailProvider?.isConfigured || typeof emailProvider.sendAppointmentConfirmationEmail !== 'function') {
    return false
  }
  const recipient = typeof appointmentRow?.patient_email === 'string' ? appointmentRow.patient_email.trim() : ''
  if (!EMAIL_PATTERN.test(recipient) || !appointmentRow?.id) {
    return false
  }
  try {
    await emailProvider.sendAppointmentConfirmationEmail({
      to: recipient,
      patientName: appointmentRow.patient_name,
      doctorName: appointmentRow.doctor_name,
      appointmentId: appointmentRow.id,
      startAt: appointmentRow.start_at,
      endAt: appointmentRow.end_at,
      feeInr: appointmentRow.fee_snapshot,
    })
    return true
  } catch {
    return false
  }
}

export const defaultDeliveryProviders = Object.freeze({
  emailProvider: createEmailProvider(),
  smsProvider: createUnconfiguredSmsProvider(),
})
