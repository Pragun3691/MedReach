/**
 * Isolated, disabled-by-default proof-of-concept client for DocSentry PDF triage.
 * Not wired into production upload routes. Benign results are statistical risk
 * estimates, never guarantees of safety.
 */
export function createDocSentryScanner({
  baseUrl = process.env.DOCSENTRY_URL || '',
  authToken = process.env.DOCSENTRY_AUTH_TOKEN || '',
  timeoutMs = 3000,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedUrl = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : ''
  const enabled = Boolean(normalizedUrl)

  return {
    enabled,

    async scanPdfBuffer(buffer, { filename = 'document.pdf' } = {}) {
      if (!enabled) {
        return { status: 'disabled', verdict: null, riskEstimateOnly: true }
      }
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        return { status: 'skipped', reason: 'EMPTY_BUFFER', verdict: null, riskEstimateOnly: true }
      }

      const form = new FormData()
      form.append('file', new Blob([buffer], { type: 'application/pdf' }), filename)

      const headers = new Headers()
      if (authToken) {
        headers.set('X-Scanner-Token', authToken)
      }

      try {
        const response = await fetchImpl(`${normalizedUrl}/scan`, {
          method: 'POST',
          headers,
          body: form,
          signal: AbortSignal.timeout(timeoutMs),
        })

        if (!response.ok) {
          return {
            status: 'unavailable',
            httpStatus: response.status,
            verdict: null,
            riskEstimateOnly: true,
          }
        }

        const payload = await response.json()
        if (!payload || !['benign', 'needs_review', 'malicious'].includes(payload.verdict)) {
          return {
            status: 'malformed_response',
            verdict: null,
            riskEstimateOnly: true,
          }
        }

        return {
          status: 'scanned',
          verdict: payload.verdict,
          calibratedProbability: Number(payload.calibrated_probability),
          oodWarning: Boolean(payload.ood_warning),
          processingMs: Number(payload.processing_ms),
          riskEstimateOnly: true,
        }
      } catch (error) {
        const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError'
        return {
          status: isTimeout ? 'timeout' : 'unavailable',
          verdict: null,
          riskEstimateOnly: true,
        }
      }
    },
  }
}
