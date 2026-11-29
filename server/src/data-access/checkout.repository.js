import { getPool } from '../db/pool.js'

export function createCheckoutRepository(databaseProvider = getPool) {
  return {
    async syncCandidates(patientId, { after, limit }, now) {
      const result = await databaseProvider().query(`SELECT p.id::text AS prescription_item_id,
        c.id::text AS consultation_id, a.id::text AS appointment_id, p.medicine_id::text AS medicine_id,
        p.authorized_quantity,
        to_char(c.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS completed_at,
        to_char((c.finished_at + interval '720 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS expires_at
        FROM consultation_prescription_items p JOIN consultations c ON c.id=p.consultation_id
        JOIN appointments a ON a.id=c.appointment_id
        WHERE a.patient_id=$1 AND a.status='completed' AND c.finished_at IS NOT NULL
          AND c.finished_at <= $2::timestamptz AND c.finished_at + interval '720 hours' > $2::timestamptz
          AND p.medicine_id IS NOT NULL AND p.authorized_quantity > 0
          AND ($3::bigint IS NULL OR p.id > $3::bigint)
        ORDER BY p.id ASC LIMIT $4`, [patientId, now, after ?? null, limit+1])
      return result.rows
    },
    async snapshot(patientId, medicineIds, appointmentId, now) {
      const client = await databaseProvider().connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
        const medicines = await client.query(`SELECT id, name, is_active, GREATEST(0,stock_quantity-COALESCE((SELECT sum(r.quantity) FROM medicine_inventory_reservations r
          JOIN medicine_payments mp ON mp.id=r.payment_id WHERE r.medicine_id=medicines.id
          AND mp.status IN ('creating','uncertain','checkout_started') AND mp.expires_at>clock_timestamp()),0))::int AS stock_quantity, price, prescription_classification
          FROM medicines WHERE id = ANY($1::bigint[]) ORDER BY id`, [medicineIds])
        const prescriptions = await client.query(`SELECT p.id::text AS prescription_item_id, p.medicine_id::text AS medicine_id,
          to_char(c.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS completed_at,
          to_char((c.finished_at + interval '720 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS expires_at,
          GREATEST(0, p.authorized_quantity::numeric - COALESCE((
            SELECT SUM(x.allocated_quantity) FROM medicine_prescription_allocations x
            WHERE x.prescription_item_id = p.id AND x.released_at IS NULL), 0)-COALESCE((SELECT sum(r.quantity) FROM medicine_entitlement_reservations r
            JOIN medicine_payments mp ON mp.id=r.payment_id WHERE r.prescription_item_id=p.id
            AND mp.status IN ('creating','uncertain','checkout_started') AND mp.expires_at>$3::timestamptz),0))::text AS remaining_quantity
          FROM consultation_prescription_items p
          JOIN consultations c ON c.id = p.consultation_id
          JOIN appointments a ON a.id = c.appointment_id
          JOIN medicines m ON m.id = p.medicine_id
          WHERE a.patient_id = $1 AND a.status = 'completed' AND c.finished_at IS NOT NULL
            AND c.finished_at <= $3::timestamptz AND c.finished_at + interval '720 hours' > $3::timestamptz
            AND p.medicine_id = ANY($2::bigint[]) AND p.authorized_quantity > 0
            AND m.is_active AND m.prescription_classification = 'prescription_only'
            AND ($4::bigint IS NULL OR a.id = $4)
          ORDER BY c.finished_at ASC, p.id ASC`, [patientId, medicineIds, now, appointmentId ?? null])
        await client.query('COMMIT')
        return { medicines: medicines.rows, prescriptions: prescriptions.rows }
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally { client.release() }
    },
  }
}
export const checkoutRepository = createCheckoutRepository()
