import { closePool, getPool } from '../src/db/pool.js'
import { assertLocalDevDatabaseConfig, refreshHealthHubDemoCovers } from '../src/seed/health-hub-demo-seed.js'
import { articleService } from '../src/services/article.service.js'

async function main() {
  assertLocalDevDatabaseConfig(process.env)
  const pool = getPool()
  const summary = await refreshHealthHubDemoCovers({ pool, articleService })
  console.log(JSON.stringify(summary, null, 2))
}

main()
  .catch(error => {
    const message = error instanceof Error ? error.message : 'Health Hub demo cover refresh failed.'
    console.error(message)
    process.exitCode = 1
  })
  .finally(closePool)
