import { AppError } from '../errors/app-error.js'

export function createRateLimiter({
  windowMs = 60_000,
  max = 10,
  keyGenerator = request => request.ip || 'unknown',
  message = 'Too many requests. Please try again later.',
} = {}) {
  const buckets = new Map()

  return function rateLimitMiddleware(request, response, next) {
    const now = Date.now()
    const key = String(keyGenerator(request))
    const cutoff = now - windowMs

    const existing = buckets.get(key) ?? []
    const recent = existing.filter(timestamp => timestamp > cutoff)

    if (recent.length >= max) {
      const oldest = recent[0]
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000))
      response.set('Retry-After', String(retryAfterSeconds))
      next(new AppError(429, 'RATE_LIMIT_EXCEEDED', message))
      return
    }

    recent.push(now)
    buckets.set(key, recent)

    if (buckets.size > 2000) {
      for (const [entryKey, timestamps] of buckets.entries()) {
        if (timestamps.every(ts => ts <= cutoff)) {
          buckets.delete(entryKey)
        }
      }
      while (buckets.size >= 10_000) {
        const oldestKey = buckets.keys().next().value
        if (oldestKey === undefined) break
        buckets.delete(oldestKey)
      }
    }

    next()
  }
}
