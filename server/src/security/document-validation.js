import { AppError } from '../errors/app-error.js'

const maxFilenameLength = 120
export const maxBinaryDocumentBytes = 2 * 1024 * 1024

const extensionMimeMap = new Map([
  ['.pdf', 'application/pdf'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
])

function stripControlCharacters(value) {
  return Array.from(value)
    .filter(character => {
      const code = character.charCodeAt(0)
      return code >= 0x20 && code !== 0x7F
    })
    .join('')
}

export function sanitizeDocumentFilename(rawFilename) {
  if (typeof rawFilename !== 'string') {
    throw new AppError(400, 'DOCUMENT_FILENAME_REQUIRED', 'A document filename is required')
  }

  let decodedFilename
  try {
    decodedFilename = decodeURIComponent(rawFilename)
  } catch {
    throw new AppError(400, 'DOCUMENT_FILENAME_INVALID', 'Document filename encoding is invalid')
  }

  let cleaned = stripControlCharacters(decodedFilename)
    .replaceAll(/[/\\<>:"|?*;]/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()

  if (cleaned.length > maxFilenameLength) {
    const dotIndex = cleaned.lastIndexOf('.')
    const extension = dotIndex > 0 ? cleaned.slice(dotIndex) : ''
    if (extension && extension.length <= 16 && maxFilenameLength > extension.length) {
      const stem = cleaned.slice(0, maxFilenameLength - extension.length).trim()
      cleaned = stem ? `${stem}${extension}` : cleaned.slice(0, maxFilenameLength).trim()
    } else {
      cleaned = cleaned.slice(0, maxFilenameLength).trim()
    }
  }

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new AppError(400, 'DOCUMENT_FILENAME_INVALID', 'Document filename is invalid')
  }

  return cleaned
}

export function detectDocumentMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null
  if (buffer.length >= 5 && buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46 && buffer[4] === 0x2D) {
    return 'application/pdf'
  }
  if (buffer.length >= 3 && buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return 'image/jpeg'
  }
  if (
    buffer.length >= 8
    && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47
    && buffer[4] === 0x0D && buffer[5] === 0x0A && buffer[6] === 0x1A && buffer[7] === 0x0A
  ) {
    return 'image/png'
  }
  return null
}

function normalizeDeclaredContentType(contentType) {
  if (typeof contentType !== 'string') return null
  const mediaType = contentType.split(';', 1)[0].trim().toLowerCase()
  if (!mediaType || mediaType === 'application/octet-stream') return null
  return mediaType
}

function filenameExtensionMime(filename) {
  const dotIndex = filename.lastIndexOf('.')
  if (dotIndex <= 0) return null
  return extensionMimeMap.get(filename.slice(dotIndex).toLowerCase()) ?? null
}

export function validateBinaryDocumentUpload({ rawFilename, contentType, payload }) {
  const filename = sanitizeDocumentFilename(rawFilename)
  if (!Buffer.isBuffer(payload) || payload.length === 0) {
    throw new AppError(400, 'DOCUMENT_EMPTY', 'Document content is required')
  }
  if (payload.length > maxBinaryDocumentBytes) {
    throw new AppError(413, 'DOCUMENT_TOO_LARGE', 'Document must not exceed 2 MiB')
  }

  const detectedMime = detectDocumentMimeType(payload)
  if (!detectedMime) {
    throw new AppError(415, 'UNSUPPORTED_DOCUMENT_TYPE', 'Only valid PDF, JPEG, and PNG documents are supported')
  }

  const declaredMime = normalizeDeclaredContentType(contentType)
  if (declaredMime && declaredMime !== detectedMime) {
    throw new AppError(415, 'DOCUMENT_TYPE_MISMATCH', 'Uploaded file content does not match Content-Type')
  }

  const extMime = filenameExtensionMime(filename)
  if (extMime && extMime !== detectedMime) {
    throw new AppError(415, 'DOCUMENT_EXTENSION_MISMATCH', 'Uploaded file extension does not match file content')
  }

  return { filename, mimeType: detectedMime, byteSize: payload.length, content: payload }
}

export function formatAttachmentDisposition(filename) {
  const asciiFallback = filename.replaceAll(/[^\x20-\x7E]/g, '_').replaceAll(/["\\]/g, '_') || 'document'
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}
