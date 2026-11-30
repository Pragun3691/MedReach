import { getTrustedMedicalNewsSourceConfig } from '../config/medical-news-sources.js'
import { medicalNewsRepository } from '../data-access/medical-news.repository.js'
import {
  MAX_RSS_BYTES,
  MedicalNewsParseError,
  parseRss2Feed,
} from './medical-news-parser.js'

export const FEED_FETCH_TIMEOUT_MS = 10_000

export class MedicalNewsIngestError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'MedicalNewsIngestError'
    this.code = code
  }
}

async function readStreamWithLimit(response, maxBytes, signal) {
  const contentLengthHeader = response.headers?.get?.('content-length')
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader)
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new MedicalNewsIngestError('PAYLOAD_TOO_LARGE', 'RSS response Content-Length exceeds limit.')
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const chunks = []
    let totalBytes = 0
    const onAbort = () => {
      reader.cancel().catch(() => {})
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })

    try {
      while (true) {
        if (signal?.aborted) {
          const abortError = new Error('RSS stream aborted due to timeout.')
          abortError.name = 'AbortError'
          throw abortError
        }
        const { done, value } = await reader.read()
        if (signal?.aborted) {
          const abortError = new Error('RSS stream aborted due to timeout.')
          abortError.name = 'AbortError'
          throw abortError
        }
        if (done) break
        const chunk = Buffer.from(value)
        totalBytes += chunk.length
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new MedicalNewsIngestError('PAYLOAD_TOO_LARGE', 'RSS response stream exceeds 5 MiB limit.')
        }
        chunks.push(chunk)
      }
      return Buffer.concat(chunks, totalBytes).toString('utf8')
    } finally {
      signal?.removeEventListener?.('abort', onAbort)
      reader.releaseLock?.()
    }
  }

  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new MedicalNewsIngestError('PAYLOAD_TOO_LARGE', 'RSS response body exceeds 5 MiB limit.')
  }
  return text
}

function classifyIngestError(error) {
  if (error instanceof MedicalNewsIngestError || error instanceof MedicalNewsParseError) {
    return error.code
  }
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
    return 'FETCH_TIMEOUT'
  }
  if (error?.type === 'opaqueredirect' || /redirect/i.test(error?.message || '')) {
    return 'REDIRECT_NOT_ALLOWED'
  }
  return 'UPSTREAM_FETCH_FAILED'
}

export function createMedicalNewsIngestService({
  repository = medicalNewsRepository,
  fetchFn = fetch,
  timeoutMs = FEED_FETCH_TIMEOUT_MS,
  maxBytes = MAX_RSS_BYTES,
  logger = console,
} = {}) {
  async function refreshSource(sourceRow, { signal: externalSignal } = {}) {
    const sourceId = Number(sourceRow.id)
    const trustedConfig = getTrustedMedicalNewsSourceConfig(sourceRow.source_key)

    if (!trustedConfig) {
      await repository.recordSourceFailure({
        sourceId,
        errorCode: 'UNTRUSTED_SOURCE_KEY',
      })
      return {
        sourceKey: sourceRow.source_key,
        status: 'failed',
        errorCode: 'UNTRUSTED_SOURCE_KEY',
      }
    }

    const timeoutController = new AbortController()
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs)
    timer.unref?.()
    const requestSignal = externalSignal
      ? AbortSignal.any([timeoutController.signal, externalSignal])
      : timeoutController.signal

    try {
      const headers = {
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
        'User-Agent': 'MedReach-HealthHub-Ingestor/1.0',
      }
      if (sourceRow.etag) {
        headers['If-None-Match'] = sourceRow.etag
      }
      if (sourceRow.last_modified_header) {
        headers['If-Modified-Since'] = sourceRow.last_modified_header
      }

      const response = await fetchFn(trustedConfig.feedUrl, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: requestSignal,
      })

      if (response.status === 304) {
        const nextEtag = response.headers?.get?.('etag') ?? null
        const nextLastModified = response.headers?.get?.('last-modified') ?? null
        await repository.recordSourceNotModified({
          sourceId,
          etag: nextEtag,
          lastModifiedHeader: nextLastModified,
        })
        return {
          sourceKey: trustedConfig.sourceKey,
          status: 'not_modified',
          upsertedCount: 0,
        }
      }

      if (!response.ok) {
        throw new MedicalNewsIngestError(
          `HTTP_${response.status}`,
          `Upstream RSS feed returned HTTP ${response.status}.`,
        )
      }

      const xmlText = await readStreamWithLimit(response, maxBytes, requestSignal)
      const parsed = parseRss2Feed(xmlText, trustedConfig)

      const nextEtag = response.headers?.get?.('etag') ?? null
      const nextLastModified = response.headers?.get?.('last-modified') ?? null

      const persisted = await repository.persistSourceRefreshSuccess({
        sourceId,
        items: parsed.items,
        etag: nextEtag,
        lastModifiedHeader: nextLastModified,
      })

      return {
        sourceKey: trustedConfig.sourceKey,
        status: 'refreshed',
        upsertedCount: persisted.upsertedCount,
        crossSourceSkippedCount: persisted.crossSourceSkippedCount,
        prunedCount: persisted.prunedCount,
        invalidItemCount: parsed.invalidItemCount,
        latestPublishedAt: parsed.items[0]?.publishedAt?.toISOString() ?? null,
      }
    } catch (error) {
      const errorCode = classifyIngestError(error)
      await repository.recordSourceFailure({ sourceId, errorCode })
      logger.warn?.('Medical news source refresh failed', {
        sourceKey: sourceRow.source_key,
        errorCode,
      })
      return {
        sourceKey: sourceRow.source_key,
        status: 'failed',
        errorCode,
      }
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    refreshSource,

    async refreshAllActiveSources({ signal } = {}) {
      const runRefresh = async () => {
        const activeSources = await repository.listActiveSources()
        const results = []
        for (const sourceRow of activeSources) {
          if (signal?.aborted) break
          results.push(await refreshSource(sourceRow, { signal }))
        }
        return { results }
      }

      if (typeof repository.withRefreshLock === 'function') {
        const lockOutcome = await repository.withRefreshLock(runRefresh)
        if (!lockOutcome.acquired) {
          return { skipped: true, reason: 'lock_held', results: [] }
        }
        return lockOutcome.result
      }

      return runRefresh()
    },
  }
}

export const medicalNewsIngestService = createMedicalNewsIngestService()
