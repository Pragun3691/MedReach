import { getPool } from '../db/pool.js'
import { AppError } from '../errors/app-error.js'
import { parseBigintId, sortUniqueBigintIds } from '../lib/marketplace-ids.js'
import { orderDetails } from './medicine-order.repository.js'

const notFound = () => new AppError(404, 'MEDICINE_ORDER_NOT_FOUND', 'Medicine order not found.')
const conflict = () => new AppError(409, 'MEDICINE_ORDER_STATE_CONFLICT', 'This order cannot perform that action in its current state.')
const nextStatus = { placed: 'confirmed', confirmed: 'processing', processing: 'shipped', shipped: 'delivered' }
const timestampColumns = { confirmed: 'confirmed_at', processing: 'processing_at', shipped: 'shipped_at', delivered: 'delivered_at' }
const canCancel = (status, role) => (role === 'admin' ? ['placed', 'confirmed', 'processing'] : ['placed']).includes(status)

export function createOrderManagementRepository(databaseProvider = getPool) {
  async function transaction(work, readOnly = false) {
    const client = await databaseProvider().connect()
    try {
      await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN ISOLATION LEVEL READ COMMITTED')
      const result = await work(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
  }

  async function find(client, actor, id) {
    // Explicit order allowlist: never select clinical content, allocations or checkout hashes.
    const row = (await client.query(`SELECT id, patient_id, confirmed_at, processing_at, shipped_at, delivered_at,
      cancelled_at, cancellation_reason FROM medicine_orders WHERE id=$1 AND ($2::boolean OR patient_id=$3)`,
    [id, actor.role === 'admin', actor.id])).rows[0]
    if (!row) throw notFound()
    const details = await orderDetails(client, id, row.patient_id)
    const result = { ...details, simulated: true, canCancel: canCancel(details.status, actor.role),
      confirmedAt: row.confirmed_at, processingAt: row.processing_at, shippedAt: row.shipped_at,
      deliveredAt: row.delivered_at, cancelledAt: row.cancelled_at, cancellationReason: row.cancellation_reason }
    if (actor.role === 'admin') {
      const buyer = (await client.query('SELECT id, full_name FROM users WHERE id=$1', [row.patient_id])).rows[0]
      result.buyer = { id: parseBigintId(buyer.id), fullName: buyer.full_name }
    }
    return result
  }

  async function lockOrder(client, actor, id) {
    // A nonlocking lookup only resolves the owning patient; ownership is rechecked under locks.
    const lookup = (await client.query('SELECT patient_id FROM medicine_orders WHERE id=$1 AND ($2::boolean OR patient_id=$3)', [id, actor.role === 'admin', actor.id])).rows[0]
    if (!lookup) throw notFound()
    const patient = (await client.query(`SELECT u.id, u.role, u.is_enabled FROM users u JOIN patient_profiles p ON p.user_id=u.id
      WHERE u.id=$1 FOR UPDATE OF u,p`, [lookup.patient_id])).rows[0]
    if (!patient) throw notFound()
    if (actor.role === 'admin') {
      const admin = (await client.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND is_enabled FOR SHARE", [actor.id])).rows[0]
      if (!admin) throw new AppError(403, 'ROLE_FORBIDDEN', 'An enabled Admin account is required.')
    } else if (actor.role !== 'patient' || patient.role !== 'patient' || !patient.is_enabled || parseBigintId(patient.id) !== parseBigintId(actor.id)) {
      throw new AppError(403, 'ROLE_FORBIDDEN', 'An enabled owning Patient is required.')
    }
    const order = (await client.query('SELECT id,patient_id,status FROM medicine_orders WHERE id=$1 FOR UPDATE', [id])).rows[0]
    if (!order || parseBigintId(order.patient_id) !== parseBigintId(patient.id)) throw notFound()
    return order
  }

  async function notify(client, order, status) {
    if (status === 'processing') return
    await client.query(`INSERT INTO notifications(recipient_user_id,type,message,action_path)
      VALUES ($1,$2,$3,$4)`, [order.patient_id, `medicine_order_${status}`,
      `Simulated medicine order #${parseBigintId(order.id)} ${status}.`, `/orders/${parseBigintId(order.id)}`])
  }

  return {
    async list(actor, { limit, offset, status }) {
      return transaction(async client => {
        const values = [actor.role === 'admin', actor.id, status ?? null]
        const where = '($1::boolean OR patient_id=$2) AND ($3::text IS NULL OR status=$3)'
        const total = (await client.query(`SELECT count(*)::int AS total FROM medicine_orders WHERE ${where}`, values)).rows[0].total
        const rows = (await client.query(`SELECT id FROM medicine_orders WHERE ${where}
          ORDER BY created_at DESC,id DESC LIMIT $4 OFFSET $5`, [...values, limit, offset])).rows
        const items = []
        for (const row of rows) items.push(await find(client, actor, row.id))
        return { items, limit, offset, total }
      }, true)
    },
    async get(actor, id) { return transaction(client => find(client, actor, id), true) },
    async transition(actor, id, status) {
      return transaction(async client => {
        const order = await lockOrder(client, actor, id)
        if (actor.role !== 'admin') throw new AppError(403, 'ROLE_FORBIDDEN', 'Admin access is required.')
        if (nextStatus[order.status] !== status) throw conflict()
        await client.query(`UPDATE medicine_orders SET status=$2,${timestampColumns[status]}=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1`, [id, status])
        await notify(client, order, status)
        return find(client, actor, id)
      })
    },
    async cancel(actor, id, reason) {
      return transaction(async client => {
        const order = await lockOrder(client, actor, id)
        if (!canCancel(order.status, actor.role)) throw conflict()
        if (actor.role === 'admin' && !reason?.trim()) throw new AppError(400, 'VALIDATION_ERROR', 'Admin cancellation requires a reason.')
        const items = (await client.query('SELECT id,medicine_id,quantity FROM medicine_order_items WHERE order_id=$1 ORDER BY medicine_id', [id])).rows
        for (const item of items) {
          const medicine = (await client.query('SELECT stock_quantity FROM medicines WHERE id=$1 FOR UPDATE', [item.medicine_id])).rows[0]
          if (!medicine || BigInt(medicine.stock_quantity) + BigInt(item.quantity) > 2147483647n) {
            throw new AppError(409, 'INVENTORY_OVERFLOW', 'Restoring this order would exceed the inventory range.')
          }
        }
        const allocations = (await client.query(`SELECT x.id,x.prescription_item_id FROM medicine_prescription_allocations x
          JOIN medicine_order_items i ON i.id=x.order_item_id WHERE i.order_id=$1 ORDER BY x.id`, [id])).rows
        for (const prescriptionId of sortUniqueBigintIds(allocations.map(row => row.prescription_item_id))) {
          await client.query('SELECT id FROM consultation_prescription_items WHERE id=$1 FOR UPDATE', [prescriptionId])
        }
        for (const allocation of allocations) await client.query('SELECT id FROM medicine_prescription_allocations WHERE id=$1 FOR UPDATE', [allocation.id])
        for (const item of items) await client.query(`UPDATE medicines SET stock_quantity=stock_quantity+$2,
          updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond') WHERE id=$1`, [item.medicine_id, item.quantity])
        await client.query(`UPDATE medicine_prescription_allocations SET released_at=clock_timestamp()
          WHERE id=ANY($1::bigint[]) AND released_at IS NULL`, [allocations.map(row => row.id)])
        await client.query(`UPDATE medicine_orders SET status='cancelled',cancelled_by_user_id=$2,
          cancellation_reason=$3,cancelled_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1`, [id, actor.id, reason ?? null])
        await client.query(`UPDATE medicine_payments SET refund_status='refund_required',updated_at=clock_timestamp()
          WHERE order_id=$1 AND status='captured' AND refund_status='none'`,[id])
        await notify(client, order, 'cancelled')
        return find(client, actor, id)
      })
    },
  }
}
export const orderManagementRepository = createOrderManagementRepository()
