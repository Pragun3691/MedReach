/**
 * Hardcoded allowlist of trusted official medical news RSS 2.0 feeds.
 *
 * Network trust assumptions:
 * - Feed endpoints and allowed destination article hosts are hardcoded here so
 *   database rows or user input can never supply arbitrary fetch URLs.
 * - Redirects are rejected (`redirect: 'error'`) to prevent redirect-based SSRF.
 * - Hostname allowlisting does not independently prevent DNS rebinding or
 *   compromised upstream DNS/CDN responses; production deployments should pair
 *   this with egress firewall rules if strict network isolation is required.
 */
export const MEDICAL_NEWS_SOURCES = Object.freeze([
  Object.freeze({
    sourceKey: 'cdc-online-newsroom',
    name: 'CDC Online Newsroom',
    attributionLabel: 'Source: CDC',
    feedUrl: 'https://tools.cdc.gov/api/v2/resources/media/132608.rss',
    homepageUrl: 'https://www.cdc.gov/media/',
    allowedArticleHosts: Object.freeze(['tools.cdc.gov', 'www.cdc.gov']),
    defaultCategory: 'public-health',
    language: 'en',
  }),
  Object.freeze({
    sourceKey: 'cdc-food-safety-outbreaks',
    name: 'CDC Food Safety & Outbreaks',
    attributionLabel: 'Source: CDC',
    feedUrl: 'https://tools.cdc.gov/api/v2/resources/media/379374.rss',
    homepageUrl: 'https://www.cdc.gov/foodsafety/outbreaks/',
    allowedArticleHosts: Object.freeze(['tools.cdc.gov', 'www.cdc.gov']),
    defaultCategory: 'outbreaks-safety',
    language: 'en',
  }),
])

const SOURCE_CONFIG_BY_KEY = new Map(
  MEDICAL_NEWS_SOURCES.map(source => [source.sourceKey, source]),
)

export function getTrustedMedicalNewsSourceConfig(sourceKey) {
  return SOURCE_CONFIG_BY_KEY.get(sourceKey) ?? null
}
