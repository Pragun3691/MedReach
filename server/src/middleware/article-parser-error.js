const articleRoutePrefixes = [
  '/api/articles',
  '/api/doctors/me/articles',
  '/api/admin/articles',
]

function isArticleRoutePath(pathname) {
  if (typeof pathname !== 'string') return false
  const normalized = pathname.toLowerCase()
  return articleRoutePrefixes.some(
    prefix => normalized === prefix || normalized.startsWith(`${prefix}/`),
  )
}

export function articleParserErrorHandler(error, request, response, next) {
  if (response.headersSent || !isArticleRoutePath(request.path)) {
    next(error)
    return
  }

  if (error?.type === 'entity.parse.failed' && error?.status === 400) {
    response.set('Cache-Control', 'no-store').status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Request body contains invalid JSON.',
      },
    })
    return
  }

  if (error?.type === 'entity.too.large' && error?.status === 413) {
    response.set('Cache-Control', 'no-store').status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds the allowed size.',
      },
    })
    return
  }

  next(error)
}
