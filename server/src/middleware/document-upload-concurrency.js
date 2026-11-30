import { AppError } from '../errors/app-error.js'

export function createDocumentUploadConcurrencyGuard(maxConcurrentUploads = 4) {
  let activeUploads = 0
  return handler => async (request, response, next) => {
    if (activeUploads >= maxConcurrentUploads) {
      response.set('Retry-After','1')
      return next(new AppError(429,'TOO_MANY_CONCURRENT_UPLOADS','Too many uploads in progress. Please try again shortly.'))
    }
    activeUploads += 1
    let released = false, processing = true, closed = false
    const release = () => { if (!released) { released = true; activeUploads -= 1 } }
    response.once('finish', () => { closed = true; if (!processing) release() })
    response.once('close', () => { closed = true; if (!processing) release() })
    try { await handler(request,response,next) }
    catch (error) { next(error) }
    finally { processing = false; if (closed || response.writableEnded) release() }
  }
}
