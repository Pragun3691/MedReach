import sharp from 'sharp'
import { AppError } from '../errors/app-error.js'

export const MAX_COVER_IMAGE_BYTES = 2 * 1024 * 1024
export const MAX_COVER_IMAGE_WIDTH = 4096
export const MAX_COVER_IMAGE_HEIGHT = 4096
export const MAX_COVER_IMAGE_PIXELS = 4096 * 4096

const FORMAT_METADATA = {
  jpeg: { mimeType: 'image/jpeg', extension: 'jpg' },
  png: { mimeType: 'image/png', extension: 'png' },
  webp: { mimeType: 'image/webp', extension: 'webp' },
}

export function detectImageSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) return null

  // JPEG SOI + marker prefix
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg'
  }

  // PNG 8-byte signature
  if (
    buffer.length >= 8
    && buffer[0] === 0x89
    && buffer[1] === 0x50
    && buffer[2] === 0x4e
    && buffer[3] === 0x47
    && buffer[4] === 0x0d
    && buffer[5] === 0x0a
    && buffer[6] === 0x1a
    && buffer[7] === 0x0a
  ) {
    return 'png'
  }

  // WebP RIFF....WEBP
  if (
    buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }

  return null
}

function inspectPngContainer(buffer) {
  let offset = 8
  let sawIend = false
  let chunkCount = 0

  while (offset < buffer.length) {
    chunkCount += 1
    if (chunkCount > 4096 || offset + 12 > buffer.length) {
      throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded PNG container is malformed or truncated.')
    }

    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii')
    const nextOffset = offset + 12 + length
    if (length > buffer.length || nextOffset > buffer.length) {
      throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded PNG container has invalid chunk length.')
    }

    if (type === 'acTL') {
      throw new AppError(
        400,
        'COVER_IMAGE_ANIMATED_NOT_ALLOWED',
        'Animated PNG (APNG) cover images are not supported.',
      )
    }

    offset = nextOffset
    if (type === 'IEND') {
      if (length !== 0 || offset !== buffer.length) {
        throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded PNG IEND chunk is malformed.')
      }
      sawIend = true
      break
    }
  }

  if (!sawIend) {
    throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded PNG container is truncated.')
  }
}

function inspectWebpContainer(buffer) {
  if (buffer.length < 20) {
    throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded WebP container is truncated.')
  }

  const riffSize = buffer.readUInt32LE(4)
  if (riffSize < 4 || riffSize + 8 > buffer.length) {
    throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded WebP container has invalid RIFF length.')
  }

  const endOffset = riffSize + 8
  let offset = 12
  let chunkCount = 0

  while (offset < endOffset) {
    chunkCount += 1
    if (chunkCount > 4096 || offset + 8 > endOffset) {
      throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded WebP container is malformed or truncated.')
    }

    const fourCc = buffer.subarray(offset, offset + 4).toString('ascii')
    const chunkSize = buffer.readUInt32LE(offset + 4)
    const paddedSize = chunkSize + (chunkSize % 2)
    const nextOffset = offset + 8 + paddedSize

    if (chunkSize > endOffset || nextOffset > endOffset) {
      throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded WebP container has invalid chunk length.')
    }

    if (fourCc === 'ANIM' || fourCc === 'ANMF') {
      throw new AppError(
        400,
        'COVER_IMAGE_ANIMATED_NOT_ALLOWED',
        'Animated or multi-frame cover images are not supported.',
      )
    }

    if (fourCc === 'VP8X') {
      if (chunkSize < 10 || offset + 9 > endOffset) {
        throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded WebP VP8X chunk is malformed.')
      }
      const flags = buffer[offset + 8]
      if ((flags & 0x02) !== 0) {
        throw new AppError(
          400,
          'COVER_IMAGE_ANIMATED_NOT_ALLOWED',
          'Animated or multi-frame cover images are not supported.',
        )
      }
    }

    offset = nextOffset
  }
}

function assertBoundedDimensions(width, height) {
  if (
    !Number.isInteger(width)
    || !Number.isInteger(height)
    || width < 1
    || height < 1
  ) {
    throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded image has invalid dimensions.')
  }
  if (
    width > MAX_COVER_IMAGE_WIDTH
    || height > MAX_COVER_IMAGE_HEIGHT
    || width * height > MAX_COVER_IMAGE_PIXELS
  ) {
    throw new AppError(
      400,
      'COVER_IMAGE_DIMENSIONS_EXCEEDED',
      `Cover image dimensions must be at most ${MAX_COVER_IMAGE_WIDTH}x${MAX_COVER_IMAGE_HEIGHT} pixels.`,
    )
  }
}

