import { requestJson } from './api.js'

const ALLOWED_NEWS_DESTINATION_HOSTS = new Set(['tools.cdc.gov', 'www.cdc.gov'])

function buildQueryString(params) {
  const searchParams = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    searchParams.set(key, String(value))
  }
  const query = searchParams.toString()
  return query ? `?${query}` : ''
}

export function listPublicMedicalNews({ q, source, category, limit, offset, signal } = {}) {
  const query = buildQueryString({ q, source, category, limit, offset })
  return requestJson(`/api/news${query}`, { signal })
}

export function safeExternalNewsUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed || /\s/.test(trimmed)) return null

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

  if (!ALLOWED_NEWS_DESTINATION_HOSTS.has(parsed.hostname.toLowerCase())) {
    return null
  }

  return parsed.toString()
}

export function formatNewsCategoryLabel(category, t) {
  if (category === 'public-health') return t('medicalNews.categoryPublicHealth')
  if (category === 'outbreaks-safety') return t('medicalNews.categoryOutbreaksSafety')
  return category || t('healthHub.uncategorized')
}
