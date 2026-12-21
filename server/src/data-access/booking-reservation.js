// Callers serialize writes on the slot row before checking its current occupancy.
export const heldBookingPayment = `status IN ('created', 'checkout_started', 'uncertain')
  AND reservation_expires_at > clock_timestamp()`

export async function readSlotOccupancy(client, slotId, ownPaymentId = null) {
  const { rows: [occupancy] } = await client.query(
    `SELECT start_at > clock_timestamp() AS is_future, EXISTS (
       SELECT 1 FROM appointments WHERE slot_id = $1 AND status = 'booked'
     ) AS is_booked, EXISTS (
       SELECT 1 FROM booking_payments WHERE slot_id = $1 AND ${heldBookingPayment}
         AND ($2::bigint IS NULL OR id <> $2)
     ) AS is_reserved
     FROM slots WHERE id = $1`,
    [slotId, ownPaymentId],
  )
  return occupancy
}
