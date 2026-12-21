import { spawn } from 'node:child_process'
import { isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_INPUT_BYTES = 2 * 1024 * 1024
const MAX_OUTPUT_BYTES = 4096
const EXPECTED_MODEL = 'docsentry-dcf6a318'
const workerPath = fileURLToPath(new URL('../../scripts/docsentry/scan.py', import.meta.url))
let localScanActive = false

function result(status, extra = {}) {
  return { status, verdict: null, riskEstimateOnly: true, ...extra }
}

function validatedPrediction(payload, workerPid = null) {
  const { verdict, calibrated_probability, ood_warning, processing_ms, model_version, peak_rss_bytes, worker_pid } = payload ?? {}
  const local = workerPid !== null
  if (!['benign', 'needs_review', 'malicious'].includes(verdict)
      || !Number.isFinite(calibrated_probability) || calibrated_probability < 0 || calibrated_probability > 1
      || typeof ood_warning !== 'boolean' || !Number.isFinite(processing_ms) || processing_ms < 0
      || (local && (Object.keys(payload).length !== 7 || model_version !== EXPECTED_MODEL || worker_pid !== workerPid
        || !Number.isSafeInteger(peak_rss_bytes) || peak_rss_bytes < 1))) {
    return result('malformed_response')
  }
  return result('scanned', {
    verdict,
    calibratedProbability: calibrated_probability,
    oodWarning: ood_warning,
    processingMs: processing_ms,
    ...(local ? { modelVersion: model_version, peakRssBytes: peak_rss_bytes } : {}),
  })
}

async function runLocalScan(buffer, { python, virtualenv, checkout, ember }, timeoutMs) {
  if (localScanActive) return result('busy')
  if (![python, virtualenv, checkout, ember].every(path => typeof path === 'string' && isAbsolute(path))) {
    return result('unavailable', { reason: 'INVALID_LOCAL_CONFIGURATION' })
  }
  // The Windows virtualenv launcher can create a second process. Require
  // the operator-selected base interpreter so the deadline kills inference.
  const relativePython = relative(virtualenv, python)
  if (!isAbsolute(relativePython) && !relativePython.startsWith(`..${sep}`)) {
    return result('unavailable', { reason: 'BASE_INTERPRETER_REQUIRED' })
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    return result('unavailable', { reason: 'INVALID_DEADLINE' })
  }

  localScanActive = true
  try {
    return await new Promise(resolve => {
      const env = {
        ...Object.fromEntries(['SystemRoot', 'WINDIR'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
        OMP_NUM_THREADS: '1',
        OPENBLAS_NUM_THREADS: '1',
        MKL_NUM_THREADS: '1',
      }
      const child = spawn(python, ['-I', '-B', '-S', workerPath, virtualenv, checkout, ember], {
        cwd: checkout, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
      })
      let terminalStatus
      let output = Buffer.alloc(0)
      const timer = setTimeout(() => {
        terminalStatus ??= 'timeout'
        child.kill('SIGKILL')
      }, timeoutMs)
      child.on('error', () => { terminalStatus ??= 'unavailable' })
      child.stdin.on('error', () => {}) // An early worker exit may close its input pipe.
      child.stdout.on('data', chunk => {
        if (terminalStatus) return
        if (output.length + chunk.length > MAX_OUTPUT_BYTES) {
          terminalStatus = 'malformed_response'
          child.kill('SIGKILL')
        } else {
          output = Buffer.concat([output, chunk])
        }
      })
      child.once('close', code => {
        clearTimeout(timer)
        if (terminalStatus || code !== 0) return resolve(result(terminalStatus ?? 'unavailable'))
        try {
          const payload = JSON.parse(output.toString('utf8'))
          if (payload && Object.keys(payload).length === 1
              && ['invalid_input', 'artifact_error', 'unavailable'].includes(payload.status)) {
            return resolve(result(payload.status))
          }
          resolve(validatedPrediction(payload, child.pid))
        } catch {
          resolve(result('malformed_response'))
        }
      })
      child.stdin.end(buffer)
    })
  } catch {
    return result('unavailable')
  } finally {
    // Keep the slot occupied until the killed or completed process closes.
    localScanActive = false
  }
}

/**
 * Isolated, disabled-by-default proof-of-concept client for DocSentry PDF triage.
 * Not wired into production upload routes. Benign results are statistical risk
 * estimates, never guarantees of safety.
 */
export function createDocSentryScanner({
  baseUrl = process.env.DOCSENTRY_URL || '',
  authToken = process.env.DOCSENTRY_AUTH_TOKEN || '',
  local,
  timeoutMs = local ? 30_000 : 3000,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedUrl = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : ''
  const enabled = local ? local.enabled === true : Boolean(normalizedUrl)

  return {
    enabled,

    async scanPdfBuffer(buffer) {
      if (!enabled) {
        return { status: 'disabled', verdict: null, riskEstimateOnly: true }
      }
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        return { status: 'skipped', reason: 'EMPTY_BUFFER', verdict: null, riskEstimateOnly: true }
      }
      if (buffer.length > MAX_INPUT_BYTES) return result('skipped', { reason: 'SIZE_LIMIT' })
      if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) return result('skipped', { reason: 'NOT_PDF' })
      if (local) return runLocalScan(buffer, local, timeoutMs)

      const form = new FormData()
      form.append('file', new Blob([buffer], { type: 'application/pdf' }), 'document.pdf')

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
          redirect: 'error',
        })

        if (!response.ok) {
          return {
            status: 'unavailable',
            httpStatus: response.status,
            verdict: null,
            riskEstimateOnly: true,
          }
        }

        try {
          return validatedPrediction(await response.json())
        } catch (error) {
          if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw error
          return result('malformed_response')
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
