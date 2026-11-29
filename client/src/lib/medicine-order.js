export const medicineOrderStatuses=['placed','confirmed','processing','shipped','delivered','cancelled']
export const nextMedicineOrderStatus = { placed: 'confirmed', confirmed: 'processing', processing: 'shipped', shipped: 'delivered' }
export function canAdminCancelMedicineOrder(order) {
  return order?.canCancel === true && ['placed', 'confirmed', 'processing'].includes(order.status)
}
