import { medicineCategories } from '../i18n/marketplace-messages.js'

export const medicineIdentityFields = ['name', 'manufacturer', 'strength', 'dosageForm', 'sellingUnit', 'prescriptionClassification']
export const medicineDosageForms = ['tablet', 'capsule', 'syrup', 'suspension', 'drops', 'ointment', 'cream', 'gel', 'inhaler', 'injection', 'powder', 'solution', 'other']
export const medicineSellingUnits = ['tablet', 'capsule', 'bottle', 'tube', 'vial', 'sachet', 'inhaler', 'dropper', 'ampoule', 'unit']
export const medicineTextFields = [
  { key: 'name', label: 'englishName', max: 200, required: true },
  { key: 'nameHi', label: 'hindiName', max: 200 },
  { key: 'manufacturer', label: 'manufacturer', max: 160, required: true },
  { key: 'strength', label: 'strength', max: 100, required: true },
  { key: 'description', label: 'englishDescription', max: 4000, multiline: true },
  { key: 'descriptionHi', label: 'hindiDescription', max: 4000, multiline: true },
]
export const medicineSelectFields = [
  { key: 'dosageForm', label: 'dosageForm', values: medicineDosageForms },
  { key: 'category', label: 'category', values: medicineCategories },
  { key: 'prescriptionClassification', label: 'classification', values: ['otc', 'prescription_only'] },
  { key: 'sellingUnit', label: 'sellingUnit', values: medicineSellingUnits },
]
export const medicineEditableFields = [...medicineTextFields.map(field => field.key), ...medicineSelectFields.map(field => field.key), 'price', 'stockQuantity', 'imagePath', 'isActive']

export function medicineForm(medicine) {
  return Object.fromEntries(medicineEditableFields.map(key => [key, medicine ? key === 'stockQuantity' ? String(medicine[key]) : medicine[key] ?? ''
    : key === 'isActive' ? true : key === 'stockQuantity' ? '0' : key === 'dosageForm' ? 'tablet' : key === 'category' ? 'other'
      : key === 'prescriptionClassification' ? 'otc' : key === 'sellingUnit' ? 'tablet' : '']))
}

export function validateMedicineForm(form) {
  const errors = {}
  const payload = {}
  for (const field of medicineTextFields) {
    const value = typeof form[field.key] === 'string' ? form[field.key].trim() : ''
    if ((field.required && !value) || value.length > field.max) errors[field.key] = 'invalidMedicineText'
    payload[field.key] = field.required ? value : value || null
  }
  for (const field of medicineSelectFields) {
    if (!field.values.includes(form[field.key])) errors[field.key] = 'invalidMedicineChoice'
    payload[field.key] = form[field.key]
  }
  // Keep money as a string throughout; no Number/parseFloat/Date conversion.
  if (typeof form.price !== 'string' || !/^(0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(form.price)) errors.price = 'invalidMedicinePrice'
  else {
    const [whole, fraction = ''] = form.price.split('.')
    payload.price = `${whole}.${fraction.padEnd(2, '0')}`
  }
  if (typeof form.stockQuantity !== 'string' || !/^\d+$/.test(form.stockQuantity)
    || !Number.isSafeInteger(Number(form.stockQuantity)) || Number(form.stockQuantity) > 2147483647) errors.stockQuantity = 'invalidMedicineStock'
  else payload.stockQuantity = Number(form.stockQuantity)
  const image = typeof form.imagePath === 'string' ? form.imagePath.trim() : ''
  if (image && (image.length > 255 || !/^\/images\/medicines\/[a-zA-Z0-9_/-]+\.(svg|png|webp|jpe?g)$/.test(image) || image.includes('..'))) errors.imagePath = 'invalidMedicineImage'
  payload.imagePath = image || null
  if (typeof form.isActive !== 'boolean') errors.isActive = 'invalidMedicineChoice'
  payload.isActive = form.isActive
  return { payload, errors }
}

export function medicineChanges(original, payload) {
  return Object.fromEntries(medicineEditableFields.filter(key => payload[key] !== (original[key] ?? null)).map(key => [key, payload[key]]))
}
