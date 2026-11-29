import { useId, useState } from 'react'
import { formatArticleIstDate } from '../lib/articlePresentation.js'
import { formatNewsCategoryLabel, safeExternalNewsUrl } from '../lib/newsApi.js'
import { formatConciseNewsHeadline, selectNewsPhoto } from '../lib/newsIllustrations.js'
import { MedicalNewsIllustration } from './MedicalNewsIllustration.jsx'

function HeadlineWithExpand({ className, contentLang, t, title }) {
  const [expanded, setExpanded] = useState(false)
  const fullTitleId = useId()
  const { displayTitle, fullTitle, isShortened } = formatConciseNewsHeadline(title)

  return (
    <div>
      <h3 className={className} lang={contentLang}>
        {displayTitle}
      </h3>
      {isShortened && (
        <div className="mt-1">
          <button
            aria-controls={fullTitleId}
            aria-expanded={expanded}
            className="text-xs font-medium text-[#2c7a68] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
            onClick={() => setExpanded(prev => !prev)}
            type="button"
          >
            {expanded ? t('medicalNews.hideFullHeadline') : t('medicalNews.showFullHeadline')}
          </button>
          {expanded && (
            <p
              className="mt-1.5 rounded-md border border-[#d9d1c5]/80 bg-[#f8f6f1] px-2.5 py-1.5 text-xs leading-5 text-slate-700"
              id={fullTitleId}
              lang={contentLang}
            >
              {fullTitle}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export function MedicalNewsCard({ interfaceLanguage, item, t, variant = 'grid', variantIndex = 0 }) {
  const categoryLabel = formatNewsCategoryLabel(item.category, t)
  const publishedDate = formatArticleIstDate(item.publishedAt, interfaceLanguage)
  const safeUrl = safeExternalNewsUrl(item.canonicalUrl)
  const summary = typeof item.summary === 'string' ? item.summary.trim() : ''
  const contentLang = item.language === 'hi' ? 'hi' : 'en'
  const sourceLabel = item.source?.attributionLabel || item.source?.name || ''
  const { src: photoSrc, theme } = selectNewsPhoto({ category: item.category, title: item.title }, variantIndex)

  if (variant === 'lead') {
    return (
      <article className="flex h-full flex-col overflow-hidden rounded-xl border border-[#d9d1c5] bg-white">
        <div className="aspect-[16/9] w-full overflow-hidden border-b border-[#d9d1c5]/80 bg-[#f8f6f1]">
          <MedicalNewsIllustration
            alt=""
            className="h-full w-full object-cover"
            lazy={false}
            src={photoSrc}
            theme={theme}
          />
        </div>

        <div className="flex flex-1 flex-col p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md bg-[#e4efe9] px-2.5 py-0.5 font-semibold text-[#174e43]">
              {categoryLabel}
            </span>
            {publishedDate && (
              <span className="font-medium uppercase tracking-wide text-slate-500">
                {publishedDate}
              </span>
            )}
          </div>

          <HeadlineWithExpand
            className="mt-3 break-words text-xl font-semibold leading-snug tracking-tight text-[#0f2747] sm:text-2xl"
            contentLang={contentLang}
            t={t}
            title={item.title}
          />

          {summary && (
            <p className="mt-2.5 break-words text-sm leading-6 text-slate-600" lang={contentLang}>
              {summary}
            </p>
          )}

          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-4 text-xs text-slate-600">
            {sourceLabel && (
              <span className="font-semibold text-slate-900">{sourceLabel}</span>
            )}

            {safeUrl && (
              <a
                aria-label={`${t('medicalNews.openSource')}: ${item.title}`}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#0f2747] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                href={safeUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                <span>{t('medicalNews.openSource')}</span>
                <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>
        </div>
      </article>
    )
  }

  if (variant === 'compact') {
    return (
      <article className="flex items-start gap-3.5 py-3.5 first:pt-0 last:pb-0">
        <div className="aspect-[3/2] w-20 shrink-0 overflow-hidden rounded-lg border border-[#d9d1c5]/80 bg-[#f8f6f1] sm:w-24">
          <MedicalNewsIllustration
            alt=""
            className="h-full w-full object-cover"
            lazy={false}
            src={photoSrc}
            theme={theme}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#2c7a68]">
            <span>{categoryLabel}</span>
            {publishedDate && (
              <span className="font-medium text-slate-500">· {publishedDate}</span>
            )}
          </div>

          <HeadlineWithExpand
            className="mt-1 break-words text-sm font-semibold leading-snug text-[#0f2747]"
            contentLang={contentLang}
            t={t}
            title={item.title}
          />

          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="truncate font-medium text-slate-700">
              {sourceLabel}
            </span>
            {safeUrl && (
              <a
                aria-label={`${t('medicalNews.openSource')}: ${item.title}`}
                className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#0f2747] hover:text-[#2c7a68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                href={safeUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                <span>{t('medicalNews.openSource')}</span>
                <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>
        </div>
      </article>
    )
  }

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-[#d9d1c5] bg-white transition-colors hover:border-[#0f2747]/40">
      <div className="aspect-[16/9] w-full overflow-hidden border-b border-[#d9d1c5]/80 bg-[#f8f6f1]">
        <MedicalNewsIllustration
          alt=""
          className="h-full w-full object-cover"
          lazy
          src={photoSrc}
          theme={theme}
        />
      </div>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-md bg-[#e4efe9] px-2 py-0.5 font-semibold text-[#174e43]">
            {categoryLabel}
          </span>
          {publishedDate && (
            <span className="font-medium uppercase tracking-wide text-slate-500">
              {publishedDate}
            </span>
          )}
        </div>

        <HeadlineWithExpand
          className="mt-2.5 break-words text-[17px] font-semibold leading-snug tracking-tight text-[#0f2747]"
          contentLang={contentLang}
          t={t}
          title={item.title}
        />

        {summary && (
          <p className="mt-2 line-clamp-2 break-words text-sm leading-5 text-slate-600" lang={contentLang}>
            {summary}
          </p>
        )}

        <div className="mt-auto flex items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
          {sourceLabel && (
            <span className="truncate font-semibold text-slate-800">{sourceLabel}</span>
          )}

          {safeUrl && (
            <a
              aria-label={`${t('medicalNews.openSource')}: ${item.title}`}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 font-semibold text-[#0f2747] hover:text-[#2c7a68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
              href={safeUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              <span>{t('medicalNews.openSource')}</span>
              <span aria-hidden="true">↗</span>
            </a>
          )}
        </div>
      </div>
    </article>
  )
}
