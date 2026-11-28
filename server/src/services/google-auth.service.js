import { createHash, randomBytes } from 'node:crypto'
import { createGoogleAuthRepository, googleAuthRepository } from '../data-access/google-auth.repository.js'
import { AppError } from '../errors/app-error.js'
import { createGoogleIdTokenVerifier } from '../security/google-oidc.js'
import { verifyPassword } from '../security/password.js'

function hashNonce(nonce) {
  return createHash('sha256').update(nonce).digest('hex')
}

function extractJwtNonce(credential) {
  const parts = typeof credential === 'string' ? credential.split('.') : []
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return typeof payload?.nonce === 'string' && payload.nonce ? payload.nonce : null
  } catch {
    return null
  }
}

function mapGoogleUser(row) {
  return {
    id: Number(row.id),
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    isEnabled: row.is_enabled,
    onboardingRequired: Boolean(row.onboarding_required),
  }
}

export function createGoogleAuthService({
  repository = googleAuthRepository,
  verifier = createGoogleIdTokenVerifier(),
} = {}) {
  return {
    getClientConfig() {
      return {
        enabled: verifier.isConfigured,
        clientId: verifier.clientId,
      }
    },

    async issueNonce({ sessionId }) {
      if (!sessionId) return null
      const nonce = randomBytes(16).toString('hex')
      await repository.issueGoogleNonce({
        nonceHash: hashNonce(nonce),
        sessionId: String(sessionId),
      })
      return nonce
    },

    async consumeNonce({ sessionId, credential }) {
      if (!sessionId) return null
      const tokenNonce = extractJwtNonce(credential)
      if (!tokenNonce) return null
      const consumed = await repository.consumeGoogleNonce({
        nonceHash: hashNonce(tokenNonce),
        sessionId: String(sessionId),
      })
      return consumed ? tokenNonce : null
    },

    async signInWithGoogle({ credential, expectedNonce }) {
      const identity = await verifier.verifyIdToken(credential, { expectedNonce, requireNonce: true })
      const result = await repository.findOrCreatePatientByGoogleIdentity(identity)

      if (result.outcome === 'EMAIL_EXISTS_UNLINKED') {
        throw new AppError(
          409,
          'ACCOUNT_LINKING_REQUIRED',
          'An account with this email already exists. Sign in with your password to link Google securely.',
        )
      }

      const user = result.user
      if (!user.is_enabled) {
        throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is disabled')
      }
      if (user.role !== 'patient') {
        throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Google sign-in is available for Patient accounts only')
      }

      return {
        status: user.onboarding_required ? 'ONBOARDING_REQUIRED' : 'SIGNED_IN',
        user: mapGoogleUser(user),
      }
    },

    async linkExistingPatient({ userId, credential, currentPassword, expectedNonce }) {
      const user = await repository.getUserForExplicitLinking(userId)
      if (!user || !user.is_enabled) {
        throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required')
      }
      if (user.role !== 'patient') {
        throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Only Patient accounts can link Google sign-in')
      }
      if (!user.password_hash?.startsWith('$argon2id$')) {
        throw new AppError(400, 'PASSWORD_NOT_SET', 'Set a password before linking an external sign-in provider')
      }

      const passwordOk = await verifyPassword(user.password_hash, currentPassword)
      if (!passwordOk) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect')
      }

      const identity = await verifier.verifyIdToken(credential, { expectedNonce, requireNonce: true })
      const linkResult = await repository.linkGoogleIdentity({
        userId: user.id,
        subject: identity.subject,
        email: identity.email,
      })

      if (linkResult.outcome === 'SUBJECT_IN_USE') {
        throw new AppError(409, 'GOOGLE_IDENTITY_IN_USE', 'This Google account is already linked to another user')
      }
      if (linkResult.outcome === 'ALREADY_LINKED') {
        throw new AppError(409, 'GOOGLE_ALREADY_LINKED', 'A Google account is already linked to this profile')
      }
      if (linkResult.outcome !== 'LINKED') {
        throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Google account linking is not permitted for this account')
      }

      return { linked: true }
    },

    async completeOnboarding(userId, input) {
      try {
        const updated = await repository.completePatientOnboarding({
          userId,
          ...input,
        })
        if (!updated) {
          throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Onboarding completion is only available for active Patient accounts')
        }
        return { user: mapGoogleUser(updated) }
      } catch (error) {
        if (error?.code === '23505' && error.constraint === 'users_mobile_number_unique_idx') {
          throw new AppError(409, 'MOBILE_IN_USE', 'This mobile number is already associated with another account')
        }
        throw error
      }
    },
  }
}

export const googleAuthService = createGoogleAuthService({
  repository: createGoogleAuthRepository(),
})
