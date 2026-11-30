import { isNonLoginDemoAccount } from '../security/demo-accounts.js'
import { createHash, randomBytes } from 'node:crypto'
import { createGoogleAuthRepository, googleAuthRepository } from '../data-access/google-auth.repository.js'
import { AppError } from '../errors/app-error.js'
import { parseBigintId } from '../lib/marketplace-ids.js'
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
    id: parseBigintId(row.id),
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

    async signInWithGoogle({ credential, expectedNonce, role = 'patient' }) {
      if (!['patient', 'doctor'].includes(role)) {
        throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Google sign-in is only available for Patient and Doctor accounts')
      }
      const identity = await verifier.verifyIdToken(credential, { expectedNonce, requireNonce: true })
      if (isNonLoginDemoAccount(identity.email)) throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is not available for sign-in')
      const finder = typeof repository.findOrCreateUserByGoogleIdentity === 'function'
        ? repository.findOrCreateUserByGoogleIdentity({ ...identity, role })
        : repository.findOrCreatePatientByGoogleIdentity(identity)
      const result = await finder

      if (result.outcome === 'ROLE_NOT_ALLOWED') {
        throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Google sign-in is not permitted for this role')
      }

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
      if (user.role !== role) {
        throw new AppError(
          403,
          'GOOGLE_ROLE_NOT_ALLOWED',
          user.role === 'doctor'
            ? 'This Google account is registered as a Doctor. Use the Doctor portal to sign in.'
            : user.role === 'patient'
              ? 'This Google account is registered as a Patient. Use the Patient portal to sign in.'
              : 'Google sign-in is not permitted for Admin accounts',
        )
      }

      return {
        status: user.onboarding_required ? 'ONBOARDING_REQUIRED' : 'SIGNED_IN',
        user: mapGoogleUser(user),
      }
    },

    async linkExistingAccount({ userId, credential, currentPassword, expectedNonce }) {
      const user = await repository.getUserForExplicitLinking(userId)
      if (!user || !user.is_enabled) {
        throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required')
      }
      if (!['patient', 'doctor'].includes(user.role)) {
        throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Only Patient and Doctor accounts can link Google sign-in')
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

    linkExistingPatient(args) {
      return this.linkExistingAccount(args)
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

    async completeDoctorOnboarding(userId, input) {
      try {
        const result = await repository.completeDoctorOnboarding({
          userId,
          ...input,
        })
        if (!result || result.outcome === 'ROLE_NOT_ALLOWED') {
          throw new AppError(403, 'GOOGLE_ROLE_NOT_ALLOWED', 'Doctor onboarding completion is only available for active Doctor accounts')
        }
        if (result.outcome === 'INVALID_SPECIALIZATION') {
          throw new AppError(400, 'INVALID_SPECIALIZATION', 'Select valid medical specializations')
        }
        return { user: mapGoogleUser(result.user) }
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
