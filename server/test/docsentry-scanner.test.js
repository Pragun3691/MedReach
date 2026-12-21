import { describe, expect, it, vi } from 'vitest'
import { createDocSentryScanner } from '../src/security/docsentry-scanner.js'

const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n')

describe('DocSentry isolated scanner PoC', () => {
  it('is disabled by default when DOCSENTRY_URL is not configured', async () => {
    const fetchMock = vi.fn()
    const scanner = createDocSentryScanner({ baseUrl: '', fetchImpl: fetchMock })
    expect(scanner.enabled).toBe(false)

    const result = await scanner.scanPdfBuffer(samplePdf)
    expect(result).toEqual({ status: 'disabled', verdict: null, riskEstimateOnly: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps valid verdicts and handles timeouts, HTTP errors, malformed payloads, and concurrency', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          verdict: 'needs_review',
          calibrated_probability: 0.4082,
          ood_warning: true,
          processing_ms: 18.4,
        }),
      })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ unexpected: true }) })
      .mockRejectedValueOnce(Object.assign(new Error('Timed out'), { name: 'TimeoutError' }))

    const scanner = createDocSentryScanner({
      baseUrl: 'http://127.0.0.1:8000',
      authToken: 'test-internal-token',
      timeoutMs: 500,
      fetchImpl: fetchMock,
    })

    const results = await Promise.all([
      scanner.scanPdfBuffer(samplePdf, { filename: 'lab.pdf' }),
      scanner.scanPdfBuffer(samplePdf),
      scanner.scanPdfBuffer(samplePdf),
      scanner.scanPdfBuffer(samplePdf),
    ])

    expect(results[0]).toEqual({
      status: 'scanned',
      verdict: 'needs_review',
      calibratedProbability: 0.4082,
      oodWarning: true,
      processingMs: 18.4,
      riskEstimateOnly: true,
    })
    expect(results[1]).toMatchObject({ status: 'unavailable', httpStatus: 503, verdict: null, riskEstimateOnly: true })
    expect(results[2]).toMatchObject({ status: 'malformed_response', verdict: null, riskEstimateOnly: true })
    expect(results[3]).toMatchObject({ status: 'timeout', verdict: null, riskEstimateOnly: true })

    const [, firstInit] = fetchMock.mock.calls[0]
    expect(firstInit.headers.get('X-Scanner-Token')).toBe('test-internal-token')
    expect(firstInit.body.get('file').name).toBe('document.pdf')
    expect(firstInit.redirect).toBe('error')
  })

  it('requires explicit local enablement and never falls back to HTTP in local mode', async () => {
    const fetchMock = vi.fn()
    const common = { baseUrl: 'http://127.0.0.1:8000', fetchImpl: fetchMock }
    const disabled = createDocSentryScanner({ ...common, local: {} })
    await expect(disabled.scanPdfBuffer(samplePdf)).resolves.toMatchObject({ status: 'disabled', verdict: null })
    const broken = createDocSentryScanner({ ...common, local: { enabled: true } })
    await expect(broken.scanPdfBuffer(samplePdf)).resolves.toMatchObject({
      status: 'unavailable', reason: 'INVALID_LOCAL_CONFIGURATION', verdict: null,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects non-PDF and oversized input before invoking a transport', async () => {
    const fetchMock = vi.fn()
    const scanner = createDocSentryScanner({ baseUrl: 'http://127.0.0.1:8000', fetchImpl: fetchMock })
    await expect(scanner.scanPdfBuffer(Buffer.from('not a PDF'))).resolves.toMatchObject({ status: 'skipped', reason: 'NOT_PDF' })
    await expect(scanner.scanPdfBuffer(Buffer.alloc(2 * 1024 * 1024 + 1))).resolves.toMatchObject({ status: 'skipped', reason: 'SIZE_LIMIT' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    { calibrated_probability: '0.4' }, { calibrated_probability: 1.1 },
    { calibrated_probability: Number.NaN }, { ood_warning: 'false' },
    { processing_ms: -1 }, { processing_ms: Infinity }, { verdict: 'safe' },
  ])('rejects malformed prediction values %j', async changes => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        verdict: 'needs_review', calibrated_probability: 0.4, ood_warning: false, processing_ms: 1, ...changes,
      }),
    })
    const scanner = createDocSentryScanner({ baseUrl: 'http://127.0.0.1:8000', fetchImpl: fetchMock })
    await expect(scanner.scanPdfBuffer(samplePdf)).resolves.toMatchObject({ status: 'malformed_response', verdict: null })
  })
})
