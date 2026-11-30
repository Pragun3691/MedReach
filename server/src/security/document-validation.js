/* eslint-disable no-control-regex -- PDF whitespace and name delimiters include NUL by specification. */
import { AppError } from '../errors/app-error.js'
import { validateAndNormalizeCoverImage } from '../validation/article-cover-image.js'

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

// A bounded envelope/keyword inspection, not a PDF parser or antivirus engine.
// Compressed object streams are NOT inflated; hidden content can evade these checks.
function plausibleClassicXref(section, text) {
  const trailer = section.indexOf('trailer')
  if (trailer < 0 || !/trailer\s*<<[\s\S]*\/(?:Root\s+\d+\s+\d+\s+R\b|Prev\s+\d+\b)/.test(section.slice(trailer))) return false
  const tokens = section.slice(4,trailer).trim().split(/[\x00\t\n\f\r ]+/)
  let cursor = 0, entries = 0
  while (cursor < tokens.length) {
    const first = tokens[cursor++], count = tokens[cursor++]
    if (!/^\d+$/.test(first ?? '') || !/^\d+$/.test(count ?? '') || !Number.isSafeInteger(Number(first))) return false
    const length = Number(count)
    if (!Number.isSafeInteger(length) || length < 1 || length > Math.floor(text.length/18) || entries+length > 100000) return false
    for (let index = 0; index < length; index += 1) {
      const position=tokens[cursor++],generation=tokens[cursor++],kind=tokens[cursor++]
      if (!/^\d{10}$/.test(position ?? '') || !/^\d{5}$/.test(generation ?? '') || !['n','f'].includes(kind)) return false
      if (kind==='n' && (Number(position)>=text.length || !/^\d+\s+\d+\s+obj\b/.test(text.slice(Number(position),Number(position)+64)))) return false
    }
    entries += length
  }
  return entries > 0
}

export function inspectDocumentPdf(payload) {
  const text = payload.toString('latin1')
  const ending = /startxref[\x00\t\n\f\r ]+(\d+)[\x00\t\n\f\r ]+%%EOF[\x00\t\n\f\r ]*$/.exec(text)
  if (!/^%PDF-(?:1\.[0-7]|2\.0)(?:\r\n|\r|\n)/.test(text) || !ending) {
    throw new AppError(400, 'DOCUMENT_PDF_INVALID', 'PDF header or final cross-reference marker is malformed.')
  }
  const offset = Number(ending[1])
  const xref = text.slice(offset, Math.min(offset + 4096, text.length))
  const classic = /^xref[\x00\t\n\f\r ]/.test(xref) && plausibleClassicXref(text.slice(offset, ending.index),text)
  const stream = /^\d+\s+\d+\s+obj\b/.test(xref) && /\/Type\s*\/XRef\b/.test(xref.split(/\bstream\b/,1)[0])
  if (!Number.isSafeInteger(offset) || offset < 9 || offset >= ending.index || (!classic && !stream)) {
    throw new AppError(400, 'DOCUMENT_PDF_INVALID', 'PDF cross-reference structure is malformed or unsupported.')
  }
  const activeNames = new Set(['JavaScript','JS','OpenAction','AA','Launch','EmbeddedFile','EmbeddedFiles','RichMedia','XFA','SubmitForm','ImportData','GoToR','GoToE'])
  // PDF names can escape bytes as #xx. Do not mistake /JSomething for /JS.
  let names = 0
  for (const match of text.matchAll(/\/[^\x00\t\n\f\r ()<>[\]{}/%]+/g)) {
    if (++names > 100000) throw new AppError(400, 'DOCUMENT_PDF_COMPLEXITY_LIMIT', 'PDF is too complex for bounded inspection.')
    const name = match[0].slice(1).replace(/#([a-fA-F0-9]{2})/g, (_all, hex) => String.fromCharCode(parseInt(hex,16)))
    if (name === 'Encrypt') throw new AppError(400, 'DOCUMENT_PDF_ENCRYPTED', 'Encrypted PDFs cannot be inspected. Upload an unencrypted copy.')
    if (activeNames.has(name)) throw new AppError(400, 'DOCUMENT_PDF_ACTIVE_CONTENT', 'PDF contains a blocked active-content or embedded-file indicator.')
  }
}

export async function validateBinaryDocumentUpload({ rawFilename, contentType, payload }) {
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
  if (!extMime) {
    throw new AppError(415, 'UNSUPPORTED_DOCUMENT_TYPE', 'Document filename must end in .pdf, .jpg, .jpeg, or .png')
  }
  if (extMime && extMime !== detectedMime) {
    throw new AppError(415, 'DOCUMENT_EXTENSION_MISMATCH', 'Uploaded file extension does not match file content')
  }

  let content = payload
  if (detectedMime === 'application/pdf') inspectDocumentPdf(payload)
  else {
    try {
      // Reuse cover decoder/container/dimension checks; retain more JPEG detail for documents.
      content = (await validateAndNormalizeCoverImage(payload, { jpegQuality: 95 })).buffer
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      const code = error.code === 'COVER_IMAGE_DIMENSIONS_EXCEEDED' ? 'DOCUMENT_IMAGE_DIMENSIONS_EXCEEDED'
        : error.code === 'COVER_IMAGE_BUSY' ? 'DOCUMENT_IMAGE_BUSY'
          : error.code === 'COVER_IMAGE_TOO_LARGE' ? 'DOCUMENT_TOO_LARGE' : 'DOCUMENT_IMAGE_INVALID'
      throw new AppError(error.status, code, code === 'DOCUMENT_IMAGE_DIMENSIONS_EXCEEDED'
        ? 'Document image must be at most 4096 × 4096 pixels (16,777,216 decoded pixels).'
        : code === 'DOCUMENT_IMAGE_BUSY' ? 'Image validation is busy. Retry shortly.'
          : code === 'DOCUMENT_TOO_LARGE' ? 'Normalized document must not exceed 2 MiB.'
            : 'Document image is malformed, truncated, animated, or unsupported.')
    }
  }
  return { filename, mimeType: detectedMime, byteSize: content.length, content }
}

export function formatAttachmentDisposition(filename) {
  const asciiFallback = filename.replaceAll(/[^\x20-\x7E]/g, '_').replaceAll(/["\\]/g, '_') || 'document'
  const encoded = encodeURIComponent(filename).replace(/['()*!]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`
}

export const untrustedDocumentHeaders = Object.freeze({
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
})
