export const MAX_COVER_IMAGE_BYTES = 2 * 1024 * 1024
export const MAX_COVER_ALT_LENGTH = 200
export const ALLOWED_COVER_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export function unicodeLength(value) {
  return [...value].length
}

export function hasNoControlCharacters(value) {
  return !/\p{Cc}/u.test(value)
}

export function hasNoDisallowedMultilineControlCharacters(value) {
  return [...value].every(
    character => !/\p{Cc}/u.test(character) || character === '\n' || character === '\r' || character === '\t',
  )
}

export function validateCoverImageFile(file) {
  if (!file) {
    return { error: 'Select an image file first.', isValid: false }
  }
  if (file.size <= 0) {
    return { error: 'Cover image file cannot be empty.', isValid: false }
  }
  if (file.size > MAX_COVER_IMAGE_BYTES) {
    return { error: 'Cover image must be 2 MiB or smaller.', isValid: false }
  }
  if (!ALLOWED_COVER_IMAGE_MIMES.has(file.type)) {
    return { error: 'Cover image must be a JPEG, PNG, or WebP file.', isValid: false }
  }
  return { error: null, isValid: true }
}

export function validateCoverImageAlt(value) {
  const trimmed = (value ?? '').trim()
  if (trimmed === '') {
    return { error: null, trimmed: null, isValid: true }
  }
  if (unicodeLength(trimmed) > MAX_COVER_ALT_LENGTH) {
    return { error: 'Image alternative text must be 200 characters or fewer.', trimmed, isValid: false }
  }
  if (!hasNoControlCharacters(trimmed)) {
    return { error: 'Control characters are not allowed in image alternative text.', trimmed, isValid: false }
  }
  return { error: null, trimmed, isValid: true }
}

export function validateArticleDraft({ language, title, summary, bodyMarkdown, coverImageAlt }) {
  const errors = {}
  const trimmedTitle = (title ?? '').trim()
  const trimmedSummary = (summary ?? '').trim()
  const rawBody = bodyMarkdown ?? ''

  if (language !== 'en' && language !== 'hi') {
    errors.language = 'Select English or Hindi.'
  }

  if (unicodeLength(trimmedTitle) > 180) {
    errors.title = 'Title must be 180 characters or fewer.'
  } else if (!hasNoControlCharacters(trimmedTitle)) {
    errors.title = 'Control characters are not allowed in the title.'
  }

  if (unicodeLength(trimmedSummary) > 400) {
    errors.summary = 'Summary must be 400 characters or fewer.'
  } else if (!hasNoControlCharacters(trimmedSummary)) {
    errors.summary = 'Control characters are not allowed in the summary.'
  }

  if (unicodeLength(rawBody) > 50000) {
    errors.bodyMarkdown = 'Body must be 50,000 characters or fewer.'
  } else if (!hasNoDisallowedMultilineControlCharacters(rawBody)) {
    errors.bodyMarkdown = 'Unsupported control characters are not allowed in the body.'
  }

  const altValidation = validateCoverImageAlt(coverImageAlt)
  if (!altValidation.isValid) {
    errors.coverImageAlt = altValidation.error
  }

  return { errors, isValid: Object.keys(errors).length === 0 }
}

export function validateArticleComplete({ categoryId, language, title, summary, bodyMarkdown, coverImageAlt }) {
  const { errors } = validateArticleDraft({ language, title, summary, bodyMarkdown, coverImageAlt })
  const numericCategoryId = categoryId === null || categoryId === '' || categoryId === undefined ? null : Number(categoryId)
  const trimmedTitle = (title ?? '').trim()
  const rawBody = bodyMarkdown ?? ''

  if (!Number.isSafeInteger(numericCategoryId) || numericCategoryId <= 0) {
    errors.categoryId = 'Select a category before submitting or publishing.'
  }

  if (!errors.title && unicodeLength(trimmedTitle) < 5) {
    errors.title = 'Title must be at least 5 characters.'
  }

  if (!errors.bodyMarkdown && unicodeLength(rawBody.trim()) < 50) {
    errors.bodyMarkdown = 'Body must be at least 50 characters after trimming leading and trailing whitespace.'
  }

  return { errors, isValid: Object.keys(errors).length === 0 }
}

export function toFormSnapshot(article) {
  if (!article) {
    return {
      categoryId: '',
      language: 'en',
      title: '',
      summary: '',
      bodyMarkdown: '',
      coverImageAlt: '',
    }
  }

  return {
    categoryId: article.category?.id ? String(article.category.id) : '',
    language: article.language ?? 'en',
    title: article.title ?? '',
    summary: article.summary ?? '',
    bodyMarkdown: article.bodyMarkdown ?? '',
    coverImageAlt: article.coverImageAlt ?? '',
  }
}

export function hasUnsavedArticleChanges(form, baselineArticle) {
  const base = toFormSnapshot(baselineArticle)
  return (
    form.categoryId !== base.categoryId
    || form.language !== base.language
    || form.title.trim() !== base.title.trim()
    || form.summary.trim() !== base.summary.trim()
    || form.bodyMarkdown !== base.bodyMarkdown
    || (Boolean(baselineArticle?.hasCoverImage) && (form.coverImageAlt ?? '').trim() !== (base.coverImageAlt ?? '').trim())
  )
}

export function buildCreateDraftPayload(form) {
  return {
    categoryId: form.categoryId ? Number(form.categoryId) : null,
    language: form.language,
    title: form.title.trim(),
    summary: form.summary.trim(),
    bodyMarkdown: form.bodyMarkdown,
  }
}

export function buildPatchArticlePayload(form, baselineArticle) {
  const base = toFormSnapshot(baselineArticle)
  const patch = {}

  if (form.categoryId !== base.categoryId) {
    patch.categoryId = form.categoryId ? Number(form.categoryId) : null
  }
  if (form.language !== base.language) {
    patch.language = form.language
  }
  if (form.title.trim() !== base.title.trim()) {
    patch.title = form.title.trim()
  }
  if (form.summary.trim() !== base.summary.trim()) {
    patch.summary = form.summary.trim()
  }
  if (form.bodyMarkdown !== base.bodyMarkdown) {
    patch.bodyMarkdown = form.bodyMarkdown
  }
  if (baselineArticle?.hasCoverImage && (form.coverImageAlt ?? '').trim() !== (base.coverImageAlt ?? '').trim()) {
    const trimmedAlt = (form.coverImageAlt ?? '').trim()
    patch.coverImageAlt = trimmedAlt === '' ? null : trimmedAlt
  }

  if (Object.keys(patch).length === 0) {
    return null
  }

  return {
    version: baselineArticle.version,
    ...patch,
  }
}

export function validateModerationReason(reason) {
  const trimmed = (reason ?? '').trim()
  if (unicodeLength(trimmed) < 1) {
    return { error: 'Enter a reason before confirming.', trimmed, isValid: false }
  }
  if (unicodeLength(trimmed) > 2000) {
    return { error: 'Reason must be 2,000 characters or fewer.', trimmed, isValid: false }
  }
  if (!hasNoDisallowedMultilineControlCharacters(trimmed)) {
    return { error: 'Unsupported control characters are not allowed in the reason.', trimmed, isValid: false }
  }
  return { error: null, trimmed, isValid: true }
}
