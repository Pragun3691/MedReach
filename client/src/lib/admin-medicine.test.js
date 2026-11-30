import { describe, expect, it } from 'vitest'
import { medicineChanges, medicineForm, medicineIdentityFields, validateMedicineForm } from './admin-medicine.js'

const product = { name: 'Fictional Zora', nameHi: null, manufacturer: 'Fictional Labs', strength: 'Demo strength', dosageForm: 'tablet', category: 'other', description: null, descriptionHi: null, prescriptionClassification: 'otc', sellingUnit: 'tablet', price: '1.50', stockQuantity: 10, imagePath: null, isActive: true }
const form = overrides => ({ ...medicineForm(product), ...overrides })
describe('Admin medicine form validation and patch planning', () => {
  it('round-trips supported fields while keeping exact money and nullable content', () => {
    const result = validateMedicineForm(form())
    expect(result.errors).toEqual({})
    expect(result.payload).toEqual(product)
    expect(medicineForm(null)).toMatchObject({ isActive: true, stockQuantity: '0', price: '' })
  })
  it.each([['0', '0.00'], ['1.5', '1.50'], ['99999999.99', '99999999.99']])('preserves exact valid monetary input %s', (price, expected) => {
    const result = validateMedicineForm(form({ price }))
    expect(result.errors).toEqual({}); expect(result.payload.price).toBe(expected)
  })
  it.each(['-1', 'NaN', 'Infinity', '1e3', '1.001', '100000000.00', ' 1.00', '01.00', '1,000', 1.5])('rejects invalid monetary input %s', price => {
    expect(validateMedicineForm(form({ price })).errors.price).toBe('invalidMedicinePrice')
  })
  it.each(['-1', '1.5', '', '1e3', 'Infinity', '2147483648'])('rejects invalid stock input %s', stockQuantity => {
    expect(validateMedicineForm(form({ stockQuantity })).errors.stockQuantity).toBe('invalidMedicineStock')
  })
  it.each(['0', '2147483647'])('accepts the exact stock boundary %s', stockQuantity => {
    const result = validateMedicineForm(form({ stockQuantity }))
    expect(result.errors).toEqual({}); expect(result.payload.stockQuantity).toBe(Number(stockQuantity))
  })
  it.each(['name', 'manufacturer', 'strength'])('requires nonblank %s', key => {
    expect(validateMedicineForm(form({ [key]: '   ' })).errors[key]).toBe('invalidMedicineText')
  })
  it('enforces text limits and supported enums without forwarding unknown fields', () => {
    const result = validateMedicineForm(form({ nameHi: 'a'.repeat(201), descriptionHi: 'b'.repeat(4001), dosageForm: 'unsupported', sellingUnit: 'box', category: 'bad', prescriptionClassification: 'bad', patientNotes: 'must not be sent' }))
    expect(Object.keys(result.errors).sort()).toEqual(['category', 'descriptionHi', 'dosageForm', 'nameHi', 'prescriptionClassification', 'sellingUnit'])
    expect(result.payload).not.toHaveProperty('patientNotes')
  })
  it.each(['https://example.test/image.png', '//example.test/image.svg', '/images/medicines/../secret.svg', '/images/medicines/%2e%2e/secret.svg', '/images/medicines/a.svg?script=1', '/images/medicines/a\\b.svg'])('rejects unsafe or unsupported image path %s', imagePath => {
    expect(validateMedicineForm(form({ imagePath })).errors.imagePath).toBe('invalidMedicineImage')
  })
  it('supports existing local image assets and optional localized content', () => {
    const result = validateMedicineForm(form({ nameHi: ' काल्पनिक ज़ोरा ', description: ' Demo ', descriptionHi: ' काल्पनिक ', imagePath: '/images/medicines/demo/zora.svg', isActive: false }))
    expect(result.errors).toEqual({})
    expect(result.payload).toMatchObject({ nameHi: 'काल्पनिक ज़ोरा', description: 'Demo', descriptionHi: 'काल्पनिक', imagePath: '/images/medicines/demo/zora.svg', isActive: false })
  })
  it('builds only explicit edited fields so an inventory conflict cannot resend untouched stock', () => {
    const result = validateMedicineForm(form({ price: '2.00' }))
    expect(medicineChanges({ ...product, updatedAt: '2030-01-01T00:00:00.123456Z' }, result.payload)).toEqual({ price: '2.00' })
    expect(medicineChanges(product, validateMedicineForm(form({ stockQuantity: '12', isActive: false })).payload)).toEqual({ stockQuantity: 12, isActive: false })
  })
  it('normalizes equivalent price input and locks exactly the backend-protected identity fields', () => {
    expect(medicineChanges(product, validateMedicineForm(form({ price: '1.5' })).payload)).toEqual({})
    expect(medicineIdentityFields).toEqual(['name', 'manufacturer', 'strength', 'dosageForm', 'sellingUnit', 'prescriptionClassification'])
  })
})
