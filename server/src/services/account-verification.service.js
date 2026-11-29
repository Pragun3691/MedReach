import { accountVerificationRepository } from '../data-access/account-verification.repository.js'
import { AppError } from '../errors/app-error.js'
import {
  generateNumericOtp,
  generateSecureToken,
  generateTokenSalt,
  hashChallengeSecret,
  hashOtpSecret,
} from '../security/contact.js'
import { hashPassword } from '../security/password.js'
import { defaultDeliveryProviders } from './delivery-provider.js'

const emailChallengeTtlMs = 30 * 60 * 1000
const mobileOtpTtlMs = 10 * 60 * 1000
const passwordResetTtlMs = 30 * 60 * 1000

function mapVerificationStatus(row, { emailConfigured, smsConfigured }) {
  return {
    email: row.email,
    emailVerified: Boolean(row.email_verified_at),
    mobileNumber: row.mobile_number ?? null,
    mobileVerified: Boolean(row.mobile_verified_at),
    delivery: {
      emailConfigured,
      smsConfigured,
    },
    enforcement: {
      requireVerifiedEmail: process.env.REQUIRE_VERIFIED_EMAIL === 'true',
      requireVerifiedMobile: process.env.REQUIRE_VERIFIED_MOBILE === 'true',
    },
  }
}

