import { medicalNewsRepository } from '../data-access/medical-news.repository.js'
import { publicMedicalNewsQuerySchema } from '../validation/medical-news.schemas.js'

function mapPublicNewsItem(row) {
  return {
    id: Number(row.id),
    title: row.title,
    summary: row.summary,
    canonicalUrl: row.canonical_url,
    category: row.category,
    language: row.language,
    publishedAt: row.published_at,
    source: {
      key: row.source_key,
      name: row.source_name,
      attributionLabel: row.source_attribution_label,
      homepageUrl: row.source_homepage_url,
    },
  }
}

function mapPublicNewsSource(row) {
  return {
    key: row.source_key,
    name: row.name,
    attributionLabel: row.attribution_label,
    homepageUrl: row.homepage_url,
    lastSuccessAt: row.last_success_at ?? null,
  }
}

export function createMedicalNewsService(repository = medicalNewsRepository) {
  return {
    async listPublic(rawQuery = {}) {
      const query = publicMedicalNewsQuerySchema.parse(rawQuery)
      const result = await repository.listPublicNews(query)

      return {
        items: result.rows.map(mapPublicNewsItem),
        total: result.total,
        limit: query.limit,
        offset: query.offset,
        sources: result.sources.map(mapPublicNewsSource),
      }
    },
  }
}

export const medicalNewsService = createMedicalNewsService()
