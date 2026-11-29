// Explicit, disposable-local setup only. No migrations, resets or credential files.
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { writeFile, access } from 'node:fs/promises'
import { stripVTControlCharacters } from 'node:util'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const serverDirectory = join(root, 'server')
const clientDirectory = join(root, 'client')
const run = `${Date.now()}-${randomUUID().slice(0, 8)}`
const reportPath = join(tmpdir(), `medreach-m72-${run}.json`)
const report = { run, phase: 'preflight', url: null, setup: [], verification: [], browser: 'NOT TESTED', security: 'SEC-01 through SEC-05 OPEN' }
let httpServer, frontend, job, closePool
let phase = 'preflight'
const output = message => process.stdout.write(`${message}\n`)
const save = async () => writeFile(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 })

async function command(label, args, { input, environment = process.env } = {}) {
  const result = await new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env: environment, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let captured = ''
    const collect = chunk => { if (captured.length < 2_000_000) captured += chunk.toString() }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', reject)
    child.on('close', code => resolveResult({ code, captured }))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
  // Never forward raw child errors, SQL, environment or request bodies.
  const plain = stripVTControlCharacters(result.captured)
  const summary = plain.split(/\r?\n/).filter(line => /^\s*(Test Files|Tests)\s+/.test(line)).map(line => line.trim())
  report.verification.push({ label, exitCode: result.code, summary })
  output(`${label}: ${result.code === 0 ? 'completed' : 'FAILED'}${summary.length ? `; ${summary.join('; ')}` : ''}`)
  await save()
  if (result.code !== 0) throw new Error('Subprocess failed')
  if (label.includes('tests') && (!summary.some(line => /^Tests\s/.test(line)) || summary.some(line => /\b[1-9]\d* skipped\b/.test(line)))) throw new Error('Test acceptance requires a summary and zero skips')
}

async function freePort(port) {
  await new Promise((resolvePort, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(port, '127.0.0.1', () => probe.close(error => error ? reject(error) : resolvePort()))
  })
}

