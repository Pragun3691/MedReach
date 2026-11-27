import { AppError } from '../errors/app-error.js'

export function createUnconfiguredEmailProvider() {
  return {
    isConfigured: false,
    async sendVerificationEmail() {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Email verification delivery is not configured on this server',
      )
    },
    async sendPasswordResetEmail() {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Password reset email delivery is not configured on this server',
      )
    },
  }
}

export function createUnconfiguredSmsProvider() {
  return {
    isConfigured: false,
    async sendMobileOtp() {
      throw new AppError(
        503,
        'DELIVERY_PROVIDER_UNAVAILABLE',
        'Mobile OTP delivery is not configured on this server',
      )
    },
  }
}

export const defaultDeliveryProviders = Object.freeze({
  emailProvider: createUnconfiguredEmailProvider(),
  smsProvider: createUnconfiguredSmsProvider(),
})
