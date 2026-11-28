import { getPool } from '../db/pool.js'

export function createCheckoutRepository(databaseProvider = getPool) {
  return {
    async snapshot(patientId, medicineIds, appointmentId, now) {
      const client = await databaseProvider().connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
        const medicines = await client.query(`SELECT id, name, is_active, stock_quantity, price, prescription_classification
          FROM medicines WHERE id = ANY($1::bigint[]) ORDER BY id`, [medicineIds])
        const prescriptions = await client.query(`SELECT p.id::text AS prescription_item_id, p.medicine_id::text AS medicine_id,
          to_char(c.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS completed_at,
          to_char((c.finished_at + interval '720 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS expires_at,
          GREATEST(0, p.authorized_quantity::numeric - COALESCE((
            SELECT SUM(x.allocated_quantity) FROM medicine_prescription_allocations x
            WHERE x.prescription_item_id = p.id AND x.released_at IS NULL), 0))::text AS remaining_quantity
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
