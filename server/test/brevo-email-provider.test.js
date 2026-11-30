import { describe, expect, it, vi } from 'vitest'
import { createBrevoEmailProvider } from '../src/services/delivery-provider.js'

describe('Brevo transactional email provider', () => {
  const validConfig = {
    apiKey: 'xkeysib-mock-secret-key-never-log',
    senderEmail: 'verified@medreach.example.test',
    senderName: 'MedReach Care',
    appBaseUrl: 'https://app.medreach.example.test/',
  }

  it('returns unconfigured provider when apiKey or senderEmail is missing or invalid', async () => {
    const missingKey = createBrevoEmailProvider({ ...validConfig, apiKey: '' })
    expect(missingKey.isConfigured).toBe(false)
    await expect(missingKey.sendVerificationEmail({ to: 'user@example.test', token: 'tok' }))
      .rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })

    const invalidSender = createBrevoEmailProvider({ ...validConfig, senderEmail: 'not-an-email' })
    expect(invalidSender.isConfigured).toBe(false)
    await expect(invalidSender.sendPasswordResetEmail({ to: 'user@example.test', fullName: 'Asha', token: 'tok' }))
      .rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })

    const invalidBaseUrl = createBrevoEmailProvider({ ...validConfig, appBaseUrl: 'javascript:alert(1)' })
    expect(invalidBaseUrl.isConfigured).toBe(false)
  })

  it('sends verification and password reset emails via Brevo v3 API when accepted with messageId', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      async json() {
        return { messageId: '<msg-2026-001@smtp-relay.mailin.fr>' }
      },
    })

    const provider = createBrevoEmailProvider({ ...validConfig, fetchImpl })
    expect(provider.isConfigured).toBe(true)

    const verifyRes = await provider.sendVerificationEmail({
      to: 'patient@example.test',
      token: 'abc123verifytoken',
    })
    expect(verifyRes).toEqual({ accepted: true, messageId: '<msg-2026-001@smtp-relay.mailin.fr>' })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, options] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(options.method).toBe('POST')
    expect(options.headers['api-key']).toBe(validConfig.apiKey)
    const body = JSON.parse(options.body)
    expect(body.sender).toEqual({ email: 'verified@medreach.example.test', name: 'MedReach Care' })
    expect(body.to).toEqual([{ email: 'patient@example.test' }])
    expect(body.textContent).toContain('https://app.medreach.example.test/verify-email?token=abc123verifytoken')

    const resetRes = await provider.sendPasswordResetEmail({
      to: 'patient@example.test',
      fullName: 'Asha <Demo>',
      token: 'reset999token',
    })
    expect(resetRes.accepted).toBe(true)
    const resetBody = JSON.parse(fetchImpl.mock.calls[1][1].body)
    expect(resetBody.htmlContent).toContain('Asha &lt;Demo&gt;')
    expect(resetBody.htmlContent).toContain('https://app.medreach.example.test/reset-password?token=reset999token')
  })

  it('maps 401/403 invalid API key responses to safe 503 errors without leaking secrets', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      async json() { return { code: 'unauthorized', message: 'Key not found for secret' } },
    })
    const provider = createBrevoEmailProvider({ ...validConfig, fetchImpl })

    let caught
    try {
      await provider.sendVerificationEmail({ to: 'patient@example.test', token: 'secret-token-xyz' })
    } catch (error) {
      caught = error
    }

    expect(caught).toMatchObject({
      status: 503,
      code: 'DELIVERY_PROVIDER_UNAVAILABLE',
      providerDiagnostic: { providerStatus: 401, providerCode: 'unauthorized' },
    })
    expect(caught.message).not.toContain(validConfig.apiKey)
    expect(caught.message).not.toContain('secret-token-xyz')
  })

  it('maps 429 rate-limit responses to 429 DELIVERY_RATE_LIMITED', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      async json() { return { message: 'Too many requests' } },
    })
    const provider = createBrevoEmailProvider({ ...validConfig, fetchImpl })

    await expect(provider.sendPasswordResetEmail({
      to: 'patient@example.test',
      fullName: 'Asha',
      token: 'tok',
    })).rejects.toMatchObject({ status: 429, code: 'DELIVERY_RATE_LIMITED' })
  })

  it('handles network failures and request timeouts safely as 503 DELIVERY_PROVIDER_UNAVAILABLE', async () => {
    const networkFetch = vi.fn().mockRejectedValue(new Error('ECONNRESET'))
    const networkProvider = createBrevoEmailProvider({ ...validConfig, fetchImpl: networkFetch })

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
    const timeoutProvider = createBrevoEmailProvider({
      ...validConfig,
      fetchImpl: timeoutFetch,
      timeoutMs: 15,
    })

    await expect(timeoutProvider.sendVerificationEmail({
      to: 'patient@example.test',
      token: 'tok',
    })).rejects.toMatchObject({ status: 503, code: 'DELIVERY_PROVIDER_UNAVAILABLE' })
  })

  it('never falsely reports delivery when provider returns non-2xx, invalid JSON, or missing messageId', async () => {
    for (const badResponse of [
      { ok: false, status: 400, async json() { return { message: 'Invalid sender' } } },
      { ok: true, status: 201, async json() { throw new Error('Unexpected EOF') } },
      { ok: true, status: 201, async json() { return {} } },
    ]) {
      const provider = createBrevoEmailProvider({
        ...validConfig,
        fetchImpl: vi.fn().mockResolvedValue(badResponse),
      })
      await expect(provider.sendVerificationEmail({
        to: 'patient@example.test',
        token: 'tok',
      })).rejects.toMatchObject({ status: 502, code: 'DELIVERY_FAILED' })
    }
  })
})
