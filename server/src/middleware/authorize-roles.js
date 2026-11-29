import { AppError } from '../errors/app-error.js'

export function authorizeRoles(...args) {
  const hasOptions = typeof args[0] === 'object' && args[0] !== null
  const options = hasOptions ? args[0] : {}
  const allowedRoles = hasOptions ? args.slice(1) : args
  const allowIncompleteOnboarding = Boolean(options.allowIncompleteOnboarding)
  const allowUnverifiedContact = Boolean(options.allowUnverifiedContact)

  return function authorizeRole(request, _response, next) {
    if (!request.authUser || !allowedRoles.includes(request.authUser.role)) {
      next(new AppError(403, 'ROLE_FORBIDDEN', 'This account cannot perform that action'))
      return
    }

    if (!allowIncompleteOnboarding && ['patient', 'doctor'].includes(request.authUser.role) && request.authUser.onboardingRequired) {
      next(new AppError(403, 'ONBOARDING_REQUIRED', 'Complete onboarding before accessing this feature'))
      return
    }

    if (!allowUnverifiedContact && request.authUser.role !== 'admin') {
      if (process.env.REQUIRE_VERIFIED_EMAIL === 'true' && !request.authUser.emailVerified) {
        next(new AppError(403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email address before accessing this feature'))
        return
      }
      if (process.env.REQUIRE_VERIFIED_MOBILE === 'true' && !request.authUser.mobileVerified) {
        next(new AppError(403, 'MOBILE_VERIFICATION_REQUIRED', 'Verify your mobile number before accessing this feature'))
        return
      }
    }

    next()
  }
}
