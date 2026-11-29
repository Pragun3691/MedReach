// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { InformationPage } from './InformationPage.jsx'
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

it.each(['about', 'privacy', 'terms'])('provides the linked %s information in English and Hindi', async section => {
  const host = document.createElement('div'); document.body.append(host)
  for (const language of ['en', 'hi']) {
    localStorage.setItem('medreach.language', language)
    const root = createRoot(host)
    await act(async () => root.render(<LanguageProvider><MemoryRouter><InformationPage section={section} /></MemoryRouter></LanguageProvider>))
    expect(host.querySelector('h1').textContent.length).toBeGreaterThan(5)
    expect(host.querySelectorAll('p')).toHaveLength(2)
    expect(host.querySelector('a').getAttribute('href')).toBe('/')
    expect(document.documentElement.lang).toBe(language === 'hi' ? 'hi-IN' : 'en-IN')
    await act(async () => root.unmount())
  }
  localStorage.clear(); host.remove()
})
