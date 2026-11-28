import express from 'express'
import sharp from 'sharp'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { errorHandler } from '../src/middleware/error-handler.js'
import { createArticleCoverUploadMiddleware } from '../src/middleware/article-cover-upload.js'
import {
  MAX_COVER_IMAGE_BYTES,
  detectImageSignature,
  validateAndNormalizeCoverImage,
} from '../src/validation/article-cover-image.js'

async function makeSyntheticImage(format, { width = 32, height = 24 } = {}) {
  const base = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 28, g: 122, b: 104 },
    },
  })
  if (format === 'jpeg') return base.jpeg({ quality: 80 }).toBuffer()
  if (format === 'png') return base.png().toBuffer()
  return base.webp({ quality: 80 }).toBuffer()
}

function buildPngChunk(type, data) {
  const lengthBuf = Buffer.alloc(4)
  lengthBuf.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf])
}

function injectApngControlChunk(pngBuffer) {
  // Insert synthetic acTL chunk (8 bytes) right after 8-byte signature + 25-byte IHDR chunk.
  const ihdrEnd = 8 + 25
  const actlData = Buffer.alloc(8)
  actlData.writeUInt32BE(2, 0) // num_frames = 2
  actlData.writeUInt32BE(0, 4) // num_plays = 0
  return Buffer.concat([
    pngBuffer.subarray(0, ihdrEnd),
    buildPngChunk('acTL', actlData),
    pngBuffer.subarray(ihdrEnd),
  ])
}

