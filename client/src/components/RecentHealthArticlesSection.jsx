import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLanguage } from '../hooks/useLanguage.js'
import { listPublicArticles } from '../lib/articleApi.js'
import { PublicArticleCard } from './PublicArticleCard.jsx'

export function RecentHealthArticlesSection() {
  const { language: interfaceLanguage, t } = useLanguage()
  const [reloadToken, setReloadToken] = useState(0)
  const [articlesState, setArticlesState] = useState({ token: -1, items: [], error: null })

  const isMountedRef = useRef(true)
  const activeRequestIdRef = useRef(0)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const targetToken = reloadToken

    listPublicArticles({ limit: 3, offset: 0, signal: controller.signal })
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setArticlesState({
          token: targetToken,
          items: (data.items ?? []).slice(0, 3),
          error: null,
        })
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setArticlesState({
          token: targetToken,
          items: [],
          error: err,
        })
      })

    return () => controller.abort()
  }, [reloadToken])

  const loading = articlesState.token !== reloadToken
  const error = articlesState.token === reloadToken ? articlesState.error : null
  const articles = articlesState.token === reloadToken ? articlesState.items : []

  return (
    <section
      aria-labelledby="recent-health-articles-heading"
      className="bg-[#f8f6f1] border-t border-[#d9d1c5]/70"
      id="health-articles"
    >
      <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 sm:py-24 lg:px-10 lg:py-28">
        <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
          <div className="max-w-2xl">
            <p className="editorial-eyebrow">{t('healthHub.eyebrow')}</p>
            <h2 className="editorial-heading mt-4" id="recent-health-articles-heading">
              {t('healthHub.recentTitle')}
            </h2>
            <p className="mt-4 max-w-xl leading-7 text-[#53616D]">{t('healthHub.copy')}</p>
          </div>

          <Link
            className="arrow-link group w-fit focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
            to="/health-hub"
          >
            {t('healthHub.viewAllArticles')} <span className="arrow-link__icon" aria-hidden="true">→</span>
          </Link>
        </div>

        <div
          className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950"
          role="note"
        >
          <strong className="font-semibold">{t('healthHub.disclaimerLabel')} </strong>
          {t('healthHub.disclaimerCopy')}
        </div>

        {loading && (
          <div
            className="mt-8 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center text-sm font-medium text-slate-600"
            role="status"
          >
            {t('healthHub.loading')}
          </div>
        )}

        {!loading && error && (
          <div className="mt-8 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950" role="alert">
            <h3 className="text-base font-semibold">{t('healthHub.loadErrorTitle')}</h3>
            <p className="mt-1.5 text-sm text-rose-900">{t('healthHub.loadErrorCopy')}</p>
            <button
              className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
              onClick={() => setReloadToken(token => token + 1)}
              type="button"
            >
              {t('common.tryAgain')}
            </button>
          </div>
        )}

        {!loading && !error && articles.length === 0 && (
          <div className="mt-8 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center text-sm text-slate-600">
            {t('healthHub.emptyUnfilteredCopy')}
          </div>
        )}

        {!loading && !error && articles.length > 0 && (
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {articles.map(article => (
              <PublicArticleCard
                article={article}
                headingLevel={3}
                interfaceLanguage={interfaceLanguage}
                key={article.id}
                returnTo="/health-hub"
                t={t}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
