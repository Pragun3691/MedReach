import { Router } from 'express'
import { createAuthController } from '../controllers/auth.controller.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { issueCsrfToken, requireCsrf } from '../middleware/csrf.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { accountVerificationService } from '../services/account-verification.service.js'
import { googleAuthService } from '../services/google-auth.service.js'

function privateResponses(_request, response, next) {
  response.set('Cache-Control', 'no-store')
  next()
}

export function createAuthRouter(
  service,
  authenticate,
  verification = accountVerificationService,
  { rateLimits = {}, googleAuth = googleAuthService } = {},
) {
  const router = Router()
  const controller = createAuthController(service, verification, googleAuth)

  const loginLimiter = createRateLimiter({
    windowMs: 60_000,
    max: rateLimits.loginMax ?? 20,
    keyGenerator: request => `login:${request.ip}:${String(request.body?.email ?? '').toLowerCase()}`,
    message: 'Too many sign-in attempts. Please wait a minute and try again.',
  })

  const verificationRequestLimiter = createRateLimiter({
    windowMs: 60_000,
    max: rateLimits.verificationRequestMax ?? 10,
    keyGenerator: request => `verify-req:${request.authUser?.id ?? request.ip}`,
    message: 'Too many verification requests. Please wait a minute and try again.',
  })

  const verificationConfirmLimiter = createRateLimiter({
    windowMs: 60_000,
    max: rateLimits.verificationConfirmMax ?? 15,
    keyGenerator: request => `verify-confirm:${request.authUser?.id ?? request.ip}`,
    message: 'Too many verification attempts. Please wait a minute and try again.',
  })

  const recoveryLimiter = createRateLimiter({
    windowMs: 60_000,
    max: rateLimits.recoveryMax ?? 10,
    keyGenerator: request => `recovery:${request.ip}`,
    message: 'Too many password recovery requests. Please wait a minute and try again.',
  })

  const registerLimiter = createRateLimiter({
    windowMs: 60_000,
    max: rateLimits.registerMax ?? 30,
    keyGenerator: request => `register:${request.ip}`,
    message: 'Too many registration attempts. Please wait a minute and try again.',
  })

  router.post('/register/patient', registerLimiter, controller.registerPatient)
  router.post('/register/doctor', registerLimiter, controller.registerDoctor)
  router.post('/login', loginLimiter, controller.login)
  router.post('/logout', authenticate, requireCsrf, controller.logout)
  router.get('/me', authenticate, controller.me)
  router.get('/csrf', authenticate, issueCsrfToken)

  router.get('/verification-status', privateResponses, authenticate, controller.verificationStatus)
  router.patch('/contact', privateResponses, authenticate, requireCsrf, controller.updateContact)
  router.post('/verify-email/request', privateResponses, authenticate, requireCsrf, verificationRequestLimiter, controller.requestEmailVerification)
  router.post('/verify-email/confirm', privateResponses, verificationConfirmLimiter, controller.confirmEmailVerification)
  router.post('/verify-mobile/request', privateResponses, authenticate, requireCsrf, verificationRequestLimiter, controller.requestMobileOtp)
  router.post('/verify-mobile/confirm', privateResponses, authenticate, requireCsrf, verificationConfirmLimiter, controller.confirmMobileOtp)
  router.post('/forgot-password', privateResponses, recoveryLimiter, controller.forgotPassword)
  router.post('/reset-password', privateResponses, recoveryLimiter, controller.resetPassword)

  router.get('/google/config', privateResponses, controller.googleConfig)
  router.post('/google', privateResponses, loginLimiter, controller.googleSignIn)
  router.post('/google/link', privateResponses, authenticate, authorizeRoles('patient', 'doctor'), requireCsrf, controller.googleLink)
  router.post('/google/complete-onboarding', privateResponses, authenticate, authorizeRoles({ allowIncompleteOnboarding: true, allowUnverifiedContact: true }, 'patient'), requireCsrf, controller.completeGoogleOnboarding)
  router.post('/google/complete-doctor-onboarding', privateResponses, authenticate, authorizeRoles({ allowIncompleteOnboarding: true, allowUnverifiedContact: true }, 'doctor'), requireCsrf, controller.completeDoctorGoogleOnboarding)

  return router
}
