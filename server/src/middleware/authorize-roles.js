import { AppError } from '../errors/app-error.js'

export function authorizeRoles(...args) {
  const hasOptions = typeof args[0] === 'object' && args[0] !== null
  const options = hasOptions ? args[0] : {}
  const allowedRoles = hasOptions ? args.slice(1) : args
  const allowIncompleteOnboarding = Boolean(options.allowIncompleteOnboarding)

  return function authorizeRole(request, _response, next) {
    if (!request.authUser || !allowedRoles.includes(request.authUser.role)) {
      next(new AppError(403, 'ROLE_FORBIDDEN', 'This account cannot perform that action'))
      return
    }

    if (!allowIncompleteOnboarding && request.authUser.role === 'patient' && request.authUser.onboardingRequired) {
      next(new AppError(403, 'ONBOARDING_REQUIRED', 'Complete patient onboarding before accessing this feature'))
      return
    }

    next()
  }
}
