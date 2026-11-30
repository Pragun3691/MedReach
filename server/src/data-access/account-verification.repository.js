import { parseBigintId } from '../lib/marketplace-ids.js'
import { getPool } from '../db/pool.js'
import { digestsEqual, hashOtpSecret } from '../security/contact.js'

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

export function createAccountVerificationRepository(databaseProvider = getPool) {
  return {
    async getVerificationStatus(userId) {
      const result = await databaseProvider().query(
        `SELECT email, email_verified_at, mobile_number, mobile_verified_at
         FROM users
         WHERE id = $1`,
        [userId],
      )
      return result.rows[0] ?? null
    },

    async updateContact({ userId, email, mobileNumber }) {
      return withTransaction(databaseProvider, async client => {
        const currentResult = await client.query(
          `SELECT id, email, mobile_number, email_verified_at, mobile_verified_at
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [userId],
        )
        const current = currentResult.rows[0]
        if (!current) return null

        const nextEmail = email ?? current.email
        const nextMobile = mobileNumber ?? current.mobile_number
        const emailChanged = email !== undefined && email !== current.email
        const mobileChanged = mobileNumber !== undefined && mobileNumber !== current.mobile_number

        const updatedResult = await client.query(
          `UPDATE users
           SET email = $2,
               mobile_number = $3,
               email_verified_at = CASE WHEN $4 THEN NULL ELSE email_verified_at END,
               mobile_verified_at = CASE WHEN $5 THEN NULL ELSE mobile_verified_at END
           WHERE id = $1
           RETURNING email, email_verified_at, mobile_number, mobile_verified_at`,
          [userId, nextEmail, nextMobile, emailChanged, mobileChanged],
        )

        if (emailChanged) {
          await client.query(
            `UPDATE account_verification_challenges
             SET consumed_at = NOW()
             WHERE user_id = $1 AND channel = 'email' AND consumed_at IS NULL`,
            [userId],
          )
        }

        if (mobileChanged) {
          await client.query(
            `UPDATE account_verification_challenges
             SET consumed_at = NOW()
             WHERE user_id = $1 AND channel = 'mobile' AND consumed_at IS NULL`,
            [userId],
          )
        }

        return updatedResult.rows[0]
      })
    },

    async createChallenge({
      userId,
      channel,
      targetValue,
      tokenDigest,
      tokenSalt,
      expiresAt,
      cooldownSeconds = 60,
      maxAttempts = 5,
    }) {
      return withTransaction(databaseProvider, async client => {
        const userResult = await client.query(
          'SELECT id, is_enabled FROM users WHERE id = $1 FOR UPDATE',
          [userId],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled) return { status: 'USER_UNAVAILABLE' }

        const recentResult = await client.query(
          `SELECT created_at
           FROM account_verification_challenges
           WHERE user_id = $1 AND channel = $2
           ORDER BY created_at DESC
           LIMIT 1`,
          [userId, channel],
        )
        const latest = recentResult.rows[0]
        if (latest) {
          const elapsedMs = Date.now() - new Date(latest.created_at).getTime()
          if (elapsedMs < cooldownSeconds * 1000) {
            return {
              status: 'COOLDOWN',
              retryAfterSeconds: Math.max(1, Math.ceil((cooldownSeconds * 1000 - elapsedMs) / 1000)),
            }
          }
        }

        await client.query(
          `UPDATE account_verification_challenges
           SET consumed_at = NOW()
           WHERE user_id = $1 AND channel = $2 AND consumed_at IS NULL`,
          [userId, channel],
        )

        const insertResult = await client.query(
          `INSERT INTO account_verification_challenges (
             user_id, channel, target_value, token_digest, token_salt, max_attempts, expires_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, expires_at`,
          [userId, channel, targetValue, tokenDigest, tokenSalt, maxAttempts, expiresAt],
        )

        return { status: 'CREATED', challenge: insertResult.rows[0] }
      })
    },

    async consumeEmailChallenge({ tokenDigest }) {
      return withTransaction(databaseProvider, async client => {
        const challengeResult = await client.query(
          `SELECT id, user_id, target_value, expires_at, consumed_at
           FROM account_verification_challenges
           WHERE channel = 'email' AND token_digest = $1
           FOR UPDATE`,
          [tokenDigest],
        )
        const challenge = challengeResult.rows[0]
        if (!challenge || challenge.consumed_at) return { status: 'INVALID_OR_USED' }
        if (new Date(challenge.expires_at).getTime() <= Date.now()) {
          return { status: 'EXPIRED' }
        }

        const userResult = await client.query(
          `SELECT id, email, is_enabled
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [challenge.user_id],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled || user.email !== challenge.target_value) {
          return { status: 'TARGET_MISMATCH' }
        }

        await client.query(
          'UPDATE account_verification_challenges SET consumed_at = NOW() WHERE id = $1',
          [challenge.id],
        )
        await client.query(
          'UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $1',
          [user.id],
        )

        return { status: 'VERIFIED', email: user.email }
      })
    },

    async verifyMobileOtp({ userId, otp }) {
      return withTransaction(databaseProvider, async client => {
        const userResult = await client.query(
          `SELECT id, mobile_number, is_enabled
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [userId],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled) return { status: 'USER_UNAVAILABLE' }

        const challengeResult = await client.query(
          `SELECT id, target_value, token_digest, token_salt, attempts, max_attempts, expires_at
           FROM account_verification_challenges
           WHERE user_id = $1 AND channel = 'mobile' AND consumed_at IS NULL
           ORDER BY created_at DESC
           LIMIT 1
           FOR UPDATE`,
          [userId],
        )
        const challenge = challengeResult.rows[0]
        if (!challenge) return { status: 'NO_ACTIVE_CHALLENGE' }

        if (new Date(challenge.expires_at).getTime() <= Date.now()) {
          await client.query(
            'UPDATE account_verification_challenges SET consumed_at = NOW() WHERE id = $1',
            [challenge.id],
          )
          return { status: 'EXPIRED' }
        }

        if (challenge.attempts >= challenge.max_attempts) {
          await client.query(
            'UPDATE account_verification_challenges SET consumed_at = NOW() WHERE id = $1',
            [challenge.id],
          )
          return { status: 'TOO_MANY_ATTEMPTS' }
        }

        const candidateDigest = hashOtpSecret(otp, challenge.token_salt)
        if (!digestsEqual(challenge.token_digest, candidateDigest)) {
          const nextAttempts = challenge.attempts + 1
          const exhausted = nextAttempts >= challenge.max_attempts
          await client.query(
            `UPDATE account_verification_challenges
             SET attempts = $2,
                 consumed_at = CASE WHEN $3 THEN NOW() ELSE consumed_at END
             WHERE id = $1`,
            [challenge.id, nextAttempts, exhausted],
          )
          return {
            status: exhausted ? 'TOO_MANY_ATTEMPTS' : 'INVALID_OTP',
            remainingAttempts: Math.max(0, challenge.max_attempts - nextAttempts),
          }
        }

        await client.query(
          'UPDATE account_verification_challenges SET consumed_at = NOW() WHERE id = $1',
          [challenge.id],
        )
        await client.query(
          `UPDATE users
           SET mobile_number = $2,
               mobile_verified_at = NOW()
           WHERE id = $1`,
          [user.id, challenge.target_value],
        )

        return { status: 'VERIFIED', mobileNumber: challenge.target_value }
      })
    },

    async createPasswordResetToken({ email, tokenDigest, expiresAt, cooldownSeconds = 60 }) {
      return withTransaction(databaseProvider, async client => {
        const userResult = await client.query(
          `SELECT id, email, full_name, is_enabled
           FROM users
           WHERE email = $1
           FOR UPDATE`,
          [email],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled) {
          return { status: 'USER_NOT_ELIGIBLE' }
        }

        const recentResult = await client.query(
          `SELECT created_at
           FROM password_reset_tokens
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 1`,
          [user.id],
        )
        const latest = recentResult.rows[0]
        if (latest) {
          const elapsedMs = Date.now() - new Date(latest.created_at).getTime()
          if (elapsedMs < cooldownSeconds * 1000) {
            return { status: 'COOLDOWN' }
          }
        }

        await client.query(
          `UPDATE password_reset_tokens
           SET consumed_at = NOW()
           WHERE user_id = $1 AND consumed_at IS NULL`,
          [user.id],
        )

        await client.query(
          `INSERT INTO password_reset_tokens (user_id, token_digest, expires_at)
           VALUES ($1, $2, $3)`,
          [user.id, tokenDigest, expiresAt],
        )

        return {
          status: 'CREATED',
          user: { id: parseBigintId(user.id), email: user.email, fullName: user.full_name },
        }
      })
    },

    async consumePasswordResetToken({ tokenDigest, newPasswordHash }) {
      return withTransaction(databaseProvider, async client => {
        const tokenResult = await client.query(
          `SELECT id, user_id, expires_at, consumed_at
           FROM password_reset_tokens
           WHERE token_digest = $1
           FOR UPDATE`,
          [tokenDigest],
        )
        const resetRow = tokenResult.rows[0]
        if (!resetRow || resetRow.consumed_at) {
          return { status: 'INVALID_OR_USED' }
        }
        if (new Date(resetRow.expires_at).getTime() <= Date.now()) {
          return { status: 'EXPIRED' }
        }

        const userResult = await client.query(
          'SELECT id, is_enabled FROM users WHERE id = $1 FOR UPDATE',
          [resetRow.user_id],
        )
        const user = userResult.rows[0]
        if (!user || !user.is_enabled) {
          return { status: 'USER_UNAVAILABLE' }
        }

        await client.query(
          'UPDATE password_reset_tokens SET consumed_at = NOW() WHERE user_id = $1 AND consumed_at IS NULL',
          [user.id],
        )
        await client.query(
          'UPDATE users SET password_hash = $2 WHERE id = $1',
          [user.id, newPasswordHash],
        )
        await client.query(
          "DELETE FROM user_sessions WHERE (sess->>'userId')::bigint = $1",
          [user.id],
        )

        return { status: 'RESET_COMPLETE', userId: parseBigintId(user.id) }
      })
    },
  }
}

export const accountVerificationRepository = createAccountVerificationRepository()
