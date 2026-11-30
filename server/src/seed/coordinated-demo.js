import { createHash } from 'node:crypto'
import { insertMarketplaceDemo } from '../../scripts/seed-marketplace-demo.js'
import { runSyntheticDemoSeed } from './synthetic-demo-seed.js'
import { seedHealthHubDemo } from './health-hub-demo-seed.js'
import { createArticleRepository } from '../data-access/article.repository.js'
import { createArticleService } from '../services/article.service.js'
import { createPostgresArticleCoverStorage } from '../storage/article-cover.storage.js'
import { executeMedicineCheckout } from '../data-access/medicine-order.repository.js'
import { provisioningConfig, verifyProvisioningTarget, verifyProvisioningBackup } from './provisioning-target.js'

export async function withProvisioningTransaction(pool, operation) {
  const client = await pool.connect()
  try { await client.query('BEGIN'); const result = await operation(client); await client.query('COMMIT'); return result }
  catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}

async function seedSimulatedOrders(client) {
  const patient = (await client.query("SELECT id FROM users WHERE email='patient.demo.1@medreach.example.test' AND role='patient'")).rows[0]
  const consultation = (await client.query(`SELECT c.id FROM consultations c JOIN appointments a ON a.id=c.appointment_id WHERE a.patient_id=$1 AND a.status='completed' AND c.finished_at IS NOT NULL ORDER BY c.id LIMIT 1`, [patient?.id])).rows[0]
  if (!patient || !consultation) throw new Error('Coordinated clinical demonstration fixtures are missing.')
  const products = (await client.query("SELECT id,name,price,prescription_classification FROM medicines WHERE image_path LIKE '/images/medicines/demo-%' AND is_active ORDER BY id")).rows
  let created = 0
  for (const classification of ['otc', 'prescription_only']) {
    const product = products.find(row => row.prescription_classification === classification)
    if (!product) throw new Error('Required fictional medicine fixture missing.')
    const key = `synthetic-demonstration-${classification}-v1`
    if ((await client.query('SELECT id FROM medicine_orders WHERE patient_id=$1 AND idempotency_key=$2', [patient.id, key])).rowCount) continue
    if (classification === 'prescription_only') {
      await client.query(`INSERT INTO consultation_prescription_items(consultation_id,position,medicine_name,dosage,frequency,duration,instructions,medicine_id,authorized_quantity)
        SELECT $1,COALESCE(MAX(position),0)+1,$2,'Synthetic only','Synthetic only','Synthetic only','Demonstration entitlement; not medical advice.',$3,5 FROM consultation_prescription_items WHERE consultation_id=$1
        HAVING NOT EXISTS(SELECT 1 FROM consultation_prescription_items WHERE consultation_id=$1 AND medicine_id=$3)`, [consultation.id, product.name, product.id])
    }
    const payload = { items: [{ medicineId: String(product.id), quantity: 1, expectedUnitPrice: product.price }], expectedTotalAmount: product.price }
    const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
    // Explicit historical simulation: reuse stock/entitlement invariants, create no payment/provider rows.
    await executeMedicineCheckout(client, String(patient.id), key, hash, payload)
    created++
  }
  return { simulatedOrdersCreated: created }
}

export async function provisionDemo(pool, manifest, environment, { dryRun = true, authorized = false } = {}) {
  provisioningConfig(manifest, environment, { authorized })
  const identity = await verifyProvisioningTarget(pool, manifest)
  if (dryRun) {
    const counts = (await pool.query(`SELECT (SELECT count(*) FROM users)::int AS users,(SELECT count(*) FROM medicines)::int AS medicines,(SELECT count(*) FROM health_articles)::int AS articles`)).rows[0]
    return { dryRun: true, identity, counts, plan: ['13 medicines', '14 approved fictional Doctors plus verification examples', '5 fictional Patients and free clinical records', '10 bilingual articles and persistent covers', '2 simulated historical orders; no payment records'] }
  }
  await verifyProvisioningBackup(manifest)
  const lock = await pool.connect()
  let acquired = false
  try {
    acquired = (await lock.query("SELECT pg_try_advisory_lock(hashtext('medreach-coordinated-provision-v1')) AS acquired")).rows[0].acquired
    if (!acquired) throw new Error('Another coordinated provision is running.')
    const marketplace = await withProvisioningTransaction(pool, insertMarketplaceDemo)
    const clinical = await runSyntheticDemoSeed(pool)
    const articleService = createArticleService(createArticleRepository(() => pool), createPostgresArticleCoverStorage({ databaseProvider: () => pool }))
    const healthHub = await seedHealthHubDemo({ pool, articleService, envInput: environment, assertTargetDatabase: () => verifyProvisioningTarget(pool, manifest) })
    const orders = await withProvisioningTransaction(pool, seedSimulatedOrders)
    return { dryRun: false, identity, marketplace, clinical, healthHub, orders }
  } finally {
    let destroy = false
    try { if (acquired) await lock.query("SELECT pg_advisory_unlock(hashtext('medreach-coordinated-provision-v1'))") }
    catch { destroy = true }
    finally { lock.release(destroy) }
  }
}