describe('article cover image validation and normalization', () => {
  it.each([
    ['jpeg', 'image/jpeg', 'jpg'],
    ['png', 'image/png', 'png'],
    ['webp', 'image/webp', 'webp'],
  ])('validates and normalizes synthetic %s images', async (format, expectedMime, expectedExt) => {
    const input = await makeSyntheticImage(format, { width: 48, height: 32 })
    expect(detectImageSignature(input)).toBe(format)

    const result = await validateAndNormalizeCoverImage(input)
    expect(result.mimeType).toBe(expectedMime)
    expect(result.extension).toBe(expectedExt)
    expect(result.width).toBe(48)
    expect(result.height).toBe(32)
    expect(result.sizeBytes).toBe(result.buffer.length)
    expect(result.sizeBytes).toBeGreaterThan(0)
    expect(result.sizeBytes).toBeLessThanOrEqual(MAX_COVER_IMAGE_BYTES)
  })

  it('rejects empty, oversized, spoofed, unsupported, malformed, and truncated payloads', async () => {
    await expect(validateAndNormalizeCoverImage(Buffer.alloc(0))).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_EMPTY',
    })

    await expect(
      validateAndNormalizeCoverImage(Buffer.alloc(MAX_COVER_IMAGE_BYTES + 1, 0xff)),
    ).rejects.toMatchObject({
      status: 413,
      code: 'COVER_IMAGE_TOO_LARGE',
    })

    // Spoofed SVG / HTML / GIF signatures rejected before decoding.
    for (const spoof of [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      Buffer.from('GIF89a\x01\x00\x01\x00'),
      Buffer.from('<html><script>alert(1)</script></html>'),
    ]) {
      await expect(validateAndNormalizeCoverImage(spoof)).rejects.toMatchObject({
        status: 400,
        code: 'COVER_IMAGE_UNSUPPORTED_FORMAT',
      })
    }

    // Truncated JPEG, PNG, and WebP rejected as invalid.
    const validJpg = await makeSyntheticImage('jpeg')
    await expect(validateAndNormalizeCoverImage(validJpg.subarray(0, 12))).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_INVALID',
    })

    const validPng = await makeSyntheticImage('png')
    await expect(validateAndNormalizeCoverImage(validPng.subarray(0, 20))).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_INVALID',
    })

    // Malformed PNG chunk length exceeding buffer.
    const badPngChunk = Buffer.concat([validPng.subarray(0, 8), Buffer.from([0x7f, 0xff, 0xff, 0xff]), Buffer.from('IHDR')])
    await expect(validateAndNormalizeCoverImage(badPngChunk)).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_INVALID',
    })

    // Malformed PNG IEND chunk (non-zero length).
    const badIendPng = Buffer.concat([
      validPng.subarray(0, validPng.length - 12),
      buildPngChunk('IEND', Buffer.from([0x01])),
    ])
    await expect(validateAndNormalizeCoverImage(badIendPng)).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_INVALID',
    })

    // Truncated WebP RIFF length and WebP odd-chunk padding extending past RIFF boundary.
    const validWebp = await makeSyntheticImage('webp')
    await expect(validateAndNormalizeCoverImage(validWebp.subarray(0, 16))).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_INVALID',
    })
    const oddPadOverrunWebp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([13, 0, 0, 0]), // endOffset = 21
      Buffer.from('WEBP'),
      Buffer.from('VP8 '),
      Buffer.from([1, 0, 0, 0]), // chunkSize = 1 -> paddedSize = 2 -> nextOffset = 22 > 21
      Buffer.from([0x00, 0x00]),
    ])
    await expect(validateAndNormalizeCoverImage(oddPadOverrunWebp)).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_INVALID',
    })
  })

  it('rejects oversized dimensions, animated PNG (APNG), and animated WebP (including 1-frame containers)', async () => {
    const tooWidePng = await makeSyntheticImage('png', { width: 4097, height: 8 })
    await expect(validateAndNormalizeCoverImage(tooWidePng)).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_DIMENSIONS_EXCEEDED',
    })

    // Animated PNG (APNG with acTL chunk).
    const validPng = await makeSyntheticImage('png')
    const apng = injectApngControlChunk(validPng)
    await expect(validateAndNormalizeCoverImage(apng)).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_ANIMATED_NOT_ALLOWED',
    })

    // 2-frame animated WebP with distinct frames.
    const frame1 = Buffer.alloc(16 * 16 * 3, 10)
    const frame2 = Buffer.alloc(16 * 16 * 3, 240)
    const animatedWebp = await sharp(Buffer.concat([frame1, frame2]), {
      raw: { width: 16, height: 32, channels: 3, pageHeight: 16 },
    })
      .webp({ delay: [100, 100] })
      .toBuffer()

    await expect(validateAndNormalizeCoverImage(animatedWebp)).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_ANIMATED_NOT_ALLOWED',
    })

    // 1-frame WebP animation container (VP8X animation bit 0x02 set).
    const vp8xData = Buffer.alloc(10, 0)
    vp8xData[0] = 0x02 // Animation flag
    const vp8xChunk = Buffer.concat([Buffer.from('VP8X'), Buffer.from([10, 0, 0, 0]), vp8xData])
    const oneFrameAnimWebp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WEBP'),
      vp8xChunk,
    ])
    oneFrameAnimWebp.writeUInt32LE(oneFrameAnimWebp.length - 8, 4)

    await expect(validateAndNormalizeCoverImage(oneFrameAnimWebp)).rejects.toMatchObject({
      status: 400,
      code: 'COVER_IMAGE_ANIMATED_NOT_ALLOWED',
    })
  })

  it('normalizes EXIF orientation and strips EXIF metadata', async () => {
    const orientedJpeg = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 3,
        background: { r: 200, g: 100, b: 50 },
      },
    })
      .withMetadata({ orientation: 6, exif: { IFD0: { Software: 'MedReachTestCamera' } } })
      .jpeg()
      .toBuffer()

    const beforeMeta = await sharp(orientedJpeg).metadata()
    expect(beforeMeta.orientation).toBe(6)
    expect(beforeMeta.exif).toBeDefined()

    const normalized = await validateAndNormalizeCoverImage(orientedJpeg)
    expect(normalized.width).toBe(20)
    expect(normalized.height).toBe(40)

    const afterMeta = await sharp(normalized.buffer).metadata()
    expect(afterMeta.exif).toBeUndefined()
    expect(afterMeta.orientation).toBeUndefined()
  })
})

