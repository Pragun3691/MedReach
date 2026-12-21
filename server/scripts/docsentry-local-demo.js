import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createDocSentryScanner } from '../src/security/docsentry-scanner.js'

const LIMIT = 2 * 1024 * 1024

function syntheticPdf(bodies) {
  const header = Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')
  const chunks = [header]
  const offsets = [0]
  let length = header.length
  for (const [index, body] of bodies.entries()) {
    offsets.push(length)
    const object = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`)
    chunks.push(object)
    length += object.length
  }
  const xref = offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  chunks.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`))
  return Buffer.concat(chunks)
}

const catalog = '<< /Type /Catalog /Pages 2 0 R >>'
const pages = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'
const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]'
const blank = syntheticPdf([catalog, pages, `${page} >>`])
const text = [
  'BT', '/F1 18 Tf', '72 700 Td',
  '(DocSentry System Evaluation - Single Page Text Document) Tj',
  '/F1 12 Tf', '0 -30 Td',
  '(This is a legitimate benign PDF document containing typical formatting and text.) Tj',
  '0 -20 Td', '(It demonstrates baseline byte histogram and string character distributions.) Tj',
  'ET', '',
].join('\n')
const report = syntheticPdf([
  catalog, pages, `${page} /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
  `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
])

const local = {
  enabled: process.env.DOCSENTRY_LOCAL_ENABLED === 'true',
  python: process.env.DOCSENTRY_PYTHON,
  virtualenv: process.env.DOCSENTRY_VENV,
  checkout: process.env.DOCSENTRY_CHECKOUT,
  ember: process.env.DOCSENTRY_EMBER_CHECKOUT,
}

async function main() {
  if (process.argv.length !== 2) throw new Error('The demo only accepts its built-in synthetic fixtures.')
  const timeoutMs = Number(process.env.DOCSENTRY_DEMO_DEADLINE_MS ?? 30_000)
  const scanner = createDocSentryScanner({ baseUrl: '', local, timeoutMs })
  if (!scanner.enabled) {
    console.log('Local DocSentry is disabled.')
    return
  }
  assert.equal(blank.length, 335)
  assert.equal(report.length, 832)

  const measurements = []
  async function measure(name, buffer, expected) {
    const started = performance.now()
    const scan = await scanner.scanPdfBuffer(buffer)
    const wallMs = Math.round(performance.now() - started)
    assert.equal(scan.status, 'scanned', `${name} scan status`)
    if (expected) {
      assert.equal(scan.verdict, expected.verdict)
      assert.ok(Math.abs(scan.calibratedProbability - expected.score) <= 0.00005)
      assert.equal(scan.oodWarning, expected.ood)
    }
    measurements.push({
      fixture: name, bytes: buffer.length, verdict: scan.verdict,
      probability: scan.calibratedProbability, processingMs: Math.round(scan.processingMs),
      wallMs, peakRssMiB: Math.round(scan.peakRssBytes / (1024 * 1024) * 10) / 10,
    })
  }
  const first = measure('blank', blank, { verdict: 'needs_review', score: 0.4082, ood: true })
  assert.equal((await scanner.scanPdfBuffer(report)).status, 'busy')
  await first
  await measure('report', report, { verdict: 'malicious', score: 0.9808, ood: false })
  await measure('2 MiB padded report', Buffer.concat([report, Buffer.alloc(LIMIT - report.length, 0x20)]))
  assert.equal((await scanner.scanPdfBuffer(Buffer.concat([report, Buffer.alloc(LIMIT)]))).reason, 'SIZE_LIMIT')
  const untrusted = createDocSentryScanner({ local: { ...local, checkout: dirname(local.checkout) } })
  assert.equal((await untrusted.scanPdfBuffer(blank)).status, 'artifact_error')
  const shortDeadline = createDocSentryScanner({ local, timeoutMs: 25 })
  const started = performance.now()
  assert.equal((await shortDeadline.scanPdfBuffer(blank)).status, 'timeout')
  const timeoutClosedMs = Math.round(performance.now() - started)
  await measure('blank after worker failures', blank, { verdict: 'needs_review', score: 0.4082, ood: true })
  console.log(JSON.stringify({
    measurements, timeoutClosedMs, checks: ['parity', 'single scan', 'size rejection', 'artifact rejection', 'hard timeout', 'recovery'],
  }, null, 2))
}

try {
  await main()
} catch (error) {
  // The demo has no file inputs. Report failed synthetic checks without paths or stacks.
  console.error(error instanceof assert.AssertionError ? error.message : 'Local synthetic demo failed.')
  process.exitCode = 1
}
