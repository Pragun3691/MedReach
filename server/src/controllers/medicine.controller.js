import { adminMedicineCatalogQuerySchema, createMedicineSchema, medicineCatalogQuerySchema, medicineIdSchema, updateMedicineSchema } from '../validation/marketplace.schemas.js'

export function createMedicineController(service) {
  return {
    async listCatalog(request, response) {
      response.set('Cache-Control', 'no-store').json(await service.listCatalog(medicineCatalogQuerySchema.parse(request.query)))
    },
    async getCatalogItem(request, response) {
      response.set('Cache-Control', 'no-store').json({ medicine: await service.getCatalogItem(medicineIdSchema.parse(request.params.medicineId)) })
    },
    async listAdmin(request, response) {
      response.set('Cache-Control', 'no-store').json(await service.listAdmin(adminMedicineCatalogQuerySchema.parse(request.query)))
    },
    async create(request, response) {
      response.set('Cache-Control', 'no-store').status(201).json({ medicine: await service.create(createMedicineSchema.parse(request.body)) })
    },
    async update(request, response) {
      response.set('Cache-Control', 'no-store').json({ medicine: await service.update(medicineIdSchema.parse(request.params.medicineId), updateMedicineSchema.parse(request.body)) })
    },
  }
}
