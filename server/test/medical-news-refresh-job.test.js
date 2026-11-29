import { describe, expect, it, vi } from 'vitest'
import { parseEnvironment } from '../src/config/env.js'
import {
  DEFAULT_MEDICAL_NEWS_SYNC_INTERVAL_MS,
  startMedicalNewsRefreshJob,
} from '../src/jobs/medical-news-refresh.job.js'

describe('medical news refresh job and environment defaults', () => {
  it('defaults MEDICAL_NEWS_SYNC_ENABLED to false and MEDICAL_NEWS_SYNC_INTERVAL_MS to 1800000', () => {
    const parsed = parseEnvironment({})
    expect(parsed.MEDICAL_NEWS_SYNC_ENABLED).toBe('false')
    expect(parsed.MEDICAL_NEWS_SYNC_INTERVAL_MS).toBe(DEFAULT_MEDICAL_NEWS_SYNC_INTERVAL_MS)
  })

  it('does not schedule or run initial fetch when disabled', async () => {
    const setIntervalFn = vi.fn()
    const clearIntervalFn = vi.fn()
    const ingestService = { refreshAllActiveSources: vi.fn() }

    const job = startMedicalNewsRefreshJob({
      enabled: false,
      ingestService,
      setIntervalFn,
      clearIntervalFn,
    })

    expect(job.enabled).toBe(false)
    expect(job.initialRun).toBeNull()
    expect(setIntervalFn).not.toHaveBeenCalled()
    expect(ingestService.refreshAllActiveSources).not.toHaveBeenCalled()
    expect(await job.runNow()).toEqual({ skipped: true, reason: 'disabled' })
  })

  it('validates interval and enabled configuration', () => {
    expect(() => startMedicalNewsRefreshJob({ enabled: 'yes' })).toThrow()
    expect(() => startMedicalNewsRefreshJob({ enabled: true, intervalMs: 1000 })).toThrow()
    expect(() => startMedicalNewsRefreshJob({ enabled: true, intervalMs: 90_000_000 })).toThrow()
  })

  it('prevents overlapping refreshes, calls timer.unref(), handles failures safely, and stops cleanly', async () => {
    let releaseFirst
    const firstPromise = new Promise(resolve => {
      releaseFirst = resolve
    })
    const refreshAllActiveSources = vi.fn()
      .mockImplementationOnce(() => firstPromise)
      .mockRejectedValueOnce(new Error('Upstream feed unreachable'))

    const unref = vi.fn()
    const fakeTimer = { unref }
    const setIntervalFn = vi.fn(() => fakeTimer)
    const clearIntervalFn = vi.fn()
    const logger = { info: vi.fn(), error: vi.fn() }

    const job = startMedicalNewsRefreshJob({
      enabled: true,
      intervalMs: 1_800_000,
      ingestService: { refreshAllActiveSources },
      logger,
      setIntervalFn,
      clearIntervalFn,
    })

    expect(setIntervalFn).toHaveBeenCalledTimes(1)
    expect(unref).toHaveBeenCalledTimes(1)
    expect(refreshAllActiveSources).toHaveBeenCalledTimes(1)

    // Overlapping call while initialRun is still pending must be skipped
    const overlapping = await job.runNow()
    expect(overlapping).toBeNull()
    expect(refreshAllActiveSources).toHaveBeenCalledTimes(1)

    releaseFirst({ results: [{ sourceKey: 'cdc-online-newsroom', status: 'refreshed', upsertedCount: 2 }] })
    await job.initialRun

    // Failure resilience: error is logged, never thrown
    const failedOutcome = await job.runNow()
    expect(failedOutcome).toBeNull()
    expect(logger.error).toHaveBeenCalledTimes(1)

    // Shutdown cancels timer, aborts active signal, and blocks further runs
    let abortedOnStop = false
    const abortableJob = startMedicalNewsRefreshJob({
      enabled: true,
      intervalMs: 1_800_000,
      ingestService: {
        refreshAllActiveSources: vi.fn(({ signal }) => new Promise(resolve => {
          signal.addEventListener('abort', () => {
            abortedOnStop = true
            resolve({ results: [] })
          }, { once: true })
        })),
      },
      logger,
      setIntervalFn,
      clearIntervalFn,
    })

    const inflight = abortableJob.stop()
    expect(abortedOnStop).toBe(true)
    await inflight

    job.stop()
    expect(clearIntervalFn).toHaveBeenCalledWith(fakeTimer)
    expect(await job.runNow()).toBeNull()
    expect(refreshAllActiveSources).toHaveBeenCalledTimes(2)
  })
})
