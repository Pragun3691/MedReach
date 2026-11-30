import { describe,expect,it } from 'vitest'
import { isMedicineImagePath, medicineImageSource } from './medicine-image.js'
import { existsSync } from 'node:fs'
import { validateMedicineForm,medicineForm } from './admin-medicine.js'
// Contract regression only: production client imports no server module.
import { createMedicineSchema } from '../../../server/src/validation/marketplace.schemas.js'
import { medicineFixtures } from '../../../server/src/seed/marketplace-data.js'

const supported=['/images/medicines/demo-01.svg','/images/medicines/demo/sub_product-2.png','/images/medicines/demo.webp','/images/medicines/demo.jpg','/images/medicines/demo.jpeg']
const unsupported=['https://example.test/a.svg','//example.test/a.svg','/unrelated/image.svg','/images/medicines/../private.svg','/images/medicines/%2e%2e/private.svg','/images/medicines/%252e%252e/private.svg','/images/medicines/a%2fb.svg','/images/medicines//a.svg','/images/medicines/./a.svg','/images/medicines/a\\b.svg','/images/medicines/a.svg?x=1','/images/medicines/a.svg#fragment','/images/medicines/a.gif','/images/medicines/.svg','/images/medicines/a b.svg','/images/medicines/a.svg\n']
describe('medicine image contract shared by API, Admin input and renderer',()=>{
  it('resolves all thirteen legacy fixture paths to local photos without changing seed identities',()=>{
    for(const product of medicineFixtures){
      const source=medicineImageSource(product.imagePath)
      expect(source).toMatch(/-photo\.webp$/)
      expect(existsSync(`public${source}`)).toBe(true)
    }
    expect(medicineImageSource('/images/medicines/custom.svg')).toBe('/images/medicines/custom.svg')
  })
  it.each([...supported.map(path=>[path,true]),...unsupported.map(path=>[path,false])])('agrees for %s: %s',(imagePath,expected)=>{
    expect(isMedicineImagePath(imagePath)).toBe(expected)
    expect(createMedicineSchema.safeParse({...medicineFixtures[0],imagePath}).success).toBe(expected)
    // Admin input intentionally trims surrounding whitespace before submission.
    if(imagePath.trim()===imagePath)expect(!validateMedicineForm({...medicineForm(medicineFixtures[0]),imagePath}).errors.imagePath).toBe(expected)
  })
  it('preserves every fictional fixture image and optional absence',()=>{
    for(const fixture of medicineFixtures)expect(isMedicineImagePath(fixture.imagePath)).toBe(true)
    expect(createMedicineSchema.safeParse({...medicineFixtures[0],imagePath:null}).success).toBe(true)
    expect(validateMedicineForm({...medicineForm(medicineFixtures[0]),imagePath:''}).payload.imagePath).toBeNull()
  })
})
