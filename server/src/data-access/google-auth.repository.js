import { getPool } from '../db/pool.js'

const safeUserColumns = 'u.id, u.full_name, u.email, u.role, u.is_enabled, u.onboarding_required'

async function withTransaction(databaseProvider, work) {
  const client = await databaseProvider().connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export function createGoogleAuthRepository(databaseProvider = getPool) {
  async function findOrCreateUserByGoogleIdentity({ subject, email, fullName, role = 'patient' }) {
    if (!['patient', 'doctor'].includes(role)) {
      return { outcome: 'ROLE_NOT_ALLOWED' }
    }
    return withTransaction(databaseProvider, async client => {
      const linkedResult = await client.query(
        `SELECT ${safeUserColumns}
         FROM user_external_identities i
         JOIN users u ON u.id = i.user_id
         WHERE i.provider = 'google' AND i.provider_subject = $1
         FOR UPDATE OF u`,
        [subject],
      )

      if (linkedResult.rows.length > 0) {
        return { outcome: 'EXISTING_LINKED', user: linkedResult.rows[0] }
      }

      const emailMatchResult = await client.query(
        `SELECT id, role
         FROM users
         WHERE email = $1
         FOR UPDATE`,
        [email],
      )
      if (emailMatchResult.rows.length > 0) {
        return { outcome: 'EMAIL_EXISTS_UNLINKED', existingRole: emailMatchResult.rows[0].role }
      }

      const userResult = await client.query(
        `INSERT INTO users (
           full_name, email, password_hash, role, email_verified_at, onboarding_required
         ) VALUES ($1, $2, '!google-oauth-only', $3, NOW(), TRUE)
         RETURNING id, full_name, email, role, is_enabled, onboarding_required`,
        [fullName, email, role],
      )
      const user = userResult.rows[0]

      if (role === 'patient') {
        await client.query(
          'INSERT INTO patient_profiles (user_id) VALUES ($1)',
          [user.id],
        )
      } else if (role === 'doctor') {
        await client.query(
          `INSERT INTO doctor_profiles (user_id, qualification, experience_years)
           VALUES ($1, '', 0)`,
          [user.id],
        )
      }

      await client.query(
        `INSERT INTO user_external_identities (user_id, provider, provider_subject, provider_email)
         VALUES ($1, 'google', $2, $3)`,
        [user.id, subject, email],
      )

      return { outcome: role === 'doctor' ? 'CREATED_DOCTOR' : 'CREATED_PATIENT', user }
    })
  }

  return {
    findOrCreateUserByGoogleIdentity,

    findOrCreatePatientByGoogleIdentity(identity) {
      return findOrCreateUserByGoogleIdentity({ ...identity, role: 'patient' })
    },

    async getUserForExplicitLinking(userId) {
      const result = await databaseProvider().query(
        `SELECT id, email, role, is_enabled, password_hash
         FROM users
         WHERE id = $1`,
        [userId],
      )
      return result.rows[0] ?? null
    },

    async linkGoogleIdentity({ userId, subject, email }) {
      return withTransaction(databaseProvider, async client => {
        const userResult = await client.query(
          'SELECT id, role, is_enabled FROM users WHERE id = $1 FOR UPDATE',
          [userId],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled) return { outcome: 'USER_UNAVAILABLE' }
        if (!['patient', 'doctor'].includes(user.role)) return { outcome: 'ROLE_NOT_ALLOWED' }

        const subjectOwner = await client.query(
          `SELECT user_id FROM user_external_identities
           WHERE provider = 'google' AND provider_subject = $1`,
          [subject],
        )
        if (subjectOwner.rows.length > 0) {
          return { outcome: 'SUBJECT_IN_USE' }
        }

        const existingLink = await client.query(
          `SELECT id FROM user_external_identities
           WHERE user_id = $1 AND provider = 'google'`,
          [userId],
        )
        if (existingLink.rows.length > 0) {
          return { outcome: 'ALREADY_LINKED' }
        }

        await client.query(
          `INSERT INTO user_external_identities (user_id, provider, provider_subject, provider_email)
           VALUES ($1, 'google', $2, $3)`,
          [userId, subject, email],
        )

        await client.query(
          `UPDATE users
           SET email_verified_at = COALESCE(email_verified_at, NOW())
           WHERE id = $1 AND email = $2`,
          [userId, email],
        )

        return { outcome: 'LINKED' }
      })
    },

    async completePatientOnboarding({ userId, fullName, dateOfBirth, gender, state, city, district, mobileNumber }) {
      return withTransaction(databaseProvider, async client => {
        const userResult = await client.query(
          `SELECT id, role, is_enabled, mobile_number
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [userId],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled || user.role !== 'patient') {
          return null
        }

        const mobileChanged = mobileNumber !== user.mobile_number
        const updatedUser = await client.query(
          `UPDATE users
           SET full_name = $2,
               mobile_number = $3,
               mobile_verified_at = CASE WHEN $4 THEN NULL ELSE mobile_verified_at END,
               onboarding_required = FALSE
           WHERE id = $1
           RETURNING id, full_name, email, role, is_enabled, onboarding_required`,
          [userId, fullName, mobileNumber, mobileChanged],
        )

        await client.query(
          `UPDATE patient_profiles
           SET date_of_birth = $2,
               gender = $3,
               state = $4,
               city = $5,
               district = $6
           WHERE user_id = $1`,
          [userId, dateOfBirth, gender ?? null, state ?? null, city ?? null, district],
        )

        return updatedUser.rows[0]
      })
    },

    async completeDoctorOnboarding({
      userId,
      fullName,
      mobileNumber,
      qualification,
      experienceYears,
      specializationIds,
      bio,
      clinicName,
      clinicState,
      clinicCity,
      clinicDistrict,
      defaultFee,
    }) {
      return withTransaction(databaseProvider, async client => {
        const userResult = await client.query(
          `SELECT id, role, is_enabled, mobile_number
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [userId],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled || user.role !== 'doctor') {
          return { outcome: 'ROLE_NOT_ALLOWED' }
        }

        const specCheck = await client.query(
          'SELECT id FROM specializations WHERE id = ANY($1::bigint[])',
          [specializationIds],
        )
        if (specCheck.rows.length !== specializationIds.length) {
          return { outcome: 'INVALID_SPECIALIZATION' }
        }

        const mobileChanged = mobileNumber !== user.mobile_number
        const updatedUser = await client.query(
          `UPDATE users
           SET full_name = $2,
               mobile_number = $3,
               mobile_verified_at = CASE WHEN $4 THEN NULL ELSE mobile_verified_at END,
               onboarding_required = FALSE
           WHERE id = $1
           RETURNING id, full_name, email, role, is_enabled, onboarding_required`,
          [userId, fullName, mobileNumber, mobileChanged],
        )

        await client.query(
          `UPDATE doctor_profiles
           SET qualification = $2,
               experience_years = $3,
               bio = $4,
               clinic_name = $5,
               clinic_state = $6,
               clinic_city = $7,
               clinic_district = $8,
               default_fee = $9,
               updated_at = current_timestamp
           WHERE user_id = $1`,
          [
            userId,
            qualification,
            experienceYears,
            bio ?? null,
            clinicName ?? null,
            clinicState ?? null,
            clinicCity ?? null,
            clinicDistrict ?? null,
            defaultFee ?? null,
          ],
        )

        await client.query('DELETE FROM doctor_specializations WHERE doctor_id = $1', [userId])
        await client.query(
          `INSERT INTO doctor_specializations (doctor_id, specialization_id)
           SELECT $1, unnest($2::bigint[])`,
          [userId, specializationIds],
        )

        return { outcome: 'COMPLETED', user: updatedUser.rows[0] }
      })
    },

    async issueGoogleNonce({ nonceHash, sessionId, ttlSeconds = 900 }) {
      await databaseProvider().query(
        `DELETE FROM google_auth_nonces
         WHERE expires_at < NOW() - INTERVAL '5 minutes'`,
      )
      await databaseProvider().query(
        `INSERT INTO google_auth_nonces (nonce_hash, session_id, expires_at)
         VALUES ($1, $2, NOW() + make_interval(secs => $3))`,
        [nonceHash, sessionId, ttlSeconds],
      )
    },

    async consumeGoogleNonce({ nonceHash, sessionId }) {
      const result = await databaseProvider().query(
        `UPDATE google_auth_nonces
         SET consumed_at = NOW()
         WHERE nonce_hash = $1
           AND session_id = $2
           AND consumed_at IS NULL
           AND expires_at > NOW()
         RETURNING nonce_hash`,
        [nonceHash, sessionId],
      )
      return result.rows.length > 0
    },
  }
}

export const googleAuthRepository = createGoogleAuthRepository()
