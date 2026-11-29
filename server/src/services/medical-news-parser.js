import { XMLParser, XMLValidator } from 'fast-xml-parser'

export const MAX_RSS_BYTES = 5 * 1024 * 1024
export const MAX_ITEMS_PER_REFRESH = 50
export const MAX_XML_DEPTH = 24
export const MAX_TITLE_LENGTH = 300
export const MAX_GUID_LENGTH = 500
export const MAX_URL_LENGTH = 1000
export const MAX_FUTURE_PUBLISH_SKEW_MS = 24 * 60 * 60 * 1000

export class MedicalNewsParseError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'MedicalNewsParseError'
    this.code = code
  }
}

const BASIC_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeHtmlEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (full, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const codePoint = Number.parseInt(entity.slice(2), 16)
      return Number.isSafeInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : full
    }
    if (entity.startsWith('#')) {
      const codePoint = Number.parseInt(entity.slice(1), 10)
      return Number.isSafeInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : full
    }
    return BASIC_ENTITIES[entity] ?? full
  })
}

export function normalizePlainText(rawValue) {
  if (typeof rawValue !== 'string') return ''
  const withoutTags = rawValue.replace(/<[^>]*>/g, ' ')
  const decoded = decodeHtmlEntities(withoutTags)
  return decoded.replace(/\s+/g, ' ').trim()
}

export function assertNoDtdOrEntities(xmlText) {
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xmlText)) {
    throw new MedicalNewsParseError(
      'DTD_OR_ENTITY_NOT_ALLOWED',
      'XML DOCTYPE and ENTITY declarations are not permitted.',
    )
  }
}

export function assertMaxXmlDepth(xmlText, maxDepth = MAX_XML_DEPTH) {
  const stripped = xmlText
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')

  let depth = 0
  const tagPattern = /<\/?([A-Za-z_][\w:.-]*)(?:\s[^<>]*?)?(\/?)>/g
  let match

  while ((match = tagPattern.exec(stripped)) !== null) {
    const fullTag = match[0]
    const selfClosing = match[2] === '/'
    if (fullTag.startsWith('</')) {
      depth = Math.max(0, depth - 1)
    } else if (!selfClosing) {
      depth += 1
      if (depth > maxDepth) {
        throw new MedicalNewsParseError(
          'XML_DEPTH_EXCEEDED',
          `XML nesting depth exceeds maximum of ${maxDepth}.`,
        )
      }
    }
  }
}

export function validateOfficialArticleUrl(rawUrl, allowedHosts) {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /\s/.test(trimmed)) return null

  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (
    parsed.protocol !== 'https:'
    || parsed.username !== ''
    || parsed.password !== ''
    || parsed.port !== ''
  ) {
    return null
  }

  const host = parsed.hostname.toLowerCase()
  if (!allowedHosts.includes(host)) {
    return null
  }

  parsed.hash = ''
  const normalized = parsed.toString()
  return normalized.length <= MAX_URL_LENGTH ? normalized : null
}

function extractTextField(value) {
  let raw = ''
  if (typeof value === 'string') raw = value
  else if (value && typeof value === 'object' && typeof value['#text'] === 'string') {
    raw = value['#text']
  }
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function parsePublishedDate(rawPubDate, nowMs = Date.now()) {
  const text = extractTextField(rawPubDate).trim()
  if (!text) return null
  const date = new Date(text)
  const timestamp = date.getTime()
  if (!Number.isFinite(timestamp)) return null
  if (timestamp > nowMs + MAX_FUTURE_PUBLISH_SKEW_MS) return null
  return date
}

export function parseRss2Feed(xmlText, sourceConfig, { nowMs = Date.now() } = {}) {
  if (typeof xmlText !== 'string' || xmlText.trim() === '') {
    throw new MedicalNewsParseError('EMPTY_FEED', 'RSS feed payload is empty.')
  }

  if (Buffer.byteLength(xmlText, 'utf8') > MAX_RSS_BYTES) {
    throw new MedicalNewsParseError('PAYLOAD_TOO_LARGE', 'RSS feed payload exceeds 5 MiB limit.')
  }

  assertNoDtdOrEntities(xmlText)
  assertMaxXmlDepth(xmlText, MAX_XML_DEPTH)

  const validation = XMLValidator.validate(xmlText)
  if (validation !== true) {
    throw new MedicalNewsParseError('MALFORMED_XML', 'RSS feed contains malformed XML.')
  }

  let parsed
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      processEntities: false,
      htmlEntities: false,
      allowBooleanAttributes: false,
      parseTagValue: false,
      trimValues: true,
      isArray: name => name === 'item',
    })
    parsed = parser.parse(xmlText)
  } catch {
    throw new MedicalNewsParseError('MALFORMED_XML', 'RSS feed contains malformed XML.')
  }

  const rssRoot = parsed?.rss
  const rssVersion = rssRoot?.['@_version']
  if (!rssRoot || !rssRoot.channel || (rssVersion !== undefined && String(rssVersion) !== '2.0')) {
    throw new MedicalNewsParseError('UNSUPPORTED_FEED_FORMAT', 'Only RSS 2.0 feeds are supported.')
  }

  const rawItems = Array.isArray(rssRoot.channel.item) ? rssRoot.channel.item : []
  const validItems = []
  let invalidItemCount = 0

  for (const rawItem of rawItems) {
    const title = normalizePlainText(extractTextField(rawItem?.title))
    const canonicalUrl = validateOfficialArticleUrl(
      extractTextField(rawItem?.link),
      sourceConfig.allowedArticleHosts,
    )
    const publishedAt = parsePublishedDate(rawItem?.pubDate, nowMs)

    if (!title || title.length > MAX_TITLE_LENGTH || !canonicalUrl || !publishedAt) {
      invalidItemCount += 1
      continue
    }

    const rawGuid = extractTextField(rawItem?.guid).trim()
    const externalGuid = rawGuid && !/\s/.test(rawGuid) && rawGuid.length <= MAX_GUID_LENGTH
      ? rawGuid
      : canonicalUrl

    if (!externalGuid || externalGuid.length > MAX_GUID_LENGTH) {
      invalidItemCount += 1
      continue
    }

    validItems.push({
      externalGuid,
      canonicalUrl,
      title,
      // Leave summary empty unless explicit snippet reuse permission is verified.
      summary: '',
      category: sourceConfig.defaultCategory,
      language: sourceConfig.language,
      publishedAt,
    })
  }

  validItems.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())

  const seenGuids = new Set()
  const seenUrls = new Set()
  const deduplicated = []

  for (const item of validItems) {
    if (seenGuids.has(item.externalGuid) || seenUrls.has(item.canonicalUrl)) {
      continue
    }
    seenGuids.add(item.externalGuid)
    seenUrls.add(item.canonicalUrl)
    deduplicated.push(item)
    if (deduplicated.length >= MAX_ITEMS_PER_REFRESH) {
      break
    }
  }

  if (rawItems.length > 0 && deduplicated.length === 0) {
    throw new MedicalNewsParseError('NO_VALID_ITEMS', 'RSS feed contained no valid items.')
  }

  return {
    items: deduplicated,
    totalParsedCount: rawItems.length,
    invalidItemCount,
  }
}
