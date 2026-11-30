import { createRemoteJWKSet, jwtVerify } from 'jose'
import { AppError } from '../errors/app-error.js'

const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs')
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

export function createGoogleIdTokenVerifier({
  clientId = process.env.GOOGLE_CLIENT_ID || '',
  jwks = createRemoteJWKSet(GOOGLE_JWKS_URL),
} = {}) {
  return {
    isConfigured: Boolean(clientId),
    clientId: clientId || null,

    async verifyIdToken(idToken, { expectedNonce, requireNonce = false } = {}) {
      if (!clientId) {
        throw new AppError(503, 'GOOGLE_AUTH_UNAVAILABLE', 'Google sign-in is not configured on this server')
      }

      if (typeof idToken !== 'string' || !idToken.trim()) {
        throw new AppError(400, 'GOOGLE_TOKEN_INVALID', 'Google credential token is required')
      }

      let payload
      try {
        const verified = await jwtVerify(idToken, jwks, {
          issuer: GOOGLE_ISSUERS,
          audience: clientId,
          algorithms: ['RS256'],
        })
        payload = verified.payload
      } catch {
        throw new AppError(401, 'GOOGLE_TOKEN_INVALID', 'Google sign-in token could not be verified')
      }

      if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
        throw new AppError(401, 'GOOGLE_TOKEN_INVALID', 'Google account subject is missing')
      }

      if (typeof payload.email !== 'string' || !payload.email.trim() || payload.email_verified !== true) {
        throw new AppError(401, 'GOOGLE_EMAIL_UNVERIFIED', 'A verified Google email address is required')
      }

      if ((requireNonce || expectedNonce) && (!expectedNonce || payload.nonce !== expectedNonce)) {
        throw new AppError(401, 'GOOGLE_NONCE_INVALID', 'Google sign-in state could not be verified. Please try again.')
      }

      return {
        subject: payload.sub.trim(),
        email: payload.email.trim().toLowerCase(),
        fullName: typeof payload.name === 'string' && payload.name.trim().length >= 2
          ? payload.name.trim().slice(0, 120)
          : payload.email.trim().split('@')[0].slice(0, 120),
      }
    },
  }
}