describe('article cover multipart upload middleware', () => {
  function createUploadApp() {
    const app = express()
    app.post('/upload', createArticleCoverUploadMiddleware(), (request, response) => {
      response.status(200).json({
        version: request.coverUpload.version,
        coverImageAlt: request.coverUpload.coverImageAlt ?? null,
        size: request.coverUpload.file.buffer.length,
      })
    })
    app.use(errorHandler)
    return app
  }

  it('parses valid multipart cover upload and enforces exact 2 MiB file-size boundary', async () => {
    const app = createUploadApp()
    const png = await makeSyntheticImage('png')

    const response = await request(app)
      .post('/upload')
      .field('version', '3')
      .field('coverImageAlt', '  Blood pressure cuff  ')
      .attach('cover', png, { filename: 'cover.png', contentType: 'image/png' })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      version: 3,
      coverImageAlt: 'Blood pressure cuff',
      size: png.length,
    })

    // Exact 2,097,152 bytes accepted by multipart size policy.
    const exactMax = await request(app)
      .post('/upload')
      .field('version', '1')
      .attach('cover', Buffer.alloc(MAX_COVER_IMAGE_BYTES, 0xaa), 'exact.png')
    expect(exactMax.status).toBe(200)
    expect(exactMax.body.size).toBe(MAX_COVER_IMAGE_BYTES)

    // 2,097,153 bytes rejected with 413.
    const oneOver = await request(app)
      .post('/upload')
      .field('version', '1')
      .attach('cover', Buffer.alloc(MAX_COVER_IMAGE_BYTES + 1, 0xaa), 'over.png')
    expect(oneOver.status).toBe(413)
  })

  it('enforces field validation, unexpected files, duplicate fields, non-multipart, and malformed multipart requests', async () => {
    const app = createUploadApp()
    const png = await makeSyntheticImage('png')

    // Non-multipart request.
    const nonMultipart = await request(app).post('/upload').send({ version: 1 })
    expect(nonMultipart.status).toBe(400)

    // Missing file.
    const missingFile = await request(app).post('/upload').field('version', '1')
    expect(missingFile.status).toBe(400)

    // Wrong file field name.
    const wrongField = await request(app)
      .post('/upload')
      .field('version', '1')
      .attach('image', png, 'cover.png')
    expect(wrongField.status).toBe(400)

    // Missing or invalid version.
    const badVersion = await request(app)
      .post('/upload')
      .field('version', 'abc')
      .attach('cover', png, 'cover.png')
    expect(badVersion.status).toBe(400)

    // Excessive coverImageAlt length (> 200 chars).
    const longAlt = await request(app)
      .post('/upload')
      .field('version', '1')
      .field('coverImageAlt', 'a'.repeat(201))
      .attach('cover', png, 'cover.png')
    expect(longAlt.status).toBe(400)

    // Excessive field size (> 1024 bytes).
    const hugeField = await request(app)
      .post('/upload')
      .field('version', '1')
      .field('coverImageAlt', 'a'.repeat(1025))
      .attach('cover', png, 'cover.png')
    expect(hugeField.status).toBe(400)

    // Unexpected text field.
    const extraField = await request(app)
      .post('/upload')
      .field('version', '1')
      .field('status', 'published')
      .attach('cover', png, 'cover.png')
    expect(extraField.status).toBe(400)

    // Duplicate version field.
    const duplicateField = await request(app)
      .post('/upload')
      .field('version', '1')
      .field('version', '2')
      .attach('cover', png, 'cover.png')
    expect(duplicateField.status).toBe(400)

    // Malformed multipart boundary.
    const malformed = await request(app)
      .post('/upload')
      .set('Content-Type', 'multipart/form-data; boundary=---invalid')
      .send('not-valid-multipart-body')
    expect(malformed.status).toBe(400)
  })
})
