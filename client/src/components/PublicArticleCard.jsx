import { Link } from 'react-router-dom'
import { getPublicArticleCoverUrl } from '../lib/articleApi.js'
import { formatArticleIstDate, getCategoryVisual } from '../lib/articlePresentation.js'
import { ArticleCoverImage } from './ArticleCoverImage.jsx'

export function PublicArticleCard({ article, headingLevel = 2, interfaceLanguage, returnTo = '/health-hub', t }) {
  const HeadingTag = headingLevel === 3 ? 'h3' : 'h2'
  const visual = getCategoryVisual(article.category?.slug)
  const categoryLabel = article.category
    ? (interfaceLanguage === 'hi' ? article.category.nameHi : article.category.nameEn)
    : t('healthHub.uncategorized')
  const articleLanguageLabel = article.language === 'hi'
    ? t('healthHub.articleLanguageHi')
    : t('healthHub.articleLanguageEn')
  const publishedDate = formatArticleIstDate(article.publishedAt, interfaceLanguage)
  const authorName = article.author?.fullName || t('healthHub.verifiedDoctor')
  const qualification = article.author?.qualification?.trim() || ''
  const contentLang = article.language === 'hi' ? 'hi' : 'en'
  const detailPath = `/health-hub/${article.id}`

  const placeholder = (
    <div
      aria-hidden="true"
      className={`flex ${article.hasCoverImage ? 'h-44' : 'h-24'} items-end justify-between border-b border-[#d9d1c5]/70 px-5 py-3 ${visual.bgClass}`}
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
  )

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl border border-[#d9d1c5] bg-white shadow-xs transition-shadow hover:shadow-md">
      <ArticleCoverImage
        alt={article.coverImageAlt || article.title}
        containerClassName="h-44 w-full overflow-hidden border-b border-[#d9d1c5]/70 bg-[#f8f6f1]"
        fallback={placeholder}
        hasCoverImage={Boolean(article.hasCoverImage)}
        imageKey={`public-card:${article.id}:${article.updatedAt ?? ''}`}
        lazy
        src={article.hasCoverImage ? getPublicArticleCoverUrl(article.id) : null}
        testId="public-card-cover-image"
      />

      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-[#e4efe9] px-2.5 py-0.5 font-semibold text-[#174e43]">
            {categoryLabel}
          </span>
          <span className="rounded-full bg-[#f8f6f1] px-2.5 py-0.5 font-medium text-slate-700 ring-1 ring-inset ring-[#d9d1c5]">
            {articleLanguageLabel}
          </span>
          {article.author?.isDemoAuthor && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-950 ring-1 ring-inset ring-amber-300">
              {t('healthHub.demoGuideBadge')}
            </span>
          )}
        </div>

        <HeadingTag className="mt-3 break-words text-lg font-semibold leading-snug tracking-tight text-[#0f2747]" lang={contentLang}>
          <Link
            className="hover:text-[#2c7a68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
            state={{ returnTo }}
            to={detailPath}
          >
            {article.title}
          </Link>
        </HeadingTag>

        {article.summary && (
          <p className="mt-2 flex-1 break-words text-sm leading-6 text-slate-600" lang={contentLang}>
            {article.summary}
          </p>
        )}

        <div className="mt-5 flex items-end justify-between gap-3 border-t border-slate-200/80 pt-3.5 text-xs text-slate-600">
          <div className="min-w-0">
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
          <Link
            aria-label={`${t('healthHub.readArticle')}: ${article.title}`}
            className="shrink-0 font-semibold text-[#0f2747] hover:text-[#2c7a68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
            state={{ returnTo }}
            to={detailPath}
          >
            {t('healthHub.readArticle')} <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    </article>
  )
}
