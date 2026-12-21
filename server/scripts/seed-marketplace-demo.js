// Explicit local-only, insert-only demonstration data. Never called by startup.
import pg from 'pg'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createDatabaseConfig } from '../src/config/database.js'
import { assertSafeTestDatabaseUrl, assertConnectedTestDatabase } from '../src/config/test-database.js'
import { medicineFixtures } from '../src/seed/marketplace-data.js'
import { createMedicineSchema } from '../src/validation/marketplace.schemas.js'

export function assertDemoDatabase(environment) {
  const development = environment.MARKETPLACE_DEMO_TARGET === 'local-development'
  if (!development) {
    const target = assertSafeTestDatabaseUrl(environment.TEST_DATABASE_URL, environment)
    if ((environment.DATABASE_SSL && environment.DATABASE_SSL !== 'false') || environment.DATABASE_SSL_CA) {
      throw new Error('Refusing unapproved demo TLS configuration.')
    }
    return createDatabaseConfig({ ...environment, DATABASE_URL: target.connectionString })
  }
  if (environment.NODE_ENV === 'test' || environment.TEST_DATABASE_URL) {
    throw new Error('Development seeding is prohibited in a test environment.')
  }
  let target
  try { target = new URL(environment.DATABASE_URL) } catch { throw new Error('Configure the approved disposable local database first.') }
  if (environment.NODE_ENV === 'production' || !['postgres:', 'postgresql:'].includes(target.protocol)
    || target.hostname !== '127.0.0.1'
    || target.port !== '55459'
    || target.pathname !== '/postgres'
    || target.username !== 'medreach_dev'
    || target.search || target.hash || environment.PGOPTIONS || environment.PGSERVICE || environment.PGSERVICEFILE
    || (environment.DATABASE_SSL && environment.DATABASE_SSL !== 'false') || environment.DATABASE_SSL_CA) {
    throw new Error('Refusing unapproved demo target; local development requires explicit MARKETPLACE_DEMO_TARGET=local-development and the fixed local development endpoint/role.')
  }
  return createDatabaseConfig(environment)
}

// Business fixture insertion; caller must verify target and own the transaction.
export async function insertMarketplaceDemo(client) {
  const products = medicineFixtures.map(product => createMedicineSchema.parse(product))
  const result = { inserted: 0, skipped: 0, fixtures: products.length, records: [] }
    for (const product of products) {
      // Check inactive/renamed records too. A unique per-product demo image keeps
      // renamed entries recognizable. Never reactivate, restock or edit a match.
      const existing = await client.query(`SELECT id FROM medicines
        WHERE image_path=$1 OR (lower(btrim(name))=lower(btrim($2)) AND lower(btrim(manufacturer))=lower(btrim($3))) LIMIT 1`,
      [product.imagePath, product.name, product.manufacturer])
      if (existing.rows.length) { result.skipped++; result.records.push({ name: product.name, action: 'preserved' }); continue }
      const inserted = await client.query(`INSERT INTO medicines
        (name,name_hi,manufacturer,strength,dosage_form,category,description,description_hi,prescription_classification,selling_unit,price,stock_quantity,image_path,is_active)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT DO NOTHING RETURNING id`,
      [product.name, product.nameHi, product.manufacturer, product.strength, product.dosageForm, product.category,
        product.description, product.descriptionHi, product.prescriptionClassification, product.sellingUnit,
        product.price, product.stockQuantity, product.imagePath, product.isActive])
      if (inserted.rows.length) { result.inserted++; result.records.push({ name: product.name, action: 'inserted', id: String(inserted.rows[0].id) }) }
      else { result.skipped++; result.records.push({ name: product.name, action: 'preserved after conflict' }) }
    }
  return result
}

export async function seedMarketplaceDemo(environment = process.env, databaseProvider) {
  const configuration = assertDemoDatabase(environment)
  const products = medicineFixtures.map(product => createMedicineSchema.parse(product))
  const ownedPool = databaseProvider ? null : new pg.Pool({ ...configuration, connectionTimeoutMillis: 5000 })
  const pool = databaseProvider ? databaseProvider() : ownedPool
  let client, begun = false
  const result = { inserted: 0, skipped: 0, fixtures: products.length, records: [] }
  try {
    client = await pool.connect()
    const development = environment.MARKETPLACE_DEMO_TARGET === 'local-development'
    if (development) {
      const identity = (await client.query("SELECT current_database()=$1 AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=$2 AND current_user='medreach_dev' AND session_user='medreach_dev' AS approved",
        ['postgres', 55459])).rows[0]
      if (!identity?.approved) throw new Error('Connected target is not approved.')
    } else {
      await assertConnectedTestDatabase(client, environment)
    }
    await client.query('BEGIN'); begun = true
    await client.query('SET LOCAL search_path TO public')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('medreach-fictional-marketplace-demo-v1'))")
    Object.assign(result, await insertMarketplaceDemo(client))
    await client.query('COMMIT'); begun = false
    return result
  } catch (error) {
    if (begun) await client.query('ROLLBACK')
    throw error
  } finally { client?.release(); if (ownedPool) await ownedPool.end() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await seedMarketplaceDemo()
    console.log(`Fictional demo seed: ${result.inserted} inserted, ${result.skipped} preserved. No existing records changed.`)
    const status = { completedAt: new Date().toISOString(), target: process.env.MARKETPLACE_DEMO_TARGET === 'local-development' ? '127.0.0.1:55459/postgres' : '127.0.0.1:55459/medreach_test', ...result }
    await writeFile(fileURLToPath(new URL('../m72-demo-seed-status.json', import.meta.url)), JSON.stringify(status, null, 2))
  } catch {
    console.error('Local demo seed failed or was refused. Connection details withheld. No reset or migration attempted; an active transaction is rolled back.')
    process.exitCode = 1
  }
}
