export function createMedicalNewsController(service) {
  return {
    async listPublic(request, response) {
      const result = await service.listPublic(request.query)
      response.status(200).json(result)
    },
  }
}
