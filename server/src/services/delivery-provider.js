import { AppError } from '../errors/app-error.js'

const BREVO_EMAIL_ENDPOINT = 'https://api.brevo.com/v3/smtp/email'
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
  }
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
  }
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

export const defaultDeliveryProviders = Object.freeze({
  emailProvider: createBrevoEmailProvider(),
  smsProvider: createUnconfiguredSmsProvider(),
})
