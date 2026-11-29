import { serializeLegacyBigintId } from '../lib/marketplace-ids.js'
import { profileRepository } from '../data-access/profile.repository.js'
import { AppError } from '../errors/app-error.js'

function mapPatientProfile(row) {
  return {
    id: serializeLegacyBigintId(row.id),
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    createdAt: row.created_at,
    dateOfBirth: row.date_of_birth ?? null,
    gender: row.gender ?? null,
    state: row.state ?? null,
    city: row.city ?? null,
    district: row.district ?? null,
    bloodGroup: row.blood_group ?? null,
    allergies: row.allergies ?? null,
    googleLinked: Boolean(row.google_linked),
    googleEmail: row.google_email ?? null,
    updatedAt: row.updated_at,
  }
}

function mapDoctorProfile(row) {
  return {
    id: serializeLegacyBigintId(row.id),
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    createdAt: row.created_at,
    qualification: row.qualification,
    experienceYears: Number(row.experience_years),
    specializations: (row.specializations ?? []).map(item => ({
      id: Number(item.id),
      name: item.name,
    })),
    bio: row.bio ?? null,
    clinicName: row.clinic_name ?? null,
    clinicState: row.clinic_state ?? null,
    clinicCity: row.clinic_city ?? null,
    clinicDistrict: row.clinic_district ?? null,
    defaultFee: row.default_fee === null || row.default_fee === undefined ? null : Number(row.default_fee),
    verification: {
      status: row.verification_status ?? 'missing_credentials',
      registrationNumber: row.registration_number ?? null,
      issuingAuthority: row.issuing_authority ?? null,
      submittedAt: row.submitted_at ?? null,
      reviewedAt: row.reviewed_at ?? null,
      rejectionReason: row.rejection_reason ?? null,
    },
    googleLinked: Boolean(row.google_linked),
    googleEmail: row.google_email ?? null,
    updatedAt: row.updated_at,
  }
}

export function createProfileService(repository = profileRepository) {
  return {
    async getPatientProfile(userId) {
      const row = await repository.findPatientProfile(userId)
      if (!row) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found')
      return mapPatientProfile(row)
    },

    async updatePatientProfile(userId, input) {
      const row = await repository.updatePatientProfile(userId, input)
      if (!row) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found')
      return mapPatientProfile(row)
    },

    async getDoctorProfile(userId) {
      const row = await repository.findDoctorProfile(userId)
      if (!row) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found')
      return mapDoctorProfile(row)
    },

    async updateDoctorProfile(userId, input) {
      const row = await repository.updateDoctorProfile(userId, input)
      if (!row) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found')
      return mapDoctorProfile(row)
    },
  }
}

export const profileService = createProfileService()
