import { getPool } from '../db/pool.js'
import { AppError } from '../errors/app-error.js'
import { parseBigintId } from '../lib/marketplace-ids.js'
import { calculateLineTotalPaise, formatPaiseToMoney, parseMoneyToPaise, sumPaise, MarketplaceMoneyError } from '../lib/marketplace-money.js'

const fail = (code, message) => { throw new AppError(409, code, message) }

export async function orderDetails(client, id, patientId) {
  const order = (await client.query('SELECT id, status, total_amount, created_at FROM medicine_orders WHERE id=$1 AND patient_id=$2', [id, patientId])).rows[0]
  const items = (await client.query(`SELECT id, medicine_id, quantity, medicine_name_snapshot, medicine_name_hi_snapshot,
    manufacturer_snapshot, strength_snapshot, dosage_form_snapshot, selling_unit_snapshot, unit_price_snapshot,
    line_total, prescription_classification_snapshot FROM medicine_order_items WHERE order_id=$1 ORDER BY medicine_id`, [id])).rows
  const payment=(await client.query('SELECT id,status,refund_status FROM medicine_payments WHERE order_id=$1',[id])).rows[0]
  return { payment:payment?{id:String(payment.id),status:payment.status,refundStatus:payment.refund_status,mode:'test'}:null, id: parseBigintId(order.id), status: order.status, totalAmount: order.total_amount, createdAt: order.created_at,
    items: items.map(row => ({ id: parseBigintId(row.id), medicineId: parseBigintId(row.medicine_id), quantity: row.quantity,
      medicineName: row.medicine_name_snapshot, medicineNameHi: row.medicine_name_hi_snapshot,
      manufacturer: row.manufacturer_snapshot, strength: row.strength_snapshot, dosageForm: row.dosage_form_snapshot,
      sellingUnit: row.selling_unit_snapshot, unitPrice: row.unit_price_snapshot, lineTotal: row.line_total,
      prescriptionClassification: row.prescription_classification_snapshot })) }
}

export function createMedicineOrderRepository(databaseProvider = getPool) {
  return {
    async reconcile(patientId, key) {
      const client = await databaseProvider().connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
        const row = (await client.query(`SELECT o.id FROM medicine_orders o JOIN users u ON u.id=o.patient_id
          WHERE o.patient_id=$1 AND o.idempotency_key=$2 AND u.role='patient' AND u.is_enabled`, [patientId, key])).rows[0]
        // Absence is not a cancellation fence: a delayed request may still commit.
        const result = row ? { resolved: true, order: await orderDetails(client, row.id, patientId) } : { resolved: false }
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally { client.release() }
    },
    async place(patientId, key, hash, payload) {
      const client = await databaseProvider().connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const result=await executeMedicineCheckout(client,patientId,key,hash,payload)
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        if (error instanceof MarketplaceMoneyError) throw new AppError(409, 'MONETARY_OVERFLOW', 'Checkout exceeds the supported monetary range.')
        throw error
      } finally { client.release() }
    },
  }
}
export const medicineOrderRepository = createMedicineOrderRepository()

