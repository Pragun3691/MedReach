import { closePool, getPool } from '../src/db/pool.js'
import { runSyntheticDemoSeed } from '../src/seed/synthetic-demo-seed.js'

function parseArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
  }
}

function assertSafeSeedTarget(environment = process.env) {
  if (environment.NODE_ENV === 'production') {
    throw new Error('Refusing to run synthetic demonstration seed in NODE_ENV=production.')
  }
  const rawUrl = (environment.DATABASE_URL ?? '').trim()
  if (!rawUrl) {
    throw new Error('DATABASE_URL is required to run the synthetic demonstration seed.')
  }
  const parsed = new URL(rawUrl)
  const hostname = parsed.hostname.toLowerCase()
  const isLoopback = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
  if (!isLoopback || hostname.includes('neon.tech')) {
    throw new Error(`Refusing unsafe non-local database host "${hostname}" for synthetic demonstration seed.`)
  }
}

async function main() {
  const { dryRun } = parseArgs(process.argv.slice(2))
  assertSafeSeedTarget(process.env)

  const pool = getPool()
  try {
    const summary = await runSyntheticDemoSeed(pool, { dryRun })
    console.log(JSON.stringify(summary))
  } finally {
    await closePool()
  }
}

main().catch((error) => {
  console.error(error?.message ?? 'Synthetic demonstration seed failed.')
  process.exit(1)
})