export function createAccountVerificationService({
  repository = accountVerificationRepository,
  emailProvider = defaultDeliveryProviders.emailProvider,
  smsProvider = defaultDeliveryProviders.smsProvider,
  cooldownSeconds = 60,
} = {}) {
  return {
    async getStatus(userId) {
      const row = await repository.getVerificationStatus(userId)
      if (!row) {
        throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required')
      }
      return mapVerificationStatus(row, {
        emailConfigured: Boolean(emailProvider.isConfigured),
        smsConfigured: Boolean(smsProvider.isConfigured),
      })
    },

    async updateContact(userId, input) {
      try {
        const updated = await repository.updateContact({
          userId,
          email: input.email,
          mobileNumber: input.mobileNumber,
        })
        if (!updated) {
          throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required')
        }
        return mapVerificationStatus(updated, {
          emailConfigured: Boolean(emailProvider.isConfigured),
          smsConfigured: Boolean(smsProvider.isConfigured),
        })
      } catch (error) {
        if (error?.code === '23505') {
          if (error.constraint === 'users_mobile_number_unique_idx') {
            throw new AppError(409, 'MOBILE_IN_USE', 'This mobile number is already associated with another account')
          }
          throw new AppError(409, 'EMAIL_IN_USE', 'An account with this email already exists')
        }
        throw error
      }
    },

    async sendInitialEmailVerificationIfConfigured(userId) {
      if (!emailProvider.isConfigured) return false
      try {
        await this.requestEmailVerification(userId)
        return true
      } catch (error) {
        console.warn('Initial verification email delivery failed', {
          code: error?.code ?? 'UNKNOWN_ERROR',
          status: error?.status ?? null,
          ...(error?.providerDiagnostic ? { providerDiagnostic: error.providerDiagnostic } : {}),
        })
        return false
      }
    },

    async requestEmailVerification(userId) {
      if (!emailProvider.isConfigured) {
        throw new AppError(
          503,
          'DELIVERY_PROVIDER_UNAVAILABLE',
          'Email verification delivery is not configured on this server',
        )
      }

      const current = await repository.getVerificationStatus(userId)
      if (!current) {
        throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required')
      }
      if (current.email_verified_at) {
        throw new AppError(409, 'EMAIL_ALREADY_VERIFIED', 'Your email address is already verified')
      }

      const rawToken = generateSecureToken()
      const tokenDigest = hashChallengeSecret(rawToken, 'email-verify')
      const expiresAt = new Date(Date.now() + emailChallengeTtlMs)

      const created = await repository.createChallenge({
        userId,
        channel: 'email',
        targetValue: current.email,
        tokenDigest,
        tokenSalt: 'email-verify',
        expiresAt,
        cooldownSeconds,
        maxAttempts: 1,
      })

      if (created.status === 'COOLDOWN') {
        throw new AppError(429, 'CHALLENGE_COOLDOWN', `Please wait ${created.retryAfterSeconds} seconds before requesting another verification email`)
      }
      if (created.status !== 'CREATED') {
        throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is disabled')
      }

      await emailProvider.sendVerificationEmail({
        to: current.email,
        token: rawToken,
        expiresAt,
      })

      return { sent: true, expiresAt: expiresAt.toISOString() }
    },

    async confirmEmailVerification(token) {
      const tokenDigest = hashChallengeSecret(token, 'email-verify')
      const result = await repository.consumeEmailChallenge({ tokenDigest })

      if (result.status === 'EXPIRED') {
        throw new AppError(400, 'VERIFICATION_TOKEN_EXPIRED', 'This verification link has expired. Request a new one.')
      }
      if (result.status !== 'VERIFIED') {
        throw new AppError(400, 'VERIFICATION_TOKEN_INVALID', 'This verification link is invalid or has already been used.')
      }

      return { verified: true, email: result.email }
    },

    async requestMobileOtp(userId, input = {}) {
      if (!smsProvider.isConfigured) {
        throw new AppError(
          503,
          'DELIVERY_PROVIDER_UNAVAILABLE',
          'Mobile OTP delivery is not configured on this server',
        )
      }

      const current = await repository.getVerificationStatus(userId)
      if (!current) {
        throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required')
      }

      const targetMobile = input.mobileNumber ?? current.mobile_number
      if (!targetMobile) {
        throw new AppError(400, 'MOBILE_NUMBER_REQUIRED', 'Enter an Indian mobile number to verify')
      }

      if (current.mobile_verified_at && targetMobile === current.mobile_number) {
        throw new AppError(409, 'MOBILE_ALREADY_VERIFIED', 'This mobile number is already verified')
      }

      const otp = generateNumericOtp()
      const salt = generateTokenSalt()
      const tokenDigest = hashOtpSecret(otp, salt)
      const expiresAt = new Date(Date.now() + mobileOtpTtlMs)

      const created = await repository.createChallenge({
        userId,
        channel: 'mobile',
        targetValue: targetMobile,
        tokenDigest,
        tokenSalt: salt,
        expiresAt,
        cooldownSeconds,
        maxAttempts: 5,
      })

      if (created.status === 'COOLDOWN') {
        throw new AppError(429, 'CHALLENGE_COOLDOWN', `Please wait ${created.retryAfterSeconds} seconds before requesting another OTP`)
      }
      if (created.status !== 'CREATED') {
        throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is disabled')
      }

      await smsProvider.sendMobileOtp({
        to: targetMobile,
        otp,
        expiresAt,
      })

      return { sent: true, mobileNumber: targetMobile, expiresAt: expiresAt.toISOString() }
    },

    async confirmMobileOtp(userId, otp) {
      const result = await repository.verifyMobileOtp({ userId, otp })

      if (result.status === 'NO_ACTIVE_CHALLENGE') {
        throw new AppError(400, 'OTP_NOT_FOUND', 'No active verification code was found. Request a new OTP.')
      }
      if (result.status === 'EXPIRED') {
        throw new AppError(400, 'OTP_EXPIRED', 'This verification code has expired. Request a new OTP.')
      }
      if (result.status === 'TOO_MANY_ATTEMPTS') {
        throw new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many incorrect attempts. Request a new OTP.')
      }
      if (result.status === 'INVALID_OTP') {
        throw new AppError(400, 'OTP_INVALID', 'The verification code is incorrect.')
      }
      if (result.status !== 'VERIFIED') {
        throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is disabled')
      }

      return { verified: true, mobileNumber: result.mobileNumber }
    },

    async requestPasswordReset(email) {
      if (!emailProvider.isConfigured) {
        throw new AppError(
          503,
          'DELIVERY_PROVIDER_UNAVAILABLE',
          'Password reset email delivery is not configured on this server',
        )
      }

      const rawToken = generateSecureToken()
      const tokenDigest = hashChallengeSecret(rawToken, 'password-reset')
      const expiresAt = new Date(Date.now() + passwordResetTtlMs)

      const created = await repository.createPasswordResetToken({
        email,
        tokenDigest,
        expiresAt,
        cooldownSeconds,
      })

      if (created.status === 'CREATED') {
        await emailProvider.sendPasswordResetEmail({
          to: created.user.email,
          fullName: created.user.fullName,
          token: rawToken,
          expiresAt,
        })
      }

      return {
        message: 'If an account matches that email, a password reset link has been sent.',
      }
    },

    async resetPassword({ token, password }) {
      const tokenDigest = hashChallengeSecret(token, 'password-reset')
      const newPasswordHash = await hashPassword(password)
      const result = await repository.consumePasswordResetToken({
        tokenDigest,
        newPasswordHash,
      })

      if (result.status === 'EXPIRED') {
        throw new AppError(400, 'RESET_TOKEN_EXPIRED', 'This password reset link has expired. Request a new one.')
      }
      if (result.status !== 'RESET_COMPLETE') {
        throw new AppError(400, 'RESET_TOKEN_INVALID', 'This password reset link is invalid or has already been used.')
      }

      return {
        message: 'Your password has been updated. Please sign in with your new password.',
      }
    },
  }
}

export const accountVerificationService = createAccountVerificationService()
