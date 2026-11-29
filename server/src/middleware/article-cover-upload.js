import multer from 'multer'
import { AppError } from '../errors/app-error.js'
import { MAX_COVER_IMAGE_BYTES } from '../validation/article-cover-image.js'
import { expectedVersionSchema } from '../validation/article.schemas.js'

const ALLOWED_TEXT_FIELDS = new Set(['version', 'coverImageAlt'])
const MAX_ALT_TEXT_LENGTH = 200

function unicodeLength(value) {
  return [...value].length
}

function hasNoControlCharacters(value) {
  return !/\p{Cc}/u.test(value)
}

function mapMulterError(err) {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return new AppError(413, 'COVER_IMAGE_TOO_LARGE', 'Cover image must be 2 MiB or smaller.')
  }
  if (err?.code === 'LIMIT_UNEXPECTED_FILE' || err?.code === 'LIMIT_FILE_COUNT') {
    return new AppError(400, 'VALIDATION_ERROR', 'Exactly one image file in the "cover" field is required.')
  }
  return new AppError(400, 'VALIDATION_ERROR', 'Invalid multipart cover upload request.')
}

function parseCoverUploadBody(body = {}) {
  const keys = Object.keys(body)
  for (const key of keys) {
    if (!ALLOWED_TEXT_FIELDS.has(key)) {
      throw new AppError(400, 'VALIDATION_ERROR', `Unexpected multipart field "${key}".`)
    }
    if (Array.isArray(body[key])) {
      throw new AppError(400, 'VALIDATION_ERROR', `Duplicate multipart field "${key}" is not allowed.`)
    }
  }

  if (typeof body.version !== 'string' || !/^[1-9]\d*$/.test(body.version.trim())) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A valid positive integer "version" field is required.')
  }
  const versionResult = expectedVersionSchema.safeParse(Number(body.version.trim()))
  if (!versionResult.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid article version.')
  }

  let coverImageAlt
  if (Object.hasOwn(body, 'coverImageAlt')) {
    if (typeof body.coverImageAlt !== 'string') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid coverImageAlt field.')
    }
    const trimmedAlt = body.coverImageAlt.trim()
    if (trimmedAlt === '') {
      coverImageAlt = null
    } else {
      if (unicodeLength(trimmedAlt) > MAX_ALT_TEXT_LENGTH || !hasNoControlCharacters(trimmedAlt)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Image alternative text must be 200 characters or fewer without control characters.')
      }
      coverImageAlt = trimmedAlt
    }
  }

  return {
    version: versionResult.data,
    ...(Object.hasOwn(body, 'coverImageAlt') ? { coverImageAlt } : {}),
  }
}

/**
 * Bounded local in-flight concurrency limiter for cover uploads.
 * Prevents unbounded simultaneous multipart buffering and image decoding.
 * Deployment note: pair with reverse-proxy/edge rate limiting before production rollout.
 */
export function createInFlightUploadLimiter({ maxConcurrent = 4 } = {}) {
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new TypeError('maxConcurrent must be a positive safe integer.')
  }

  let activeUploads = 0

  return function inFlightCoverUploadLimiter(request, response, next) {
    if (activeUploads >= maxConcurrent) {
      return next(new AppError(503, 'COVER_UPLOAD_BUSY', 'Too many cover image uploads are in progress. Please try again shortly.'))
    }

    activeUploads += 1
    let released = false
    let processingActive = false
    let disconnected = false
    const release = () => {
      if (released) return
      released = true
      activeUploads = Math.max(0, activeUploads - 1)
    }

    request.coverUploadLimiter = {
      beginProcessing() {
        if (released || disconnected) return false
        processingActive = true
        return true
      },
      isReleased() {
        return released || disconnected
      },
      release,
    }

    const releaseIfPreController = () => {
      if (!processingActive) {
        disconnected = true
        release()
      }
    }

    response.once('finish', releaseIfPreController)
    response.once('close', releaseIfPreController)
    return next()
  }
}

/**
 * Route-specific multipart parser for article cover uploads.
 * Must run AFTER authenticate, authorizeRoles('doctor'), and requireCsrf.
 * Deployment note: pair with bounded upload concurrency and request rate limits before production rollout.
 */
export function createArticleCoverUploadMiddleware() {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_COVER_IMAGE_BYTES,
      files: 1,
      fields: 4,
      fieldSize: 1024,
      parts: 5,
      fieldNameSize: 64,
    },
  }).single('cover')

  return function articleCoverUploadMiddleware(request, response, next) {
    if (!request.is('multipart/form-data')) {
      request.coverUploadLimiter?.release()
      return next(new AppError(400, 'VALIDATION_ERROR', 'Multipart form-data request is required.'))
    }

    upload(request, response, err => {
      if (err) {
        request.coverUploadLimiter?.release()
        return next(mapMulterError(err))
      }
      if (!request.file || !Buffer.isBuffer(request.file.buffer)) {
        request.coverUploadLimiter?.release()
        return next(new AppError(400, 'VALIDATION_ERROR', 'Cover image file is required.'))
      }
      if (request.file.buffer.length > MAX_COVER_IMAGE_BYTES) {
        request.coverUploadLimiter?.release()
        return next(new AppError(413, 'COVER_IMAGE_TOO_LARGE', 'Cover image must be 2 MiB or smaller.'))
      }

      try {
        if (request.coverUploadLimiter?.isReleased?.()) {
          return next(new AppError(400, 'VALIDATION_ERROR', 'Upload request was aborted before processing.'))
        }
        const parsedBody = parseCoverUploadBody(request.body)
        request.coverUpload = {
          file: request.file,
          ...parsedBody,
        }
        return next()
      } catch (validationError) {
        request.coverUploadLimiter?.release()
        return next(validationError)
      }
    })
  }
}
