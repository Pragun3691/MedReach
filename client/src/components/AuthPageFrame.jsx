import { PublicFooter } from './PublicFooter.jsx'
import { PublicHeader } from './PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'

export function AuthPageFrame({ eyebrow, title, description, children, aside, sidebar, variant }) {
  const { language, t } = useLanguage()

  if (variant === 'editorial' || variant === 'professional') {
    const resolvedSidebar = sidebar ?? {
      eyebrow: t('auth.visualEyebrow'),
      title: t('auth.visualTitle'),
      copy: t('auth.visualCopy'),
      items: [],
      lang: language,
    }

    return (
      <div className="auth-page flex min-h-screen flex-col bg-[#F5F0E7] text-[#0F2747]">
        <PublicHeader editorial />
        <main className="mx-auto grid w-full max-w-5xl flex-1 items-start gap-6 px-4 py-6 sm:px-6 sm:py-8 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-8 lg:px-8 lg:py-10">
          <aside
            aria-labelledby="auth-sidebar-heading"
            className="order-2 rounded-2xl border border-[#D9D1C5] bg-white p-5 shadow-xs lg:order-1 lg:sticky lg:top-24"
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">
              {resolvedSidebar.eyebrow}
            </p>
            <h2 className="mt-1.5 text-lg font-semibold leading-snug text-[#0F2747]" id="auth-sidebar-heading">
              {resolvedSidebar.title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#43545F]">
              {resolvedSidebar.copy}
            </p>
            {Array.isArray(resolvedSidebar.items) && resolvedSidebar.items.length > 0 && (
              <ul className="mt-4 space-y-2 border-t border-[#EAE5DA] pt-4 text-xs leading-relaxed text-[#43545F]">
                {resolvedSidebar.items.map(item => (
                  <li className="flex items-start gap-2" key={item}>
                    <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2C7A68]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </aside>
          <div className="order-1 min-w-0 lg:order-2">{children}</div>
        </main>
        <PublicFooter />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#F5F0E7] text-[#0F2747]">
      <PublicHeader editorial />
      <main className="mx-auto grid max-w-6xl items-start gap-8 px-5 py-10 sm:px-8 sm:py-12 lg:grid-cols-[minmax(0,1fr)_minmax(420px,0.9fr)] lg:px-10">
        <section className="max-w-xl lg:sticky lg:top-24">
          <p className="text-sm font-semibold text-[#2C7A68]">{eyebrow}</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#0F2747] sm:text-3xl">{title}</h1>
          <p className="mt-3 max-w-lg text-sm leading-6 text-[#43545F]">{description}</p>
          {aside}
        </section>
        {children}
      </main>
      <PublicFooter />
    </div>
  )
}