// Shared across cover and private document paths. Do not release on HTTP disconnect:
// the slot belongs to the native decode and remains held until its promise settles.
let activeImageDecodes = 0
const MAX_CONCURRENT_IMAGE_DECODES = 2

export async function validateAndNormalizeCoverImage(inputBuffer, options = {}) {
  if (activeImageDecodes >= MAX_CONCURRENT_IMAGE_DECODES) {
    throw new AppError(503, 'COVER_IMAGE_BUSY', 'Image validation is busy. Retry shortly.')
  }
  activeImageDecodes += 1
  try { return await normalizeImage(inputBuffer, options) }
  finally { activeImageDecodes -= 1 }
}

async function normalizeImage(inputBuffer, { jpegQuality = 85 } = {}) {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw new AppError(400, 'COVER_IMAGE_EMPTY', 'Cover image file cannot be empty.')
  }
  if (inputBuffer.length > MAX_COVER_IMAGE_BYTES) {
    throw new AppError(413, 'COVER_IMAGE_TOO_LARGE', 'Cover image must be 2 MiB or smaller.')
  }

  const detectedFormat = detectImageSignature(inputBuffer)
  if (!detectedFormat) {
    throw new AppError(
      400,
      'COVER_IMAGE_UNSUPPORTED_FORMAT',
      'Cover image must be a valid JPEG, PNG, or WebP file.',
    )
  }

  if (detectedFormat === 'png') {
    inspectPngContainer(inputBuffer)
  } else if (detectedFormat === 'webp') {
    inspectWebpContainer(inputBuffer)
  }

  let metadata
  try {
    metadata = await sharp(inputBuffer, {
      limitInputPixels: MAX_COVER_IMAGE_PIXELS,
      failOn: 'warning',
      animated: true,
    }).metadata()
  } catch (err) {
    if (err?.message?.includes('pixel limit')) {
      throw new AppError(
        400,
        'COVER_IMAGE_DIMENSIONS_EXCEEDED',
        `Cover image dimensions must be at most ${MAX_COVER_IMAGE_WIDTH}x${MAX_COVER_IMAGE_HEIGHT} pixels.`,
      )
    }
    throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded file is not a valid JPEG, PNG, or WebP image.')
  }

  if (metadata.format !== detectedFormat) {
    throw new AppError(
      400,
      'COVER_IMAGE_UNSUPPORTED_FORMAT',
      'Cover image must be a valid JPEG, PNG, or WebP file.',
    )
  }

  if ((metadata.pages ?? 1) > 1) {
    throw new AppError(
      400,
      'COVER_IMAGE_ANIMATED_NOT_ALLOWED',
      'Animated or multi-frame cover images are not supported.',
    )
  }

  assertBoundedDimensions(metadata.width, metadata.height)

  let normalized
  try {
    // rotate() normalizes EXIF orientation; omitting withMetadata() strips EXIF/GPS/IPTC/XMP.
    let pipeline = sharp(inputBuffer, {
      limitInputPixels: MAX_COVER_IMAGE_PIXELS,
      failOn: 'warning',
    }).rotate().timeout({ seconds: 5 })

    if (detectedFormat === 'jpeg') {
      pipeline = pipeline.jpeg({ quality: jpegQuality })
    } else if (detectedFormat === 'png') {
      pipeline = pipeline.png({ compressionLevel: 9 })
    } else {
      pipeline = pipeline.webp({ quality: 85 })
    }

    normalized = await pipeline.toBuffer({ resolveWithObject: true })
  } catch {
    throw new AppError(400, 'COVER_IMAGE_INVALID', 'Uploaded file is malformed or truncated.')
  }

  if (!normalized?.data || normalized.data.length === 0) {
    throw new AppError(400, 'COVER_IMAGE_INVALID', 'Normalized cover image is empty.')
  }
  if (normalized.data.length > MAX_COVER_IMAGE_BYTES) {
    throw new AppError(413, 'COVER_IMAGE_TOO_LARGE', 'Normalized cover image exceeds the 2 MiB limit.')
  }

  assertBoundedDimensions(normalized.info.width, normalized.info.height)
  const formatMeta = FORMAT_METADATA[normalized.info.format]
  if (!formatMeta || normalized.info.format !== detectedFormat) {
    throw new AppError(400, 'COVER_IMAGE_UNSUPPORTED_FORMAT', 'Unsupported normalized image format.')
  }

  return {
    buffer: normalized.data,
    mimeType: formatMeta.mimeType,
    extension: formatMeta.extension,
    width: normalized.info.width,
    height: normalized.info.height,
    sizeBytes: normalized.data.length,
  }
}
