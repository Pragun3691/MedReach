import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { AppError } from '../errors/app-error.js'

export function normalizeIndianMobileNumber(rawValue) {
  if (typeof rawValue !== 'string') {
    throw new AppError(400, 'INVALID_MOBILE_NUMBER', 'Enter a valid 10-digit Indian mobile number')
  }

  let digits = rawValue.trim().replace(/[\s()-]/g, '')
  if (digits.startsWith('+91')) {
    digits = digits.slice(3)
  } else if (digits.startsWith('91') && digits.length === 12) {
    digits = digits.slice(2)
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1)
  }

  if (!/^[6-9][0-9]{9}$/.test(digits)) {
    throw new AppError(400, 'INVALID_MOBILE_NUMBER', 'Enter a valid 10-digit Indian mobile number')
  }

  return `+91${digits}`
}

export function generateSecureToken() {
  return randomBytes(32).toString('hex')
}

export function generateTokenSalt() {
  return randomBytes(16).toString('hex')
}

export function generateNumericOtp() {
  return randomInt(0, 1_000_000).toString().padStart(6, '0')
}

export function hashChallengeSecret(secret, salt = '') {
  return createHash('sha256').update(`${salt}:${secret}`).digest('hex')
}

export function resolveOtpHmacSecret(explicitSecret = process.env.OTP_HMAC_SECRET) {
  const clean = typeof explicitSecret === 'string' ? explicitSecret.trim() : ''
  if (clean.length >= 32) return clean
  if (process.env.NODE_ENV === 'production') {
    throw new AppError(503, 'DELIVERY_PROVIDER_UNAVAILABLE', 'Mobile OTP verification is not configured on this server')
  }
  return 'medreach-dev-otp-hmac-secret-not-for-production'
}

export function hashOtpSecret(otp, salt, hmacSecret = resolveOtpHmacSecret()) {
  return createHmac('sha256', hmacSecret).update(`${salt}:${otp}`).digest('hex')
}

export function digestsEqual(expectedHex, actualHex) {
  if (typeof expectedHex !== 'string' || typeof actualHex !== 'string') return false
  if (expectedHex.length !== actualHex.length) return false
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(actualHex, 'hex'))
}
