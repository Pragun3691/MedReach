import { describe, expect, it } from 'vitest'
import { groupPrescriptionMedicines, remainingEntitlement, prescriptionCartAllowance } from './prescription-cart.js'

const instant = Date.parse('2030-01-01T00:00:00Z')
const item = { id: '11', medicineId: '9007199254740993', medicineName: 'Fictional Zora', authorizedQuantity: 8 }
const group = groupPrescriptionMedicines([item])[0]
const product = { isActive: true, stockQuantity: 20, prescriptionClassification: 'prescription_only' }
const row = (id = '11', quantity = '8', expiresAt = '2030-01-02T00:00:00Z') => ({ prescriptionItemId: id, remainingQuantity: quantity, expiresAt })
const eligibility = (prescriptions = [row()], remainingQuantity = '8') => ({ available: true, requiresPrescription: true, stockQuantity: 20, prescriptions, remainingQuantity })

describe('prescription cart planning', () => {
  it('groups duplicate medicine references while retaining exact prescription and medicine IDs', () => {
    const groups = groupPrescriptionMedicines([item, { ...item, id: '12', authorizedQuantity: 4 }, item])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ medicineId: '9007199254740993', authorizedQuantity: 12 })
    expect(groups[0].items.map(value => value.id)).toEqual(['11', '12'])
  })
  it('never matches manual entries by name and rejects invalid linked quantities', () => {
    expect(groupPrescriptionMedicines([{ ...item, medicineId: null }, { ...item, authorizedQuantity: null }, { ...item, authorizedQuantity: 1001 }])).toEqual([])
  })
  it('deduplicates entitlement IDs instead of adding repeated API rows', () => {
    expect(remainingEntitlement(eligibility([row(), row()], '16'), null, instant)).toBe(8n)
  })
  it('caps unique entitlement by the reported quantity and keeps bigint arithmetic exact', () => {
    expect(remainingEntitlement(eligibility([row('11', '9007199254740993')], '9007199254740992'), null, instant)).toBe(9007199254740992n)
  })
  it('excludes expired rows at the exact expiry instant and rows from other prescriptions', () => {
    const rows = [row('11', '8', '2030-01-01T00:00:00Z'), row('12'), row('13')]
    expect(remainingEntitlement(eligibility(rows, '24'), new Set(['11', '12']), instant)).toBe(8n)
  })
  it('fails closed for missing, inactive or malformed entitlement', () => {
    expect(remainingEntitlement(null, null, instant)).toBe(0n)
    expect(remainingEntitlement({ ...eligibility(), available: false }, null, instant)).toBe(0n)
    expect(remainingEntitlement(eligibility([row('11', '-1')]), null, instant)).toBe(0n)
  })
  it('subtracts existing cart quantity from both scoped and aggregate limits without combining them', () => {
    const scoped = eligibility([row('11', '5')], '5')
    const aggregate = eligibility([row('11', '5'), row('12', '20')], '25')
    expect(prescriptionCartAllowance(group, product, scoped, aggregate, [{ medicineId: item.medicineId, quantity: 3 }], instant)).toMatchObject({ maximum: 5, addable: 2 })
  })
  it('enforces a smaller aggregate allowance even if appointment eligibility is older', () => {
    expect(prescriptionCartAllowance(group, product, eligibility(), eligibility([row('11', '2')], '2'), [], instant)).toMatchObject({ maximum: 2, addable: 2 })
  })
  it('uses the lowest stock snapshot', () => {
    expect(prescriptionCartAllowance(group, product, eligibility(), { ...eligibility(), stockQuantity: 3 }, [], instant)).toMatchObject({ maximum: 3, addable: 3 })
  })
  it('does not use another prescription item as this record’s entitlement', () => {
    expect(prescriptionCartAllowance(group, product, eligibility([row('12')]), eligibility([row('12')]), [], instant)).toMatchObject({ addable: 0, reason: 'noEntitlement' })
  })
  it('permits OTC products without consuming or requiring prescription entitlement', () => {
    const otc = { ...eligibility([], '0'), requiresPrescription: false, remainingQuantity: null }
    expect(prescriptionCartAllowance(group, { ...product, prescriptionClassification: 'otc' }, otc, otc, [], instant)).toMatchObject({ maximum: 8, addable: 8 })
  })
  it('blocks inactive, missing and out-of-stock products', () => {
    expect(prescriptionCartAllowance(group, null, eligibility(), eligibility(), [], instant).reason).toBe('unavailable')
    expect(prescriptionCartAllowance(group, { ...product, isActive: false }, eligibility(), eligibility(), [], instant).reason).toBe('unavailable')
    expect(prescriptionCartAllowance(group, { ...product, stockQuantity: 0 }, eligibility(), eligibility(), [], instant).reason).toBe('outOfStock')
  })
  it('enforces 50-medicine capacity while allowing an existing medicine to be topped up', () => {
    const cart = Array.from({ length: 50 }, (_, index) => ({ medicineId: String(index + 1), quantity: 1 }))
    expect(prescriptionCartAllowance(group, product, eligibility(), eligibility(), cart, instant)).toMatchObject({ addable: 0, reason: 'capacity' })
    cart[0] = { medicineId: item.medicineId, quantity: 1 }
    expect(prescriptionCartAllowance(group, product, eligibility(), eligibility(), cart, instant).addable).toBe(7)
  })
  it('caps duplicate-item bulk quantities at the 1000-unit cart limit', () => {
    const many = groupPrescriptionMedicines([{ ...item, authorizedQuantity: 1000 }, { ...item, id: '12', authorizedQuantity: 1000 }])[0]
    const eligible = eligibility([row('11', '1000'), row('12', '1000')], '2000')
    const result = prescriptionCartAllowance(many, { ...product, stockQuantity: 5000 }, { ...eligible, stockQuantity: 5000 }, { ...eligible, stockQuantity: 5000 }, [], instant)
    expect(result.maximum).toBe(1000)
  })
})
