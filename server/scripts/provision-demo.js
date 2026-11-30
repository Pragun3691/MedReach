// No startup hook. Production invocation is a separate, explicitly authorized command.
import pg from 'pg'
import { readFile } from 'node:fs/promises'
import { provisioningConfig } from '../src/seed/provisioning-target.js'
import { provisionDemo } from '../src/seed/coordinated-demo.js'

let pool
try {
  const args = new Set(process.argv.slice(2))
  const allowed = new Set(['--local', '--production-demo', '--apply', '--dry-run', '--authorize-demo-provisioning'])
  if ([...args].some(arg => !allowed.has(arg)) || args.has('--local') === args.has('--production-demo') || (args.has('--apply') && args.has('--dry-run'))) throw new Error('Invalid provisioning arguments.')
  if (!process.env.DEMO_PROVISION_MANIFEST) throw new Error('DEMO_PROVISION_MANIFEST must name a reviewed manifest file.')
  const manifest = JSON.parse(await readFile(process.env.DEMO_PROVISION_MANIFEST, 'utf8'))
  const mode = args.has('--local') ? 'local' : 'production-demo'
  if (manifest.mode !== mode) throw new Error('Command mode must match the manifest.')
  const authorized = args.has('--authorize-demo-provisioning')
  pool = new pg.Pool(provisioningConfig(manifest, process.env, { authorized }))
  console.log(JSON.stringify(await provisionDemo(pool, manifest, process.env, { dryRun: !args.has('--apply'), authorized })))
} catch {
  console.error('Demo provisioning refused or failed. Verify command authorization, manifest identity, restricted role, migrations and fresh backup. Details withheld to protect credentials. Completed modules are resumable; no reset was attempted.')
  process.exitCode = 1
} finally { await pool?.end() }
