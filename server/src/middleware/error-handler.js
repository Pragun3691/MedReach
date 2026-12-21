import { ZodError } from 'zod'
import { AppError } from '../errors/app-error.js'

export function errorHandler(error, _request, response, next) {
  if (response.headersSent) {
    next(error)
    return
  }

  if (error instanceof ZodError) {
    response.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: error.issues.map(issue => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      },
    })
    return
  }

  if (error instanceof AppError) {
    response.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === null ? {} : { details: error.details }),
      },
    })
    return
  }

  // Parser failures are client errors; never log the submitted body or return it.
  const parserErrors = {
    'entity.parse.failed': 400,
    'entity.too.large': 413,
    'encoding.unsupported': 415,
    'charset.unsupported': 415,
    'request.aborted': 400,
    'request.size.invalid': 400,
  }
  if (Object.hasOwn(parserErrors, error?.type)) {
    response.status(parserErrors[error.type]).json({
      error: { code: 'INVALID_REQUEST_BODY', message: 'Request body is invalid or unsupported' },
    })
    return
  }

  console.error('Unhandled API request error')
  response.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Something went wrong',
    },
  })
}
