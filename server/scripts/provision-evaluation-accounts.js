import pg from 'pg'
import { readFile } from 'node:fs/promises'
import { provisioningConfig } from '../src/seed/provisioning-target.js'
import { provisionEvaluationAccounts } from '../src/seed/evaluation-accounts.js'

let pool
try {
  if (process.argv.slice(2).some(arg => arg !== '--authorize-demo-provisioning')) throw new Error('Passwords must never be command arguments.')
  if (process.stdin.isTTY) throw new Error('Use the secure prompt helper or a secret-manager stdin pipe.')
  const manifest = JSON.parse(await readFile(process.env.DEMO_PROVISION_MANIFEST, 'utf8'))
  const authorized = process.argv.includes('--authorize-demo-provisioning')
  const configuration = provisioningConfig(manifest, process.env, { authorized })
  let input = '', length = 0
  for await (const chunk of process.stdin) {
    length += chunk.length
    if (length > 16384) throw new Error('Oversized password input.')
    input += chunk.toString('utf8')
  }
  const passwords = JSON.parse(input); input = ''
  pool = new pg.Pool(configuration)
  try { console.log(JSON.stringify(await provisionEvaluationAccounts(pool, manifest, process.env, passwords, { authorized }))) }
  finally { for (const key of Object.keys(passwords)) passwords[key] = '' }
} catch {
  console.error('Evaluation provisioning refused or failed. Verify secure stdin, target authorization, fresh backup, migrations and identity collisions. No password reset or role promotion was attempted. Secret details withheld.')
  process.exitCode = 1
} finally { await pool?.end() }