// Caller owns the transaction; no provider I/O occurs while these locks are held.
export async function executeMedicineCheckout(client,patientId,key,hash,payload,options={}) {
        const patient = await client.query(`SELECT u.id FROM users u JOIN patient_profiles p ON p.user_id=u.id
          WHERE u.id=$1 AND u.role='patient' AND u.is_enabled FOR UPDATE OF u, p`, [patientId])
        if (!patient.rows[0]) throw new AppError(403, 'ROLE_FORBIDDEN', 'An enabled Patient account is required.')
        const existing = (await client.query('SELECT id, checkout_payload_hash FROM medicine_orders WHERE patient_id=$1 AND idempotency_key=$2', [patientId, key])).rows[0]
        if (existing) {
          if (existing.checkout_payload_hash !== hash) fail('IDEMPOTENCY_KEY_CONFLICT', 'This checkout key was used for a different request.')
          const order = await orderDetails(client, existing.id, patientId)
          return { order, idempotentReplay: true }
        }
        // Service canonicalizes IDs numerically. Acquire all medicine locks before prescription locks.
        const medicines = []
        for (const item of payload.items) {
          const row = (await client.query('SELECT * FROM medicines WHERE id=$1 FOR UPDATE', [item.medicineId])).rows[0]
          if (!row?.is_active) fail('MEDICINE_UNAVAILABLE', 'A selected medicine is unavailable.')
          medicines.push(row)
        }
        const holds=[]
        for(const m of medicines) holds.push((await client.query(`SELECT COALESCE(sum(r.quantity),0)::text AS quantity
          FROM medicine_inventory_reservations r JOIN medicine_payments p ON p.id=r.payment_id
          WHERE r.medicine_id=$1 AND p.status IN ('creating','uncertain','checkout_started')
          AND p.expires_at>clock_timestamp() AND ($2::bigint IS NULL OR p.id<>$2)`,[m.id,options.paymentId??null])).rows[0])
        const amounts = payload.items.map((item, index) => {
          const medicine = medicines[index]
          if (BigInt(medicine.stock_quantity) - BigInt(holds[index]?.quantity ?? 0) < BigInt(item.quantity)) fail('INSUFFICIENT_STOCK', 'A selected medicine has insufficient stock.')
          if (parseMoneyToPaise(medicine.price) !== parseMoneyToPaise(item.expectedUnitPrice)) fail('CHECKOUT_PRICE_CHANGED', 'Prices changed. Review a new preview before confirming.')
          return calculateLineTotalPaise(parseMoneyToPaise(medicine.price), item.quantity)
        })
        const total = formatPaiseToMoney(sumPaise(amounts))
        if (total !== payload.expectedTotalAmount) fail('CHECKOUT_PRICE_CHANGED', 'The total changed. Review a new preview before confirming.')
        const rxMedicineIds = medicines.filter(row => row.prescription_classification === 'prescription_only').map(row => row.id)
        // Lock order is numeric prescription ID, independent of FIFO business ordering below.
        const lockedPrescriptions = await client.query(`SELECT p.id FROM consultation_prescription_items p
          JOIN consultations c ON c.id=p.consultation_id JOIN appointments a ON a.id=c.appointment_id
          WHERE a.patient_id=$1 AND a.status='completed' AND c.finished_at IS NOT NULL
            AND p.medicine_id=ANY($2::bigint[]) AND p.authorized_quantity>0
          ORDER BY p.id FOR UPDATE OF p`, [patientId, rxMedicineIds])
        // READ COMMITTED refresh after locks; use a database timestamp taken after all waits.
        const instant = (await client.query("SELECT clock_timestamp()::text AS instant")).rows[0].instant
        if(options.paymentId && !(await client.query(`SELECT id FROM medicine_payments
          WHERE id=$1 AND expires_at>$2::timestamptz AND status IN ('creating','uncertain','checkout_started')`,[options.paymentId,instant])).rows[0]) {
          fail('PAYMENT_RESERVATION_EXPIRED','The checkout reservation expired while waiting for inventory.')
        }
        const prescriptions = (await client.query(`SELECT p.id, p.medicine_id,
          GREATEST(0,p.authorized_quantity::numeric-COALESCE((SELECT SUM(x.allocated_quantity)
            FROM medicine_prescription_allocations x WHERE x.prescription_item_id=p.id AND x.released_at IS NULL),0)-COALESCE((SELECT SUM(r.quantity) FROM medicine_entitlement_reservations r
            JOIN medicine_payments mp ON mp.id=r.payment_id WHERE r.prescription_item_id=p.id
            AND mp.status IN ('creating','uncertain','checkout_started') AND mp.expires_at>$3::timestamptz
            AND ($5::bigint IS NULL OR mp.id<>$5)),0))::text AS remaining
          FROM consultation_prescription_items p JOIN consultations c ON c.id=p.consultation_id
          JOIN appointments a ON a.id=c.appointment_id
          WHERE a.patient_id=$1 AND a.status='completed' AND c.finished_at IS NOT NULL
            AND c.finished_at <= $3::timestamptz AND c.finished_at + interval '720 hours' > $3::timestamptz
            AND p.medicine_id=ANY($2::bigint[]) AND p.authorized_quantity>0 AND p.id=ANY($4::bigint[])
          ORDER BY c.finished_at,p.id`, [patientId, rxMedicineIds, instant, lockedPrescriptions.rows.map(row => row.id),options.paymentId??null])).rows
        const plans = payload.items.map((item, index) => {
          if (medicines[index].prescription_classification === 'otc') return []
          let needed = item.quantity
          const plan = []
          for (const prescription of prescriptions.filter(row => row.medicine_id === item.medicineId)) {
            const available = BigInt(prescription.remaining)
            const quantity = Number(available < BigInt(needed) ? available : BigInt(needed))
            if (quantity > 0) plan.push({ id: prescription.id, quantity })
            needed -= quantity
            if (needed === 0) break
          }
          if (needed) fail('PRESCRIPTION_ELIGIBILITY_INSUFFICIENT', 'A selected medicine has insufficient prescription entitlement.')
          return plan
        })
        if(options.reserve){
          if(sumPaise(amounts)===0n)fail('MEDICINE_PAYMENT_AMOUNT_UNSUPPORTED','Online medicine checkout requires a positive total.')
          const payment=(await client.query(`INSERT INTO medicine_payments(patient_id,idempotency_key,payload_hash,payload,amount_paise)
            VALUES($1,$2,$3,$4,$5) RETURNING *`,[patientId,key,hash,JSON.stringify(payload),sumPaise(amounts)])).rows[0]
          for(const [index,item] of payload.items.entries()){
            await client.query('INSERT INTO medicine_inventory_reservations(payment_id,medicine_id,quantity) VALUES($1,$2,$3)',[payment.id,item.medicineId,item.quantity])
            for(const allocation of plans[index]) await client.query('INSERT INTO medicine_entitlement_reservations(payment_id,prescription_item_id,quantity) VALUES($1,$2,$3)',[payment.id,allocation.id,allocation.quantity])
          }
          return payment
        }
        const id = (await client.query(`INSERT INTO medicine_orders(patient_id,idempotency_key,checkout_payload_hash,total_amount)
          VALUES ($1,$2,$3,$4) RETURNING id`, [patientId, key, hash, total])).rows[0].id
        for (const [index, item] of payload.items.entries()) {
          const m = medicines[index]
          const itemId = (await client.query(`INSERT INTO medicine_order_items(order_id,medicine_id,quantity,
            medicine_name_snapshot,medicine_name_hi_snapshot,manufacturer_snapshot,strength_snapshot,dosage_form_snapshot,
            selling_unit_snapshot,unit_price_snapshot,line_total,prescription_classification_snapshot)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [id, m.id, item.quantity, m.name, m.name_hi, m.manufacturer, m.strength, m.dosage_form,
            m.selling_unit, m.price, formatPaiseToMoney(amounts[index]), m.prescription_classification])).rows[0].id
          for (const allocation of plans[index]) await client.query(`INSERT INTO medicine_prescription_allocations
            (order_item_id,prescription_item_id,allocated_quantity) VALUES ($1,$2,$3)`, [itemId, allocation.id, allocation.quantity])
          await client.query(`UPDATE medicines SET stock_quantity=stock_quantity-$2,
            updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond') WHERE id=$1`, [m.id, item.quantity])
        }
        const order = await orderDetails(client, id, patientId)
        return { order, idempotentReplay: false }

}
