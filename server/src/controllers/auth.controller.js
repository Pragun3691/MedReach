import { randomBytes } from 'node:crypto'
import { accountVerificationService } from '../services/account-verification.service.js'
import { googleAuthService } from '../services/google-auth.service.js'
import { destroySession, regenerateSession, saveSession } from '../session/session-lifecycle.js'
import { sessionCookieName, sessionCookieOptions } from '../session/session.js'
import {
  doctorGoogleOnboardingSchema,
  doctorRegistrationSchema,
  forgotPasswordSchema,
  googleLinkSchema,
  googleOnboardingSchema,
  googleSignInSchema,
  loginSchema,
  patientRegistrationSchema,
  resetPasswordSchema,
  updateContactSchema,
  verifyEmailConfirmSchema,
  verifyMobileConfirmSchema,
  verifyMobileRequestSchema,
} from '../validation/auth.schemas.js'

const googleNonceTtlMs = 15 * 60 * 1000
const maxSessionGoogleNonces = 5

function issueSessionGoogleNonce(session) {
  const now = Date.now()
  const existing = Array.isArray(session.googleAuthNonces)
    ? session.googleAuthNonces.filter(item => item && typeof item.nonce === 'string' && item.expiresAt > now)
    : []
  const nonce = randomBytes(16).toString('hex')
  session.googleAuthNonces = [...existing.slice(-(maxSessionGoogleNonces - 1)), { nonce, expiresAt: now + googleNonceTtlMs }]
  return nonce
}

function claimMatchingSessionNonce(session, credential) {
  const now = Date.now()
  const parts = typeof credential === 'string' ? credential.split('.') : []
  if (parts.length !== 3) return null

  let tokenNonce = null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (typeof payload?.nonce === 'string' && payload.nonce) {
      tokenNonce = payload.nonce
    }
  } catch {
    return null
  }

  if (!tokenNonce) return null

  const nonces = Array.isArray(session?.googleAuthNonces) ? session.googleAuthNonces : []
  const matchIndex = nonces.findIndex(item => item?.nonce === tokenNonce && item.expiresAt > now)
  if (matchIndex === -1) {
    return null
  }

  session.googleAuthNonces = nonces.filter((_, index) => index !== matchIndex)
  return tokenNonce
}

export function createAuthController(
  service,
  verification = accountVerificationService,
  googleAuth = googleAuthService,
) {
  return {
    async registerPatient(request, response) {
      const input = patientRegistrationSchema.parse(request.body)
      const user = await service.registerPatient(input)
      const emailVerificationSent = Boolean(
        await verification.sendInitialEmailVerificationIfConfigured?.(user.id),
      )

      response.status(201).json({
        message: 'Patient account created. You can now log in.',
        user,
        emailVerificationSent,
      })
    },

    async registerDoctor(request, response) {
      const input = doctorRegistrationSchema.parse(request.body)
      const user = await service.registerDoctor(input)
      const emailVerificationSent = Boolean(
        await verification.sendInitialEmailVerificationIfConfigured?.(user.id),
      )

      response.status(201).json({
        message: 'Doctor account created. Your profile will remain private until verification is complete.',
        user,
        emailVerificationSent,
      })
    },

    async login(request, response) {
      const { email, password } = loginSchema.parse(request.body)
      const user = await service.authenticate(email, password)

      await regenerateSession(request)
      request.session.userId = user.id
      await saveSession(request)

      response.status(200).json({ user })
    },

    async logout(request, response) {
      await destroySession(request)
      response.clearCookie(sessionCookieName, sessionCookieOptions())
      response.status(200).json({ message: 'You have been logged out.' })
    },

    async me(request, response) {
      response.status(200).json({ user: request.authUser })
    },

    async verificationStatus(request, response) {
      const status = await verification.getStatus(request.authUser.id)
      response.set('Cache-Control', 'no-store').status(200).json(status)
    },

    async updateContact(request, response) {
      const input = updateContactSchema.parse(request.body)
      const status = await verification.updateContact(request.authUser.id, input)
      response.set('Cache-Control', 'no-store').status(200).json(status)
    },

    async requestEmailVerification(request, response) {
      const result = await verification.requestEmailVerification(request.authUser.id)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async confirmEmailVerification(request, response) {
      const { token } = verifyEmailConfirmSchema.parse(request.body)
      const result = await verification.confirmEmailVerification(token)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async requestMobileOtp(request, response) {
      const input = verifyMobileRequestSchema.parse(request.body ?? {})
      const result = await verification.requestMobileOtp(request.authUser.id, input)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async confirmMobileOtp(request, response) {
      const { otp } = verifyMobileConfirmSchema.parse(request.body)
      const result = await verification.confirmMobileOtp(request.authUser.id, otp)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async forgotPassword(request, response) {
      const { email } = forgotPasswordSchema.parse(request.body)
      const result = await verification.requestPasswordReset(email)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async resetPassword(request, response) {
      const input = resetPasswordSchema.parse(request.body)
      const result = await verification.resetPassword(input)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async googleConfig(request, response) {
      const config = googleAuth.getClientConfig()
      if (!config.enabled) {
        response.set('Cache-Control', 'no-store').status(200).json({ enabled: false, clientId: null })
        return
      }
      request.session.googleAuthActive = true
      const nonce = typeof googleAuth.issueNonce === 'function'
        ? await googleAuth.issueNonce({ sessionId: request.sessionID })
        : issueSessionGoogleNonce(request.session)
      await saveSession(request)
      response.set('Cache-Control', 'no-store').status(200).json({ ...config, nonce })
    },

    async googleSignIn(request, response) {
      const { credential, role } = googleSignInSchema.parse(request.body)
      let expectedNonce
      if (typeof googleAuth.consumeNonce === 'function') {
        expectedNonce = await googleAuth.consumeNonce({ sessionId: request.sessionID, credential })
      } else {
        expectedNonce = claimMatchingSessionNonce(request.session, credential)
        if (expectedNonce && request.session) {
          await saveSession(request)
        }
      }

      const result = await googleAuth.signInWithGoogle({ credential, expectedNonce, role })

      await regenerateSession(request)
      request.session.userId = result.user.id
      await saveSession(request)

      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async googleLink(request, response) {
      const { credential, currentPassword } = googleLinkSchema.parse(request.body)
      let expectedNonce
      if (typeof googleAuth.consumeNonce === 'function') {
        expectedNonce = await googleAuth.consumeNonce({ sessionId: request.sessionID, credential })
      } else {
        expectedNonce = claimMatchingSessionNonce(request.session, credential)
        if (expectedNonce && request.session) {
          await saveSession(request)
        }
      }
      const linker = typeof googleAuth.linkExistingAccount === 'function'
        ? googleAuth.linkExistingAccount.bind(googleAuth)
        : googleAuth.linkExistingPatient.bind(googleAuth)
      const result = await linker({
        userId: request.authUser.id,
        credential,
        currentPassword,
        expectedNonce,
      })
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async completeGoogleOnboarding(request, response) {
      const input = googleOnboardingSchema.parse(request.body)
      const result = await googleAuth.completeOnboarding(request.authUser.id, input)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async completeDoctorGoogleOnboarding(request, response) {
      const input = doctorGoogleOnboardingSchema.parse(request.body)
      const result = await googleAuth.completeDoctorOnboarding(request.authUser.id, input)
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },
  }
}
