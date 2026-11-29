import { getPool } from '../db/pool.js'
import { AppError } from '../errors/app-error.js'
import { isDistrictInIndianState } from '../validation/location.schemas.js'

async function withTransaction(databaseProvider, callback) {
  const client = await databaseProvider().connect()
  try {
    await client.query('BEGIN')
    const result = await callback(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

async function queryPatientProfile(queryable, userId) {
  const result = await queryable.query(
    `SELECT
       u.id,
       u.full_name,
       u.email,
       u.role,
       u.created_at,
       to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
       p.gender,
       p.state,
       p.city,
       p.district,
       p.blood_group,
       p.allergies,
       p.updated_at,
       (gi.id IS NOT NULL) AS google_linked,
       gi.provider_email AS google_email
     FROM users u
     JOIN patient_profiles p ON p.user_id = u.id
     LEFT JOIN user_external_identities gi ON gi.user_id = u.id AND gi.provider = 'google'
     WHERE u.id = $1 AND u.role = 'patient'`,
    [userId],
  )
  return result.rows[0] ?? null
}

async function queryDoctorProfile(queryable, userId) {
  const result = await queryable.query(
    `SELECT
       u.id,
       u.full_name,
       u.email,
       u.role,
       u.created_at,
       d.qualification,
       d.experience_years,
       d.bio,
       d.clinic_name,
       d.clinic_state,
       d.clinic_city,
       d.clinic_district,
       d.default_fee,
       d.updated_at,
       v.status AS verification_status,
       v.registration_number,
       v.issuing_authority,
       v.submitted_at,
       v.reviewed_at,
       v.rejection_reason,
       (gi.id IS NOT NULL) AS google_linked,
       gi.provider_email AS google_email,
       COALESCE((
         SELECT jsonb_agg(
           jsonb_build_object('id', s.id, 'name', s.name)
           ORDER BY s.name
         )
         FROM doctor_specializations ds
         JOIN specializations s ON s.id = ds.specialization_id
         WHERE ds.doctor_id = d.user_id
       ), '[]'::jsonb) AS specializations
     FROM users u
     JOIN doctor_profiles d ON d.user_id = u.id
     LEFT JOIN doctor_verifications v ON v.doctor_id = d.user_id
     LEFT JOIN user_external_identities gi ON gi.user_id = u.id AND gi.provider = 'google'
     WHERE u.id = $1 AND u.role = 'doctor'`,
    [userId],
  )
  return result.rows[0] ?? null
}

export function createProfileRepository(databaseProvider = getPool) {
  return {
    async findPatientProfile(userId) {
      return queryPatientProfile(databaseProvider(), userId)
    },

    async updatePatientProfile(userId, input) {
      return withTransaction(databaseProvider, async client => {
        const current = await client.query(
          `SELECT
             u.full_name,
             to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
             p.gender,
             p.state,
             p.city,
             p.district,
             p.blood_group,
             p.allergies
           FROM users u
           JOIN patient_profiles p ON p.user_id = u.id
           WHERE u.id = $1 AND u.role = 'patient'
           FOR UPDATE OF u, p`,
          [userId],
        )
        const existing = current.rows[0]
        if (!existing) return null

        if (input.fullName !== undefined) {
          await client.query(
            `UPDATE users
             SET full_name = $2, updated_at = current_timestamp
             WHERE id = $1`,
            [userId, input.fullName],
          )
        }

        const nextState = input.state !== undefined ? input.state : existing.state
        const nextDistrict = input.district !== undefined ? input.district : existing.district
        if (nextState && nextDistrict && !isDistrictInIndianState(nextState, nextDistrict)) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', [
            { field: 'district', message: `Select a valid district in ${nextState}` },
          ])
        }

        await client.query(
          `UPDATE patient_profiles
           SET
             date_of_birth = $2,
             gender = $3,
             state = $4,
             city = $5,
             district = $6,
             blood_group = $7,
             allergies = $8,
             updated_at = current_timestamp
           WHERE user_id = $1`,
          [
            userId,
            input.dateOfBirth !== undefined ? input.dateOfBirth : existing.date_of_birth,
            input.gender !== undefined ? input.gender : existing.gender,
            nextState,
            input.city !== undefined ? input.city : existing.city,
            nextDistrict,
            input.bloodGroup !== undefined ? input.bloodGroup : existing.blood_group,
            input.allergies !== undefined ? input.allergies : existing.allergies,
          ],
        )

        return queryPatientProfile(client, userId)
      })
    },

    async findDoctorProfile(userId) {
      return queryDoctorProfile(databaseProvider(), userId)
    },

    async updateDoctorProfile(userId, input) {
      return withTransaction(databaseProvider, async client => {
        const current = await client.query(
          `SELECT bio, clinic_name, clinic_state, clinic_city, clinic_district, default_fee
           FROM doctor_profiles
           WHERE user_id = $1
           FOR UPDATE`,
          [userId],
        )
        const existing = current.rows[0]
        if (!existing) return null

        const nextClinicState = input.clinicState !== undefined ? input.clinicState : existing.clinic_state
        const nextClinicDistrict = input.clinicDistrict !== undefined ? input.clinicDistrict : existing.clinic_district
        if (nextClinicState && nextClinicDistrict && !isDistrictInIndianState(nextClinicState, nextClinicDistrict)) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', [
            { field: 'clinicDistrict', message: `Select a valid district in ${nextClinicState}` },
          ])
        }

        await client.query(
          `UPDATE doctor_profiles
           SET
             bio = $2,
             clinic_name = $3,
             clinic_state = $4,
             clinic_city = $5,
             clinic_district = $6,
             default_fee = $7,
             updated_at = current_timestamp
           WHERE user_id = $1`,
          [
            userId,
            input.bio !== undefined ? input.bio : existing.bio,
            input.clinicName !== undefined ? input.clinicName : existing.clinic_name,
            nextClinicState,
            input.clinicCity !== undefined ? input.clinicCity : existing.clinic_city,
            nextClinicDistrict,
            input.defaultFee !== undefined ? input.defaultFee : existing.default_fee,
          ],
        )

        return queryDoctorProfile(client, userId)
      })
    },
  }
}

export const profileRepository = createProfileRepository()
