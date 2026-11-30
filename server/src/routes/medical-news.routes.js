import { Router } from 'express'
import { createMedicalNewsController } from '../controllers/medical-news.controller.js'
import { AppError } from '../errors/app-error.js'

function noStore(_request, response, next) {
  response.set('Cache-Control', 'no-store')
  next()
}

function createPublicRateLimitMiddleware({ maxRequests = 120, windowMs = 60_000 } = {}) {
  const buckets = new Map()

  return (request, _response, next) => {
    const now = Date.now()
    const key = request.ip || 'unknown'
    const current = buckets.get(key)

    if (!current || now >= current.resetAt) {
      if (buckets.size > 10_000) {
        buckets.clear()
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs })
      return next()
    }

    if (current.count >= maxRequests) {
      return next(
        new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests. Please try again shortly.'),
      )
    }

    current.count += 1
    return next()
  }
}

export function createMedicalNewsRouter(service, { rateLimitMax = 120, rateLimitWindowMs = 60_000 } = {}) {
  const router = Router()
  const controller = createMedicalNewsController(service)
  const rateLimit = createPublicRateLimitMiddleware({
    maxRequests: rateLimitMax,
    windowMs: rateLimitWindowMs,
  })

  router.use(noStore, rateLimit)
  router.get('/', controller.listPublic)

  return router
}
