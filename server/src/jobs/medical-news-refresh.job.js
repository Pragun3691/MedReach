import { env } from '../config/env.js'
import { medicalNewsIngestService } from '../services/medical-news-ingest.service.js'

export const DEFAULT_MEDICAL_NEWS_SYNC_INTERVAL_MS = 1_800_000
export const MIN_MEDICAL_NEWS_SYNC_INTERVAL_MS = 60_000
export const MAX_MEDICAL_NEWS_SYNC_INTERVAL_MS = 86_400_000

/**
 * Starts the periodic Medical News RSS refresh job.
 *
 * Multi-instance limitation:
 * - Each Express instance with `MEDICAL_NEWS_SYNC_ENABLED=true` runs its own
 *   in-process `setInterval`. Cross-instance concurrent database writes are
 *   serialized/skipped via a PostgreSQL session advisory lock
 *   (`pg_try_advisory_lock`) in `medicalNewsRepository.withRefreshLock`, but
 *   for predictable upstream traffic, enable `MEDICAL_NEWS_SYNC_ENABLED=true`
 *   on at most one designated worker/instance.
 */
export function startMedicalNewsRefreshJob({
  enabled = env.MEDICAL_NEWS_SYNC_ENABLED === 'true',
  intervalMs = env.MEDICAL_NEWS_SYNC_INTERVAL_MS ?? DEFAULT_MEDICAL_NEWS_SYNC_INTERVAL_MS,
  ingestService = medicalNewsIngestService,
  logger = console,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  if (typeof enabled !== 'boolean') {
    throw new Error('Medical news refresh job enabled flag must be a boolean.')
  }
  if (
    !Number.isSafeInteger(intervalMs)
    || intervalMs < MIN_MEDICAL_NEWS_SYNC_INTERVAL_MS
    || intervalMs > MAX_MEDICAL_NEWS_SYNC_INTERVAL_MS
  ) {
    throw new Error(
      `Medical news refresh interval must be an integer between ${MIN_MEDICAL_NEWS_SYNC_INTERVAL_MS} and ${MAX_MEDICAL_NEWS_SYNC_INTERVAL_MS} ms.`,
    )
  }

  if (!enabled) {
    return {
      enabled: false,
      initialRun: null,
      runNow: async () => ({ skipped: true, reason: 'disabled' }),
      stop: () => {},
      timer: null,
    }
  }

  let running = false
  let stopped = false
  let activeRun = null
  const shutdownController = new AbortController()

  async function runNow() {
    if (stopped || running) return null
    running = true
    const runPromise = (async () => {
      try {
        const outcome = await ingestService.refreshAllActiveSources({
          signal: shutdownController.signal,
        })
        if (outcome?.skipped) {
          logger.info?.('Medical news refresh skipped because another instance holds the advisory lock')
        } else {
          logger.info?.('Medical news refresh completed', {
            sources: (outcome?.results ?? []).map(r => ({
              sourceKey: r.sourceKey,
              status: r.status,
              upsertedCount: r.upsertedCount ?? 0,
            })),
          })
        }
        return outcome
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        logger.error?.('Medical news refresh failed', { message })
        return null
      } finally {
        running = false
        activeRun = null
      }
    })()

    activeRun = runPromise
    return runPromise
  }

  const timer = setIntervalFn(() => {
    void runNow()
  }, intervalMs)
  timer.unref?.()

  const initialRun = runNow()

  return {
    enabled: true,
    initialRun,
    runNow,
    stop() {
      stopped = true
      clearIntervalFn(timer)
      shutdownController.abort()
      return activeRun
    },
    timer,
  }
}
