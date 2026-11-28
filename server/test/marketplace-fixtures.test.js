import { describe, expect, it } from 'vitest'
import { parseMoneyToPaise } from '../src/lib/marketplace-money.js'
import { medicineFixtures } from '../src/seed/marketplace-data.js'

const allowedSellingUnits = new Set([
  'tablet',
  'capsule',
  'bottle',
  'tube',
  'vial',
  'sachet',
  'inhaler',
  'dropper',
  'ampoule',
  'unit',
])

describe('marketplace synthetic fixtures', () => {
  it('covers OTC, prescription-only, stock states, inactive items, and bilingual fields', () => {
    expect(medicineFixtures.length).toBeGreaterThanOrEqual(8)

    const classifications = new Set(medicineFixtures.map(item => item.prescriptionClassification))
    const categories = new Set(medicineFixtures.map(item => item.category))
    const units = new Set(medicineFixtures.map(item => item.sellingUnit))

    expect(classifications).toEqual(new Set(['otc', 'prescription_only']))
    expect(categories.size).toBeGreaterThanOrEqual(5)
    expect(units.size).toBeGreaterThanOrEqual(4)
    expect(medicineFixtures.some(item => item.isActive && item.stockQuantity > 0)).toBe(true)
    expect(medicineFixtures.some(item => item.isActive && item.stockQuantity === 0)).toBe(true)
    expect(medicineFixtures.some(item => item.isActive === false)).toBe(true)

    for (const item of medicineFixtures) {
      expect(item.name.trim().length).toBeGreaterThan(0)
      expect(item.nameHi.trim().length).toBeGreaterThan(0)
      expect(item.manufacturer.trim().length).toBeGreaterThan(0)
      expect(item.strength.trim().length).toBeGreaterThan(0)
      expect(item.description.trim().length).toBeGreaterThan(0)
      expect(item.descriptionHi.trim().length).toBeGreaterThan(0)
      expect(allowedSellingUnits.has(item.sellingUnit)).toBe(true)
      expect(item.sellingUnit).not.toBe('strip')
      expect(item.sellingUnit).not.toBe('pack')
      expect(() => parseMoneyToPaise(item.price)).not.toThrow()
      expect(Number.isInteger(item.stockQuantity) && item.stockQuantity >= 0).toBe(true)
    }
  })
})
