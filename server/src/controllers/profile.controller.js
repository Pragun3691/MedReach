import { updateDoctorProfileSchema, updatePatientProfileSchema } from '../validation/profile.schemas.js'

export function createProfileController(service) {
  return {
    async getPatientProfile(request, response) {
      const profile = await service.getPatientProfile(request.authUser.id)
      response.status(200).json({ profile })
    },

    async updatePatientProfile(request, response) {
      const input = updatePatientProfileSchema.parse(request.body)
      const profile = await service.updatePatientProfile(request.authUser.id, input)
      response.status(200).json({ profile })
    },

    async getDoctorProfile(request, response) {
      const profile = await service.getDoctorProfile(request.authUser.id)
      response.status(200).json({ profile })
    },

    async updateDoctorProfile(request, response) {
      const input = updateDoctorProfileSchema.parse(request.body)
      const profile = await service.updateDoctorProfile(request.authUser.id, input)
      response.status(200).json({ profile })
    },
  }
}
