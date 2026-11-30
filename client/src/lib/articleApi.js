import { requestJson } from './api.js'

function buildQueryString(params) {
  const searchParams = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    searchParams.set(key, String(value))
  }
  const query = searchParams.toString()
  return query ? `?${query}` : ''
}

async function mutateWithCsrf(path, { method = 'POST', body } = {}) {
  // Fetch from the current session for each action; login rotates the session.
  const { csrfToken } = await requestJson('/api/auth/csrf')
  return requestJson(path, {
    method,
    headers: { 'X-CSRF-Token': csrfToken },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

export function listArticleCategories(signal) {
  return requestJson('/api/articles/categories', { signal })
}

export function listPublicArticles({ q, category, language, authorId, limit, offset, signal } = {}) {
  const query = buildQueryString({ q, category, language, authorId, limit, offset })
  return requestJson(`/api/articles${query}`, { signal })
}

export function getPublicArticle(articleId, signal) {
  return requestJson(`/api/articles/${encodeURIComponent(articleId)}`, { signal })
}

export function getPublicArticleCoverUrl(articleId) {
  return `/api/articles/${encodeURIComponent(articleId)}/cover`
}

export function getAdminArticleCoverUrl(articleId, { revisionNumber } = {}) {
  const base = `/api/admin/articles/${encodeURIComponent(articleId)}/cover`
  if (revisionNumber !== undefined && revisionNumber !== null && revisionNumber !== '') {
    return `${base}?${new URLSearchParams({ revisionNumber: String(revisionNumber) }).toString()}`
  }
  return base
}

export function listDoctorArticles({ status, limit, offset, signal } = {}) {
  const query = buildQueryString({ status, limit, offset })
  return requestJson(`/api/doctors/me/articles${query}`, { signal })
}

export function createDoctorArticleDraft(input = {}) {
  return mutateWithCsrf('/api/doctors/me/articles', {
    method: 'POST',
    body: input,
  })
}

export function getDoctorArticle(articleId, signal) {
  return requestJson(`/api/doctors/me/articles/${encodeURIComponent(articleId)}`, { signal })
}

export function updateDoctorArticle(articleId, input) {
  return mutateWithCsrf(`/api/doctors/me/articles/${encodeURIComponent(articleId)}`, {
    method: 'PATCH',
    body: input,
  })
}

export function submitDoctorArticle(articleId, version) {
  return mutateWithCsrf(`/api/doctors/me/articles/${encodeURIComponent(articleId)}/submit`, {
    method: 'POST',
    body: { version },
  })
}

export function withdrawDoctorArticle(articleId, version) {
  return mutateWithCsrf(`/api/doctors/me/articles/${encodeURIComponent(articleId)}/withdraw`, {
    method: 'POST',
    body: { version },
  })
}

export function getDoctorArticleCoverUrl(articleId, version) {
  const base = `/api/doctors/me/articles/${encodeURIComponent(articleId)}/cover`
  if (version === undefined || version === null || version === '') return base
  return `${base}?v=${encodeURIComponent(version)}`
}

export async function uploadDoctorArticleCover(articleId, { file, version, coverImageAlt } = {}) {
  const formData = new FormData()
  formData.append('cover', file)
  formData.append('version', String(version))
  if (coverImageAlt !== undefined && coverImageAlt !== null && String(coverImageAlt).trim() !== '') {
    formData.append('coverImageAlt', String(coverImageAlt).trim())
  }

  const { csrfToken } = await requestJson('/api/auth/csrf')
  return requestJson(`/api/doctors/me/articles/${encodeURIComponent(articleId)}/cover`, {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfToken },
    body: formData,
  })
}

export function removeDoctorArticleCover(articleId, version) {
  return mutateWithCsrf(`/api/doctors/me/articles/${encodeURIComponent(articleId)}/cover`, {
    method: 'DELETE',
    body: { version },
  })
}

export function listAdminArticles({ status, editedAfterPublish, limit, offset, signal } = {}) {
  const query = buildQueryString({
    status,
    editedAfterPublish: typeof editedAfterPublish === 'boolean' ? String(editedAfterPublish) : editedAfterPublish,
    limit,
    offset,
  })
  return requestJson(`/api/admin/articles${query}`, { signal })
}

export function getAdminArticle(articleId, signal) {
  return requestJson(`/api/admin/articles/${encodeURIComponent(articleId)}`, { signal })
}

export function approveAdminArticle(articleId, version) {
  return mutateWithCsrf(`/api/admin/articles/${encodeURIComponent(articleId)}/approve`, {
    method: 'POST',
    body: { version },
  })
}

export function rejectAdminArticle(articleId, { version, reason }) {
  return mutateWithCsrf(`/api/admin/articles/${encodeURIComponent(articleId)}/reject`, {
    method: 'POST',
    body: { version, reason },
  })
}

export function archiveAdminArticle(articleId, { version, reason }) {
  return mutateWithCsrf(`/api/admin/articles/${encodeURIComponent(articleId)}/archive`, {
    method: 'POST',
    body: { version, reason },
  })
}

export function listAdminArticleRevisions(articleId, signal) {
  return requestJson(`/api/admin/articles/${encodeURIComponent(articleId)}/revisions`, { signal })
}

export function listAdminArticleModerationEvents(articleId, signal) {
  return requestJson(`/api/admin/articles/${encodeURIComponent(articleId)}/moderation-events`, { signal })
}
