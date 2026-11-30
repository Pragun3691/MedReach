import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArticleCoverImage } from '../components/ArticleCoverImage.jsx'
import { ArticleMarkdownRenderer } from '../components/ArticleMarkdownRenderer.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { specializationDisplayName } from '../i18n/messages.js'
import { getPublicArticle, getPublicArticleCoverUrl } from '../lib/articleApi.js'
import { formatArticleIstDate, getCategoryVisual } from '../lib/articlePresentation.js'
import { safeInternalReturnTo } from '../lib/navigation.js'

function parsePositiveArticleId(rawId) {
  if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId)) return null
  const parsed = Number(rawId)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function resolveHealthHubReturnPath(rawReturnTo) {
  const safe = safeInternalReturnTo(rawReturnTo, '/health-hub')
  if (!/^\/health-hub\/?(?:\?.*)?$/.test(safe)) return '/health-hub'
  return safe.replace(/^\/health-hub\/(?=\?|$)/, '/health-hub')
}

function formatUpdatedDateIfDifferent(publishedAt, updatedAt, interfaceLanguage) {
  if (!publishedAt || !updatedAt) return null
  const pubMs = new Date(publishedAt).getTime()
  const updMs = new Date(updatedAt).getTime()
  if (!Number.isFinite(pubMs) || !Number.isFinite(updMs) || updMs <= pubMs) return null
  const publishedLabel = formatArticleIstDate(publishedAt, interfaceLanguage)
  const updatedLabel = formatArticleIstDate(updatedAt, interfaceLanguage)
  return updatedLabel && updatedLabel !== publishedLabel ? updatedLabel : null
}