async function api(path, { method = 'GET', body, session, csrf = false } = {}) {
  if (!path.startsWith('/api/')) throw new Error('Unapproved API path')
  const headers = {}
  if (session?.cookie) headers.Cookie = session.cookie
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (csrf) headers['X-CSRF-Token'] = (await api('/api/auth/csrf', { session })).csrfToken
  const response = await fetch(`http://127.0.0.1:3000${path}`, {
    method, headers, redirect: 'error', signal: AbortSignal.timeout(15000),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (session) {
    const cookie = response.headers.getSetCookie().find(value => value.startsWith('medreach.sid='))
    if (cookie) session.cookie = cookie.split(';')[0]
  }
  if (!response.ok) throw new Error('Local API action failed')
  return response.json()
}

async function stop() {
  job?.stop()
  if (frontend) await frontend.close().catch(() => {})
  if (httpServer) await new Promise(resolveStop => httpServer.close(resolveStop))
  if (closePool) await closePool().catch(() => {})
}

try {
  if (process.argv.slice(2).some(value => value !== '--verify')) throw new Error('Unsupported arguments')
  const target = new URL(process.env.DATABASE_URL)
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.hostname !== '127.0.0.1'
      || target.port !== '5432' || target.pathname !== '/medreach_test' || target.search || target.hash
      || process.env.PGOPTIONS || process.env.PGSERVICE || process.env.PGSERVICEFILE
      || (process.env.DATABASE_SSL && process.env.DATABASE_SSL !== 'false') || process.env.DATABASE_SSL_CA) {
    throw new Error('Unapproved database configuration')
  }
  const branch = await new Promise((resolveBranch, reject) => {
    const child = spawn('git', ['branch', '--show-current'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    let text = ''; child.stdout.on('data', value => { text += value }); child.on('error', reject)
    child.on('close', code => code === 0 ? resolveBranch(text.trim()) : reject(new Error('Git failed')))
  })
  if (branch !== 'feat/medicine-marketplace') throw new Error('Wrong branch')
  await freePort(3000); await freePort(5173)
  await save()
  output(`Non-secret status report: ${reportPath}`)
  let secretInput = ''
  for await (const chunk of process.stdin) {
    secretInput += chunk.toString()
    if (Buffer.byteLength(secretInput) > 16384) throw new Error('Input too large')
  }
  let password = JSON.parse(secretInput).password
  secretInput = ''
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) throw new Error('Password length invalid')
  process.env.NODE_ENV = 'development'
  process.env.SESSION_SECRET = randomBytes(32).toString('hex')

  phase = 'local database identity and existing public schema'
  const { getPool, closePool: close } = await import('../src/db/pool.js')
  closePool = close
  const pool = getPool()
  const identity = (await pool.query("SELECT current_database()='medreach_test' AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=5432 AS approved")).rows[0]
  if (!identity.approved) throw new Error('Wrong connected database')
  for (const table of ['users', 'user_sessions', 'doctor_profiles', 'patient_profiles', 'doctor_verifications', 'doctor_verification_reviews', 'appointments', 'consultations', 'medicines', 'medicine_orders', 'medicine_order_items', 'medicine_prescription_allocations']) {
    if (!(await pool.query('SELECT to_regclass($1) IS NOT NULL AS present', [`public.${table}`])).rows[0].present) throw new Error('Required public schema missing')
  }
  report.setup.push('Verified approved local database and existing public tables; migrations not repeated')
  await save()

  if (process.argv.includes('--verify')) {
    phase = 'automated verification'
    const npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
    const testEnvironment = { ...process.env, NODE_ENV: 'test', NO_COLOR: '1' }
    await command('Full server tests', [npm, '--prefix', serverDirectory, 'run', 'test'], { environment: testEnvironment })
    await command('Full client tests', [npm, '--prefix', clientDirectory, 'run', 'test'], { environment: testEnvironment })
    await command('Server lint', [npm, '--prefix', serverDirectory, 'run', 'lint'])
    await command('Client lint', [npm, '--prefix', clientDirectory, 'run', 'lint'])
    // The build script uses Vite's default mode; reject env files rather than read them.
    for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
      const exists = await access(join(clientDirectory, name)).then(() => true, () => false)
      if (exists) throw new Error('Client env file requires an environment-free build')
    }
    await command('Client production build', [npm, '--prefix', clientDirectory, 'run', 'build'])
  }

  phase = 'fictional discovery seed'
  await command('Supported discovery seed', [join(serverDirectory, 'scripts/seed-public-discovery.js')])
  const accounts = Object.fromEntries(['admin', 'patient-a', 'patient-b', 'doctor'].map(role => [role, `m72-${run}-${role}@example.test`]))
  report.accounts = accounts
  phase = 'supported insert-only Admin bootstrap'
  await command('Supported Admin bootstrap', [join(serverDirectory, 'scripts/bootstrap-admin.js'), '--confirm-create-admin'], {
    input: JSON.stringify({ fullName: 'M72 Fictional Admin', email: accounts.admin, password }),
  })
  phase = 'loopback backend startup'
  const { createApp } = await import('../src/app.js')
  httpServer = await new Promise((resolveServer, reject) => {
    const server = createApp().listen(3000, '127.0.0.1', () => resolveServer(server))
    server.once('error', reject)
  })
  const { startRecurringAvailabilityExtender } = await import('../src/jobs/recurring-availability-extender.job.js')
  job = startRecurringAvailabilityExtender({ logger: { log() {}, error() { output('Recurring extender reported an error; details withheld.') } } })
  phase = 'supported registration APIs'
  const specialization = (await api('/api/specializations')).items[0]
  if (!specialization || !Number.isSafeInteger(specialization.id)) throw new Error('No safe specialization')
  report.users = {}
  for (const role of ['patient-a', 'patient-b', 'doctor']) {
    const doctor = role === 'doctor'
    const body = { fullName: `M72 Fictional ${role}`, email: accounts[role], password,
      ...(doctor ? { qualification: 'Fictional test qualification', experienceYears: 1, specializationIds: [specialization.id], registrationNumber: `M72-${run}`, issuingAuthority: 'Fictional test authority' } : {}) }
    const { user } = await api(`/api/auth/register/${doctor ? 'doctor' : 'patient'}`, { method: 'POST', body })
    if (!Number.isSafeInteger(user.id)) throw new Error('Unsafe legacy user identifier; central blocker')
    report.users[role] = String(user.id)
    await save()
  }
  phase = 'normal Doctor verification API workflow'
  const admin = {}, doctor = {}
  await api('/api/auth/login', { method: 'POST', session: admin, body: { email: accounts.admin, password } })
  await api('/api/auth/login', { method: 'POST', session: doctor, body: { email: accounts.doctor, password } })
  const verification = (await api('/api/doctors/me/verification', { session: doctor })).verification
  const approved = (await api(`/api/admin/doctor-verifications/${verification.id}/approve`, { method: 'POST', session: admin, csrf: true, body: { version: verification.version } })).verification
  if (approved.status !== 'approved') throw new Error('Doctor approval not verified')
  report.setup.push('Fictional Doctor approved through versioned, CSRF-protected Admin API; not a browser result')
  phase = 'fictional product creation'
  report.medicines = []
  for (const classification of ['otc', 'prescription_only']) {
    const { medicine } = await api('/api/admin/medicines', { method: 'POST', session: admin, csrf: true, body: {
      name: `M72 ${run} ${classification} SIMULATION ONLY`, nameHi: `काल्पनिक ${classification} ${run}`,
      manufacturer: 'Fictional Demo Labs', strength: 'TEST ONLY', dosageForm: 'tablet', category: 'other',
      description: 'Fictional browser-testing product. Not for medical use.', prescriptionClassification: classification,
      sellingUnit: 'tablet', price: '1.25', stockQuantity: 10, isActive: true,
    } })
    report.medicines.push({ id: medicine.id, name: medicine.name, classification })
    await save()
  }
  await api('/api/auth/logout', { method: 'POST', session: admin })
  await api('/api/auth/logout', { method: 'POST', session: doctor })
  password = undefined
  phase = 'loopback frontend startup'
  const { createServer: createVite } = await import(pathToFileURL(join(clientDirectory, 'node_modules/vite/dist/node/index.js')).href)
  frontend = await createVite({ root: clientDirectory, configFile: join(clientDirectory, 'vite.config.js'), envDir: false,
    server: { host: '127.0.0.1', port: 5173, strictPort: true }, logLevel: 'silent' })
  await frontend.listen()
  report.url = 'http://127.0.0.1:5173'
  report.phase = 'running; browser acceptance pending'
  await save()
  output(`Application running: ${report.url}`)
  output('Use the password entered locally for these new synthetic accounts; it is never printed:')
  for (const [role, email] of Object.entries(accounts)) output(`${role}: ${email}`)
  output(`Non-secret status report: ${reportPath}`)
  output('Leave this process running. Ctrl+C stops both servers. SEC-01 through SEC-05 remain OPEN.')
  process.once('SIGINT', async () => { await stop(); report.phase = 'stopped'; await save(); process.exit(0) })
} catch {
  report.phase = `BLOCKED: ${phase}`
  await save().catch(() => {})
  output(`Setup stopped at: ${phase}. Credentials and raw errors withheld. No reset or migration attempted.`)
  output(`Non-secret status report: ${reportPath}`)
  await stop()
  process.exitCode = 1
}
