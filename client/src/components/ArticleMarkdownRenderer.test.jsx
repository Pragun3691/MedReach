// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { ArticleMarkdownRenderer } from './ArticleMarkdownRenderer.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

async function renderMarkdown(markdown) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(<ArticleMarkdownRenderer markdown={markdown} />)
  })
  return { host, root }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('ArticleMarkdownRenderer formatting', () => {
  it('renders empty, null, or whitespace-only markdown gracefully', async () => {
    for (const value of ['', '   \n\t  ', null, undefined]) {
      const { host, root } = await renderMarkdown(value)
      expect(host.innerHTML).toBe('')
      await act(async () => root.unmount())
    }
  })

  it('renders headings, paragraphs, emphasis, lists, blockquotes, hr, and code blocks', async () => {
    const sample = [
      '# Heart Health',
      '',
      'Stay **active** and *hydrated* with `water`.',
      '',
      '- Walk daily',
      '- Eat greens',
      '',
      '1. Morning check',
      '2. Evening walk',
      '',
      '> Consult your doctor.',
      '',
      '---',
      '',
      '```',
      'const dosageMg = 500',
      '```',
    ].join('\n')

    const { host, root } = await renderMarkdown(sample)
    expect(host.querySelector('h1')?.textContent).toBe('Heart Health')
    expect(host.querySelector('strong')?.textContent).toBe('active')
    expect(host.querySelector('em')?.textContent).toBe('hydrated')
    expect(host.querySelectorAll('ul > li')).toHaveLength(2)
    expect(host.querySelectorAll('ol > li')).toHaveLength(2)
    expect(host.querySelector('blockquote')?.textContent).toContain('Consult your doctor.')
    expect(host.querySelector('hr')).not.toBeNull()
    expect(host.querySelector('pre')?.className).toContain('overflow-x-auto')
    expect(host.querySelector('pre code')?.textContent).toContain('const dosageMg = 500')
    await act(async () => root.unmount())
  })

  it('renders valid HTTP and HTTPS links including uppercase schemes, queries, and fragments with safe attributes', async () => {
    const sample = [
      '[HTTP Guide](http://example.org/guide)',
      '[HTTPS Care](https://medreach.example/care?lang=en&page=2#summary)',
      '[Upper HTTPS](HTTPS://MEDREACH.EXAMPLE/Path?a=1#sec)',
    ].join(' | ')
    const { host, root } = await renderMarkdown(sample)
    const links = [...host.querySelectorAll('a')]
    expect(links).toHaveLength(3)
    expect(links[0].getAttribute('href')).toBe('http://example.org/guide')
    expect(links[1].getAttribute('href')).toBe('https://medreach.example/care?lang=en&page=2#summary')
    expect(links[2].getAttribute('href')).toBe('https://medreach.example/Path?a=1#sec')
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
    await act(async () => root.unmount())
  })

  it('preserves ordered list start attribute when beginning at 5', async () => {
    const sample = ['5. Fifth item', '6. Sixth item'].join('\n')
    const { host, root } = await renderMarkdown(sample)
    const list = host.querySelector('ol')
    expect(list).not.toBeNull()
    expect(list.getAttribute('start')).toBe('5')
    expect(host.querySelectorAll('ol > li')).toHaveLength(2)
    await act(async () => root.unmount())
  })

  it('renders Hindi and supplementary Unicode characters accurately', async () => {
    const sample = '## संतुलित आहार 🩺\n\nनियमित व्यायाम और **पौष्टिक भोजन** स्वास्थ्य के लिए आवश्यक हैं।'
    const { host, root } = await renderMarkdown(sample)
    expect(host.querySelector('h2')?.textContent).toBe('संतुलित आहार 🩺')
    expect(host.querySelector('strong')?.textContent).toBe('पौष्टिक भोजन')
    await act(async () => root.unmount())
  })
})

describe('ArticleMarkdownRenderer security', () => {
  it('blocks raw script, event-handler HTML, iframe, and svg elements', async () => {
    const malicious = [
      '<script>window.__xss = true</script>',
      '<div onclick="alert(1)">Click</div>',
      '<a href="https://example.com" onmouseover="alert(1)">Hover</a>',
      '<iframe src="https://evil.example/frame"></iframe>',
      '<svg onload="alert(1)"><circle /></svg>',
    ].join('\n\n')

    const { host, root } = await renderMarkdown(malicious)
    expect(host.querySelector('script')).toBeNull()
    expect(host.querySelector('iframe')).toBeNull()
    expect(host.querySelector('svg')).toBeNull()
    expect(host.querySelector('[onclick]')).toBeNull()
    expect(host.querySelector('[onmouseover]')).toBeNull()
    expect(host.querySelector('[onload]')).toBeNull()
    await act(async () => root.unmount())
  })

  it('renders unsafe, obfuscated, protocol-relative, and malformed link URLs as non-clickable text', async () => {
    const sample = [
      '[js](javascript:alert(1))',
      '[mixed](JaVaScRiPt:alert(1))',
      '[entity](&#106;avascript:alert(1))',
      '[whitespace](java&#x09;script:alert(1))',
      '[data](data:text/html,<script>alert(1)</script>)',
      '[vbs](vbscript:msgbox(1))',
      '[file](file:///etc/passwd)',
      '[proto](//evil.example/path)',
      '[relative](/doctor/articles)',
      '[noslash](https:example.com)',
      '[oneslash](https:/example.com)',
      '[threeslash](https:///example.com)',
      '[backslash-auth](https://evil.example\\path)',
      '[backslash-scheme](https:\\\\evil.example)',
      '[malformed](<https://[invalid>)',
    ].join(' | ')

    const { host, root } = await renderMarkdown(sample)
    expect(host.querySelectorAll('a')).toHaveLength(0)
    for (const label of [
      'js',
      'mixed',
      'entity',
      'whitespace',
      'data',
      'vbs',
      'file',
      'proto',
      'relative',
      'noslash',
      'oneslash',
      'threeslash',
      'backslash-auth',
      'backslash-scheme',
      'malformed',
    ]) {
      expect(host.textContent).toContain(label)
    }
    expect(host.textContent).not.toContain('https:example.com')
    await act(async () => root.unmount())
  })

  it('blocks inline Markdown images, reference-style images, and raw HTML images', async () => {
    const sample = [
      '![Inline tracker](https://evil.example/pixel.png)',
      '',
      '![Ref tracker][imgref]',
      '',
      '<img src="https://evil.example/raw.png" onerror="alert(1)" />',
      '',
      '[imgref]: https://evil.example/ref.png',
    ].join('\n')

    const { host, root } = await renderMarkdown(sample)
    expect(host.querySelectorAll('img')).toHaveLength(0)
    expect(host.querySelector('[onerror]')).toBeNull()
    await act(async () => root.unmount())
  })
})
