// Start existing application data only: no migrations, seeds or account creation.
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const mode = process.argv[2]
const validMode = ['backend', 'frontend'].includes(mode) && process.argv.length === 3
const statusFile = validMode ? join(root, 'server', `m72-${mode}-status.json`) : null
const state = { mode: validMode ? mode : 'invalid', pid: process.pid, startedAt: new Date().toISOString(), phase: 'preflight', httpVerified: false }
let server, vite, job, closePool, stopping = false
function save() { if (statusFile) writeFileSync(statusFile, JSON.stringify(state, null, 2)) }
function phase(value) { state.phase = value; save() }
async function shutdown(reason, code = 0) {
  if (stopping) return
  stopping = true
  job?.stop()
  if (vite) await vite.close().catch(() => {})
  if (server) await new Promise(done => { server.close(done); server.closeIdleConnections() })
  if (closePool) await closePool().catch(() => {})
  state.phase = reason; state.httpVerified = false; state.stoppedAt = new Date().toISOString(); save()
  process.exitCode = code
}
function failed(error) {
  const allowed = ['EADDRINUSE', 'EACCES', 'ECONNREFUSED', 'ETIMEDOUT', '28P01', '3D000', '42P01', 'ENOENT', 'ERR_MODULE_NOT_FOUND']
  state.failureStage = state.phase
  state.errorCode = allowed.includes(error?.code) ? error.code : 'STARTUP_CHECK_FAILED'
  console.error(`Local ${state.mode} stopped at ${state.failureStage}: ${state.errorCode}. Connection details withheld.`)
  return shutdown('failed', 1)
}
process.on('SIGINT', () => { void shutdown('SIGINT') })
process.on('SIGTERM', () => { void shutdown('SIGTERM') })
process.on('uncaughtException', error => { void failed(error) })
process.on('unhandledRejection', error => { void failed(error) })

try {
  if (!validMode) throw new Error('Use backend or frontend')
  const branch = await new Promise((done, reject) => execFile('git', ['branch', '--show-current'], { cwd: root, windowsHide: true }, (error, stdout) => error ? reject(error) : done(stdout.trim())))
  if (branch !== 'feat/medicine-marketplace') throw new Error('Wrong branch')
  process.env.NODE_ENV = 'development'
  if (mode === 'backend') {
    phase('database configuration guard')
    const target = new URL(process.env.DATABASE_URL)
    if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.hostname !== '127.0.0.1'
        || target.port !== '5432' || target.pathname !== '/medreach_test' || target.search || target.hash
        || process.env.PGOPTIONS || process.env.PGSERVICE || process.env.PGSERVICEFILE
        || (process.env.DATABASE_SSL && process.env.DATABASE_SSL !== 'false') || process.env.DATABASE_SSL_CA) throw new Error('Unapproved local configuration')
    if (!process.env.SESSION_SECRET) process.env.SESSION_SECRET = randomBytes(32).toString('hex')
    if (process.env.SESSION_SECRET.length < 32) throw new Error('Invalid session configuration')
    phase('database identity and existing schema')
    const database = await import('../src/db/pool.js')
    closePool = database.closePool
    const pool = database.getPool()
    const identity = (await pool.query("SELECT current_database()='medreach_test' AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=5432 AS approved")).rows[0]
    if (!identity.approved) throw new Error('Wrong connected target')
    for (const table of ['users', 'user_sessions', 'medicines', 'medicine_orders']) {
      if (!(await pool.query('SELECT to_regclass($1) IS NOT NULL AS present', [`public.${table}`])).rows[0].present) throw new Error('Required existing schema missing')
    }
    phase('backend listening')
    const { createApp } = await import('../src/app.js')
    server = await new Promise((done, reject) => {
      const listener = createApp().listen(3000, '127.0.0.1', () => done(listener))
      listener.once('error', reject)
    })
    const health = await fetch('http://127.0.0.1:3000/api/health', { redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (health.status !== 200 || (await health.json()).status !== 'ok') throw new Error('Health response invalid')
    const { startRecurringAvailabilityExtender } = await import('../src/jobs/recurring-availability-extender.job.js')
    job = startRecurringAvailabilityExtender({ logger: { log() {}, error() { console.error('Recurring extender reported an error; connection details withheld.') } } })
    state.url = 'http://127.0.0.1:3000/api/health'
  } else {
    phase('frontend listening')
    const client = join(root, 'client')
    const { createServer } = await import(pathToFileURL(join(client, 'node_modules/vite/dist/node/index.js')).href)
    vite = await createServer({ root: client, configFile: join(client, 'vite.config.js'), envDir: false,
      server: { host: '127.0.0.1', port: 5173, strictPort: true }, logLevel: 'silent' })
    await vite.listen()
    const page = await fetch('http://127.0.0.1:5173/', { redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (page.status !== 200 || !(await page.text()).includes('<html')) throw new Error('Frontend response invalid')
    state.url = 'http://127.0.0.1:5173'
  }
  state.httpVerified = true; phase('running')
  console.log(`Local ${mode} HTTP verified: ${state.url}`)
  console.log(`Credential-free status: ${statusFile}`)
  console.log('Keep this terminal open. No migrations, seeds or accounts were created. SEC-01 through SEC-05 remain OPEN.')
} catch (error) { await failed(error) }
