import { describe, expect, it } from 'vitest'
import { parseMoneyToPaise } from '../src/lib/marketplace-money.js'
import { medicineFixtures } from '../src/seed/marketplace-data.js'
import { readFileSync } from 'node:fs'
import { createMedicineSchema } from '../src/validation/marketplace.schemas.js'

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
  it('provides twelve active original demo products, nine OTC and three Rx, with real safe bilingual packaging assets',()=>{
    const active=medicineFixtures.filter(product=>product.isActive)
    expect(active).toHaveLength(12)
    expect(active.filter(product=>product.prescriptionClassification==='otc')).toHaveLength(9)
    expect(active.filter(product=>product.prescriptionClassification==='prescription_only')).toHaveLength(3)
    expect(active.filter(product=>product.stockQuantity===0)).toHaveLength(1)
    expect(new Set(medicineFixtures.map(product=>product.imagePath)).size).toBe(medicineFixtures.length)
    for(const product of medicineFixtures){
      expect(()=>createMedicineSchema.parse(product)).not.toThrow()
      expect(product.imagePath).toMatch(/^\/images\/medicines\/demo-\d{2}\.svg$/)
      expect(product.strength).toContain('DEMO')
      const image=readFileSync(new URL('../../client/public'+product.imagePath,import.meta.url),'utf8')
      expect(image).toContain('SIMULATION ONLY')
      expect(image).not.toMatch(/<script|<foreignObject|\bon\w+=|\b(?:href|src)=/i)
      expect(Buffer.byteLength(image)).toBeLessThan(10000)
    }
  })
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
