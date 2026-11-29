import { describe, expect, it, vi } from 'vitest'
import {
  createEmailProvider,
  createGmailEmailProvider,
} from '../src/services/delivery-provider.js'

describe('Gmail API transactional email provider', () => {
  const validConfig = {
    clientId: 'test-gmail-client-id.example.invalid',
    clientSecret: 'test-gmail-client-secret-placeholder',
    refreshToken: 'test-gmail-refresh-token-placeholder',
    senderEmail: 'sender@medreach.example.test',
    senderName: 'MedReach Care',
    appBaseUrl: 'https://app.medreach.example.test/',
  }

  it('returns unconfigured provider when OAuth credentials, senderEmail, or appBaseUrl are missing or invalid', async () => {
    const missingToken = createGmailEmailProvider({ ...validConfig, refreshToken: '' })
    expect(missingToken.isConfigured).toBe(false)
    await expect(missingToken.sendVerificationEmail({ to: 'user@example.test', token: 'tok' }))
      .rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })

    const invalidSender = createGmailEmailProvider({ ...validConfig, senderEmail: 'not-an-email' })
    expect(invalidSender.isConfigured).toBe(false)
    await expect(invalidSender.sendPasswordResetEmail({ to: 'user@example.test', fullName: 'Asha', token: 'tok' }))
      .rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })

    const invalidBaseUrl = createGmailEmailProvider({ ...validConfig, appBaseUrl: 'javascript:alert(1)' })
    expect(invalidBaseUrl.isConfigured).toBe(false)
    await expect(invalidBaseUrl.sendAppointmentConfirmationEmail({
      to: 'user@example.test',
      patientName: 'Asha',
      doctorName: 'Dr. Rao',
      appointmentId: 12,
    })).rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })
  })

  it('refreshes access token and sends verification, password reset, and appointment confirmation emails', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        return {
          ok: true,
          status: 200,
          async json() {
            return { access_token: 'ya29.mock-access-token', expires_in: 3599, token_type: 'Bearer' }
          },
        }
      }
      if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
        return {
          ok: true,
          status: 200,
          async json() {
            return { id: 'gmail-msg-2026-01', threadId: 'gmail-thread-01' }
          },
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const provider = createGmailEmailProvider({ ...validConfig, fetchImpl })
    expect(provider.isConfigured).toBe(true)

    const verifyRes = await provider.sendVerificationEmail({
      to: 'patient@example.test',
      token: 'abc123verifytoken',
    })
    expect(verifyRes).toEqual({ accepted: true, messageId: 'gmail-msg-2026-01' })

    const [tokenUrl, tokenOpts] = fetchImpl.mock.calls[0]
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token')
    expect(tokenOpts.method).toBe('POST')
    expect(tokenOpts.body).toContain('grant_type=refresh_token')

    const [sendUrl, sendOpts] = fetchImpl.mock.calls[1]
    expect(sendUrl).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
    expect(sendOpts.headers.Authorization).toBe('Bearer ya29.mock-access-token')
    const decodedVerifyMime = Buffer.from(JSON.parse(sendOpts.body).raw, 'base64url').toString('utf8')
    expect(decodedVerifyMime).toContain('From: MedReach Care <sender@medreach.example.test>')
    expect(decodedVerifyMime).toContain('To: patient@example.test')
    expect(decodedVerifyMime).toContain('https://app.medreach.example.test/verify-email?token=abc123verifytoken')

    const resetRes = await provider.sendPasswordResetEmail({
      to: 'doctor@example.test',
      fullName: 'Dr. Asha <Demo>',
      token: 'reset999token',
    })
    expect(resetRes.accepted).toBe(true)
    const decodedResetMime = Buffer.from(JSON.parse(fetchImpl.mock.calls[3][1].body).raw, 'base64url').toString('utf8')
    expect(decodedResetMime).toContain('Dr. Asha &lt;Demo&gt;')
    expect(decodedResetMime).toContain('https://app.medreach.example.test/reset-password?token=reset999token')

    const bookingRes = await provider.sendAppointmentConfirmationEmail({
      to: 'patient@example.test',
      patientName: 'Asha',
      doctorName: 'Dr. Vikram',
      appointmentId: 42,
      startAt: '2026-12-01T10:00:00.000Z',
      endAt: '2026-12-01T10:30:00.000Z',
      feeInr: 550,
    })
    expect(bookingRes.accepted).toBe(true)
    const decodedBookingMime = Buffer.from(JSON.parse(fetchImpl.mock.calls[5][1].body).raw, 'base64url').toString('utf8')
    expect(decodedBookingMime).toContain('Subject: MedReach appointment confirmed (#42)')
    expect(decodedBookingMime).toContain('INR 550')
    expect(decodedBookingMime).toContain('https://app.medreach.example.test/appointments/42')
  })

  it('maps expired or revoked refresh tokens (invalid_grant / 401 / 403) to 503 without leaking secrets', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      async json() {
        return { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }
      },
    })
    const provider = createGmailEmailProvider({ ...validConfig, fetchImpl })

    let caught
    try {
      await provider.sendVerificationEmail({ to: 'patient@example.test', token: 'secret-verify-tok' })
    } catch (error) {
      caught = error
    }

    expect(caught).toMatchObject({
      status: 503,
      code: 'DELIVERY_PROVIDER_UNAVAILABLE',
      providerDiagnostic: { providerStatus: 400, providerCode: 'invalid_grant' },
    })
    expect(caught.message).not.toContain(validConfig.clientSecret)
    expect(caught.message).not.toContain(validConfig.refreshToken)
    expect(caught.message).not.toContain('secret-verify-tok')
  })

  it('maps 429 rate limits on token or Gmail send endpoint to 429 DELIVERY_RATE_LIMITED', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        return { ok: true, status: 200, async json() { return { access_token: 'ya29.tok' } } }
      }
      return {
        ok: false,
        status: 429,
        async json() { return { error: { status: 'RATE_LIMIT_EXCEEDED' } } },
      }
    })
    const provider = createGmailEmailProvider({ ...validConfig, fetchImpl })

    await expect(provider.sendPasswordResetEmail({
      to: 'patient@example.test',
      fullName: 'Asha',
      token: 'tok',
    })).rejects.toMatchObject({
      status: 429,
      code: 'DELIVERY_RATE_LIMITED',
      providerDiagnostic: { providerStatus: 429, providerCode: 'rate_limit_exceeded' },
    })
  })

  it('maps provider rejections, invalid JSON, and missing id to 502 DELIVERY_FAILED', async () => {
    for (const badSendResponse of [
      { ok: false, status: 400, async json() { return { error: { status: 'INVALID_ARGUMENT' } } } },
      { ok: false, status: 500, async json() { return { error: { status: 'BACKEND_ERROR' } } } },
      { ok: true, status: 200, async json() { throw new Error('Unexpected EOF') } },
      { ok: true, status: 200, async json() { return {} } },
    ]) {
      const fetchImpl = vi.fn(async (url) => {
        if (url === 'https://oauth2.googleapis.com/token') {
          return { ok: true, status: 200, async json() { return { access_token: 'ya29.tok' } } }
        }
        return badSendResponse
      })
      const provider = createGmailEmailProvider({ ...validConfig, fetchImpl })
      await expect(provider.sendVerificationEmail({
        to: 'patient@example.test',
        token: 'tok',
      })).rejects.toMatchObject({ status: 502, code: 'DELIVERY_FAILED' })
    }
  })

  it('handles network failures and request timeouts safely as 503 DELIVERY_PROVIDER_UNAVAILABLE', async () => {
    const networkProvider = createGmailEmailProvider({
      ...validConfig,
      fetchImpl: vi.fn().mockRejectedValue(new Error('ECONNRESET')),
    })
    await expect(networkProvider.sendVerificationEmail({
      to: 'patient@example.test',
      token: 'tok',
    })).rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })

    const timeoutFetch = vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted')
        err.name = 'AbortError'
        reject(err)
      })
    }))
    const timeoutProvider = createGmailEmailProvider({
      ...validConfig,
      fetchImpl: timeoutFetch,
      timeoutMs: 15,
    })
    await expect(timeoutProvider.sendVerificationEmail({
      to: 'patient@example.test',
      token: 'tok',
    })).rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })
  })

  it('supports explicit EMAIL_PROVIDER selection (gmail, brevo, disabled)', () => {
    const disabled = createEmailProvider({
      EMAIL_PROVIDER: 'disabled',
      GMAIL_CLIENT_ID: validConfig.clientId,
      GMAIL_CLIENT_SECRET: validConfig.clientSecret,
      GMAIL_REFRESH_TOKEN: validConfig.refreshToken,
      GMAIL_SENDER_EMAIL: validConfig.senderEmail,
    })
    expect(disabled.isConfigured).toBe(false)

    const brevo = createEmailProvider({
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'xkeysib-test',
      BREVO_SENDER_EMAIL: 'brevo@medreach.example.test',
      GMAIL_CLIENT_ID: validConfig.clientId,
      GMAIL_CLIENT_SECRET: validConfig.clientSecret,
      GMAIL_REFRESH_TOKEN: validConfig.refreshToken,
      GMAIL_SENDER_EMAIL: validConfig.senderEmail,
    })
    expect(brevo.isConfigured).toBe(true)

    const gmail = createEmailProvider({
      EMAIL_PROVIDER: 'gmail',
      GMAIL_CLIENT_ID: validConfig.clientId,
      GMAIL_CLIENT_SECRET: validConfig.clientSecret,
      GMAIL_REFRESH_TOKEN: validConfig.refreshToken,
      GMAIL_SENDER_EMAIL: validConfig.senderEmail,
    })
    expect(gmail.isConfigured).toBe(true)
  })
})
