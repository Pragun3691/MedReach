const CATEGORY_VISUALS = {
  'general-health': {
    bgClass: 'bg-[#e6efe9]',
    accentClass: 'text-[#1c5c4e]',
  },
  'nutrition-fitness': {
    bgClass: 'bg-[#efe9dd]',
    accentClass: 'text-[#6c4f1d]',
  },
  diabetes: {
    bgClass: 'bg-[#e8edf5]',
    accentClass: 'text-[#173960]',
  },
  'heart-health': {
    bgClass: 'bg-[#f4e7e7]',
    accentClass: 'text-[#7c2d2d]',
  },
  'mental-health': {
    bgClass: 'bg-[#ebe8f3]',
    accentClass: 'text-[#43336e]',
  },
  'womens-health': {
    bgClass: 'bg-[#f3e9ef]',
    accentClass: 'text-[#6b2d52]',
  },
  'child-health': {
    bgClass: 'bg-[#e5f0f3]',
    accentClass: 'text-[#1d5466]',
  },
  'skin-hair': {
    bgClass: 'bg-[#f2ece4]',
    accentClass: 'text-[#5e462d]',
  },
  'preventive-care': {
    bgClass: 'bg-[#e7f0ea]',
    accentClass: 'text-[#21593f]',
  },
  other: {
    bgClass: 'bg-[#eceae4]',
    accentClass: 'text-[#3f4a56]',
  },
}

function formatPublishedDate(value, interfaceLanguage) {
  if (!value) return null
  const locale = interfaceLanguage === 'hi' ? 'hi-IN' : 'en-IN'
  return new Date(value).toLocaleDateString(locale, {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function PublicArticleCard({ article, interfaceLanguage, t }) {
  const categorySlug = article.category?.slug ?? 'other'
  const visual = CATEGORY_VISUALS[categorySlug] ?? CATEGORY_VISUALS.other
  const categoryLabel = article.category
    ? (interfaceLanguage === 'hi' ? article.category.nameHi : article.category.nameEn)
    : t('healthHub.uncategorized')
  const articleLanguageLabel = article.language === 'hi'
    ? t('healthHub.articleLanguageHi')
    : t('healthHub.articleLanguageEn')
  const publishedDate = formatPublishedDate(article.publishedAt, interfaceLanguage)
  const authorName = article.author?.fullName || t('healthHub.verifiedDoctor')
  const qualification = article.author?.qualification?.trim() || ''
  const contentLang = article.language === 'hi' ? 'hi' : 'en'

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl border border-[#d9d1c5] bg-white shadow-xs transition-shadow hover:shadow-md">
      <div
        aria-hidden="true"
        className={`flex h-24 items-end justify-between border-b border-[#d9d1c5]/70 px-5 py-3 ${visual.bgClass}`}
      >
        <span className={`text-xs font-semibold uppercase tracking-[0.14em] ${visual.accentClass}`}>
          {categoryLabel}
        </span>
        <svg
          className={`size-8 opacity-45 ${visual.accentClass}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          viewBox="0 0 24 24"
        >
          <path d="M6 4h9l3 3v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M9 11h6M9 15h4" strokeLinecap="round" />
        </svg>
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-[#e4efe9] px-2.5 py-0.5 font-semibold text-[#174e43]">
            {categoryLabel}
          </span>
          <span className="rounded-full bg-[#f8f6f1] px-2.5 py-0.5 font-medium text-slate-700 ring-1 ring-inset ring-[#d9d1c5]">
            {articleLanguageLabel}
          </span>
        </div>

        <h2 className="mt-3 break-words text-lg font-semibold leading-snug tracking-tight text-[#0f2747]" lang={contentLang}>
          {article.title}
        </h2>

        {article.summary && (
          <p className="mt-2 flex-1 break-words text-sm leading-6 text-slate-600" lang={contentLang}>
            {article.summary}
          </p>
        )}

        <div className="mt-5 border-t border-slate-200/80 pt-3.5 text-xs text-slate-600">
          <p className="break-words font-semibold text-slate-900">
            {authorName}
            {qualification ? ` · ${qualification}` : ''}
          </p>
          {publishedDate && (
            <p className="mt-1 text-slate-500">
              {t('healthHub.publishedOn', { date: publishedDate })}
            </p>
          )}
        </div>
      </div>
    </article>
  )
}
