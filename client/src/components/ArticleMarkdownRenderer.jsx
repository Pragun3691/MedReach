import Markdown from 'react-markdown'

const ALLOWED_ELEMENTS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'strong',
  'em',
  'ul',
  'ol',
  'li',
  'blockquote',
  'code',
  'pre',
  'hr',
  'a',
  'br',
]

function sanitizeMarkdownLinkUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.startsWith('//')) return null
  // Reject control characters (e.g. java\tscript:) and backslashes.
  if (/\p{Cc}/u.test(trimmed) || trimmed.includes('\\')) return null
  // Require explicit http:// or https:// followed by a non-slash authority start.
  if (!/^https?:\/\/[^/]/i.test(trimmed)) return null

  try {
    const parsed = new URL(trimmed)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return null
    }
    return parsed.href
  } catch {
    return null
  }
}

const markdownComponents = {
  h1: ({ children }) => (
    <h1 className="mt-6 mb-3 text-2xl font-bold tracking-tight text-[#0f2747] first:mt-0 sm:text-3xl">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-6 mb-2.5 text-xl font-semibold tracking-tight text-[#0f2747] first:mt-0 sm:text-2xl">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-5 mb-2 text-lg font-semibold text-[#0f2747] first:mt-0">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-4 mb-2 text-base font-semibold text-[#0f2747] first:mt-0">
      {children}
    </h4>
  ),
  h5: ({ children }) => (
    <h5 className="mt-4 mb-1.5 text-sm font-semibold text-[#0f2747] first:mt-0">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600 first:mt-0">
      {children}
    </h6>
  ),
  p: ({ children }) => (
    <p className="my-3 leading-7 text-slate-700 first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-slate-900">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  ul: ({ children }) => (
    <ul className="my-3 list-disc space-y-1.5 pl-6 text-slate-700">{children}</ul>
  ),
  ol: ({ start, children }) => (
    <ol
      className="my-3 list-decimal space-y-1.5 pl-6 text-slate-700"
      start={Number.isSafeInteger(start) && start >= 0 ? start : undefined}
    >
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-7">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-4 border-[#2c7a68] bg-[#f8f6f1] px-4 py-2.5 text-slate-700 italic">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => (
    <pre className="my-4 max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-4 text-sm leading-6 text-slate-100">
      {children}
    </pre>
  ),
  code: ({ children }) => (
    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.9em] text-slate-800 in-[pre]:bg-transparent in-[pre]:p-0 in-[pre]:text-inherit">
      {children}
    </code>
  ),
  hr: () => <hr className="my-6 border-slate-200" />,
  a: ({ href, title, children }) => {
    const safeHref = sanitizeMarkdownLinkUrl(href)
    if (!safeHref) {
      return <span className="text-slate-700">{children}</span>
    }
    return (
      <a
        className="font-medium text-[#2c7a68] underline underline-offset-2 break-all hover:text-[#0f2747]"
        href={safeHref}
        rel="noopener noreferrer"
        target="_blank"
        title={typeof title === 'string' ? title : undefined}
      >
        {children}
      </a>
    )
  },
}

export function ArticleMarkdownRenderer({ markdown = '', className = '' }) {
  if (typeof markdown !== 'string' || markdown.trim() === '') {
    return null
  }

  return (
    <div className={`min-w-0 max-w-none break-words text-base text-slate-700 ${className}`.trim()}>
      <Markdown
        allowedElements={ALLOWED_ELEMENTS}
        components={markdownComponents}
        urlTransform={url => sanitizeMarkdownLinkUrl(url) ?? ''}
      >
        {markdown}
      </Markdown>
    </div>
  )
}