export function PublicArticleDetailPage() {
  const { id } = useParams()
  const location = useLocation()
  const { language: interfaceLanguage, t } = useLanguage()

  const articleId = parsePositiveArticleId(id)
  const backToArticlesPath = resolveHealthHubReturnPath(location.state?.returnTo)

  const [prevLocationKey, setPrevLocationKey] = useState(location.key)
  const [visitCount, setVisitCount] = useState(0)
  if (prevLocationKey !== location.key) {
    setPrevLocationKey(location.key)
    setVisitCount(count => count + 1)
  }

  const [reloadToken, setReloadToken] = useState(0)
  const requestKey = articleId ? `${visitCount}\0${articleId}\0${reloadToken}` : null
  const [detailState, setDetailState] = useState({ key: null, article: null, error: null })

  const isMountedRef = useRef(true)
  const activeRequestIdRef = useRef(0)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!articleId) return undefined

    const controller = new AbortController()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const targetKey = requestKey

    getPublicArticle(articleId, controller.signal)
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setDetailState({ key: targetKey, article: data.article, error: null })
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setDetailState({ key: targetKey, article: null, error: err })
      })

    return () => controller.abort()
  }, [articleId, reloadToken, requestKey])

  const invalidId = articleId === null
  const loading = !invalidId && detailState.key !== requestKey
  const error = !invalidId && detailState.key === requestKey ? detailState.error : null
  const article = !invalidId && detailState.key === requestKey ? detailState.article : null
  const isNotFound = invalidId || error?.status === 404 || error?.code === 'ARTICLE_NOT_FOUND'

  const contentLang = article?.language === 'hi' ? 'hi' : 'en'
  const visual = getCategoryVisual(article?.category?.slug)
  const categoryLabel = article?.category
    ? (interfaceLanguage === 'hi' ? article.category.nameHi : article.category.nameEn)
    : t('healthHub.uncategorized')
  const articleLanguageLabel = article?.language === 'hi'
    ? t('healthHub.articleLanguageHi')
    : t('healthHub.articleLanguageEn')
  const publishedDate = formatArticleIstDate(article?.publishedAt, interfaceLanguage)
  const updatedDate = formatUpdatedDateIfDifferent(article?.publishedAt, article?.updatedAt, interfaceLanguage)
  const specializations = (article?.author?.specializations ?? [])
    .map(spec => specializationDisplayName(interfaceLanguage, spec.name))
    .filter(Boolean)

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f6f1] text-slate-900">
      <PublicHeader editorial />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <div>
          <Link
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg text-sm font-semibold text-[#0f2747] hover:text-[#2c7a68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
            to={backToArticlesPath}
          >
            <span aria-hidden="true">←</span>
            <span>{t('healthHub.backToArticles')}</span>
          </Link>
        </div>

        {loading && (
          <div
            className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center text-sm font-medium text-slate-600"
            role="status"
          >
            {t('healthHub.detailLoading')}
          </div>
        )}

        {!loading && (isNotFound || error) && (
          <section className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center shadow-xs" role="alert">
            <h1 className="text-2xl font-semibold text-[#0f2747]">
              {isNotFound ? t('healthHub.notFoundTitle') : t('healthHub.detailErrorTitle')}
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {isNotFound ? t('healthHub.notFoundCopy') : t('healthHub.loadErrorCopy')}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {!isNotFound && (
                <button
                  className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                  onClick={() => setReloadToken(token => token + 1)}
                  type="button"
                >
                  {t('common.tryAgain')}
                </button>
              )}
              <Link
                className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#d9d1c5] bg-[#f8f6f1] px-4 py-2 text-sm font-semibold text-[#0f2747] hover:border-[#0f2747]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                to={backToArticlesPath}
              >
                {t('healthHub.backToArticles')}
              </Link>
            </div>
          </section>
        )}

        {!loading && !isNotFound && !error && article && (
          <article className="mt-5 overflow-hidden rounded-2xl border border-[#d9d1c5] bg-white shadow-xs">
            <ArticleCoverImage
              alt={article.coverImageAlt || article.title}
              containerClassName="h-56 w-full overflow-hidden border-b border-[#d9d1c5]/70 bg-[#f8f6f1] sm:h-72"
              fallback={(
                <div
                  aria-hidden="true"
                  className={`flex h-28 items-end justify-between border-b border-[#d9d1c5]/70 px-6 py-4 sm:px-8 ${visual.bgClass}`}
                >
                  <span className={`text-xs font-semibold uppercase tracking-[0.14em] ${visual.accentClass}`}>
                    {categoryLabel}
                  </span>
                  <svg
                    className={`size-9 opacity-45 ${visual.accentClass}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    viewBox="0 0 24 24"
                  >
                    <path d="M6 4h9l3 3v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M9 11h6M9 15h4" strokeLinecap="round" />
                  </svg>
                </div>
              )}
              hasCoverImage={Boolean(article.hasCoverImage)}
              imageKey={`public-detail:${article.id}:${article.publishedRevisionNumber ?? ''}`}
              src={article.hasCoverImage ? getPublicArticleCoverUrl(article.id) : null}
              testId="public-detail-cover-image"
            />

            <div className="p-6 sm:p-8">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-[#e4efe9] px-3 py-1 font-semibold text-[#174e43]">
                  {categoryLabel}
                </span>
                <span className="rounded-full bg-[#f8f6f1] px-3 py-1 font-medium text-slate-700 ring-1 ring-inset ring-[#d9d1c5]">
                  {articleLanguageLabel}
                </span>
                {article.author?.isDemoAuthor && (
                  <span className="rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-950 ring-1 ring-inset ring-amber-300">
                    {t('healthHub.demoGuideBadge')}
                  </span>
                )}
              </div>

              <h1
                className="mt-4 break-words text-2xl font-semibold leading-tight tracking-tight text-[#0f2747] sm:text-4xl"
                lang={contentLang}
              >
                {article.title}
              </h1>

              {article.summary && (
                <p className="mt-3 break-words text-base leading-7 text-slate-600 sm:text-lg" lang={contentLang}>
                  {article.summary}
                </p>
              )}

              <div className="mt-6 flex flex-col gap-3 rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/60 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t('healthHub.writtenBy')}
                  </p>
                  <p className="mt-0.5 break-words font-semibold text-[#0f2747]">
                    {article.author?.id && !article.author?.isDemoAuthor ? (
                      <Link
                        className="underline decoration-[#2c7a68]/50 underline-offset-4 hover:text-[#2c7a68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                        to={`/doctors/${article.author.id}`}
                      >
                        {article.author.fullName || t('healthHub.verifiedDoctor')}
                      </Link>
                    ) : (
                      article.author?.fullName || t('healthHub.verifiedDoctor')
                    )}
                    {article.author?.qualification ? ` · ${article.author.qualification}` : ''}
                  </p>
                  {specializations.length > 0 && (
                    <p className="mt-0.5 break-words text-xs text-slate-600">
                      {specializations.join(' · ')}
                    </p>
                  )}
                </div>

                <div className="shrink-0 text-xs text-slate-600 sm:text-right">
                  {publishedDate && <p>{t('healthHub.publishedOn', { date: publishedDate })}</p>}
                  {updatedDate && <p className="mt-1">{t('healthHub.updatedOn', { date: updatedDate })}</p>}
                </div>
              </div>

              <div
                className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950"
                role="note"
              >
                <strong className="font-semibold">{t('healthHub.disclaimerLabel')} </strong>
                {t('healthHub.disclaimerCopy')}
              </div>

              <div
                className="mt-7 min-w-0 overflow-x-auto border-t border-slate-200 pt-6"
                data-testid="public-article-body"
                lang={contentLang}
              >
                <ArticleMarkdownRenderer markdown={article.bodyMarkdown} />
              </div>
            </div>
          </article>
        )}
      </main>

      <PublicFooter />
    </div>
  )
}
