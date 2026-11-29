import { describe, expect, it } from 'vitest'
import { getTrustedMedicalNewsSourceConfig } from '../src/config/medical-news-sources.js'
import {
  MAX_ITEMS_PER_REFRESH,
  MAX_RSS_BYTES,
  MAX_XML_DEPTH,
  MedicalNewsParseError,
  parseRss2Feed,
} from '../src/services/medical-news-parser.js'

const cdcNewsroom = getTrustedMedicalNewsSourceConfig('cdc-online-newsroom')

function wrapRss(itemsXml) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>CDC Online Newsroom</title>
    <link>https://www.cdc.gov/media/</link>
    ${itemsXml}
  </channel>
</rss>`
}

describe('medical news RSS 2.0 parser', () => {
  it('parses valid RSS 2.0 items, strips HTML from titles, leaves summary empty, and caps to newest 50 items', () => {
    const items = []
    for (let i = 1; i <= 60; i += 1) {
      const day = String((i % 28) + 1).padStart(2, '0')
      const month = i > 28 ? 'Nov' : 'Oct'
      items.push(`
        <item>
          <title><![CDATA[<b>Headline &amp; Update</b> #${i}]]></title>
          <link>https://tools.cdc.gov/api/embed/downloader/download.asp?m=132608&amp;c=${i}#frag</link>
          <guid isPermaLink="false">guid-${i}</guid>
          <description>External body text that must not be stored.</description>
          <pubDate>Tue, ${day} ${month} 2026 12:00:00 GMT</pubDate>
        </item>
      `)
    }

    const result = parseRss2Feed(wrapRss(items.join('\n')), cdcNewsroom)

    expect(result.totalParsedCount).toBe(60)
    expect(result.invalidItemCount).toBe(0)
    expect(result.items).toHaveLength(MAX_ITEMS_PER_REFRESH)
    expect(result.items[0].title).toBe('Headline & Update #55')
    expect(result.items[0].summary).toBe('')
    expect(result.items[0].canonicalUrl).toBe('https://tools.cdc.gov/api/embed/downloader/download.asp?m=132608&c=55')
    expect(result.items[0].canonicalUrl).not.toContain('#frag')
    expect(result.items[0].category).toBe('public-health')
    expect(result.items[0].language).toBe('en')
    expect(result.items[0].publishedAt.getTime()).toBeGreaterThanOrEqual(
      result.items[result.items.length - 1].publishedAt.getTime(),
    )
  })

  it('skips items with missing/invalid pubDate or unsafe URLs and falls back to canonicalUrl when guid is missing', () => {
    const xml = wrapRss(`
      <item>
        <title>Missing PubDate</title>
        <link>https://tools.cdc.gov/a.html</link>
      </item>
      <item>
        <title>Invalid PubDate</title>
        <link>https://tools.cdc.gov/b.html</link>
        <pubDate>not-a-date</pubDate>
      </item>
      <item>
        <title>Untrusted Host</title>
        <link>https://evil.example.com/phish</link>
        <pubDate>Tue, 17 Nov 2026 16:10:00 GMT</pubDate>
      </item>
      <item>
        <title>HTTP Protocol</title>
        <link>http://tools.cdc.gov/insecure</link>
        <pubDate>Tue, 17 Nov 2026 16:10:00 GMT</pubDate>
      </item>
      <item>
        <title>Credentials in URL</title>
        <link>https://user:pass@tools.cdc.gov/cred</link>
        <pubDate>Tue, 17 Nov 2026 16:10:00 GMT</pubDate>
      </item>
      <item>
        <title>Unexpected Port</title>
        <link>https://tools.cdc.gov:8443/port</link>
        <pubDate>Tue, 17 Nov 2026 16:10:00 GMT</pubDate>
      </item>
      <item>
        <title>Valid Without Guid</title>
        <link>https://www.cdc.gov/media/releases/2026/valid.html</link>
        <pubDate>Tue, 17 Nov 2026 16:10:00 GMT</pubDate>
      </item>
    `)

    const result = parseRss2Feed(xml, cdcNewsroom)
    expect(result.invalidItemCount).toBe(6)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].externalGuid).toBe('https://www.cdc.gov/media/releases/2026/valid.html')
  })

  it('deduplicates duplicate GUIDs and duplicate canonical URLs within the same feed', () => {
    const xml = wrapRss(`
      <item>
        <title>First</title>
        <link>https://tools.cdc.gov/item-1</link>
        <guid>dup-guid</guid>
        <pubDate>Tue, 17 Nov 2026 16:10:00 GMT</pubDate>
      </item>
      <item>
        <title>Second Same Guid</title>
        <link>https://tools.cdc.gov/item-2</link>
        <guid>dup-guid</guid>
        <pubDate>Tue, 17 Nov 2026 16:05:00 GMT</pubDate>
      </item>
      <item>
        <title>Third Same URL</title>
        <link>https://tools.cdc.gov/item-1</link>
        <guid>other-guid</guid>
        <pubDate>Tue, 17 Nov 2026 16:00:00 GMT</pubDate>
      </item>
    `)

    const result = parseRss2Feed(xml, cdcNewsroom)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].title).toBe('First')
  })

  it('rejects DTD/ENTITY declarations, excessive nesting depth, malformed XML, non-RSS2 feeds, and >5 MiB payloads', () => {
    expect(() => parseRss2Feed(
      '<!DOCTYPE rss [<!ENTITY xxe "boom">]><rss version="2.0"><channel></channel></rss>',
      cdcNewsroom,
    )).toThrowError(expect.objectContaining({ code: 'DTD_OR_ENTITY_NOT_ALLOWED' }))

    const deepOpen = '<a>'.repeat(MAX_XML_DEPTH + 2)
    const deepClose = '</a>'.repeat(MAX_XML_DEPTH + 2)
    expect(() => parseRss2Feed(`${deepOpen}x${deepClose}`, cdcNewsroom)).toThrowError(
      expect.objectContaining({ code: 'XML_DEPTH_EXCEEDED' }),
    )

    expect(() => parseRss2Feed('<rss version="2.0"><channel><item></rss>', cdcNewsroom)).toThrowError(
      MedicalNewsParseError,
    )

    expect(() => parseRss2Feed('<feed xmlns="http://www.w3.org/2005/Atom"></feed>', cdcNewsroom)).toThrowError(
      expect.objectContaining({ code: 'UNSUPPORTED_FEED_FORMAT' }),
    )

    const oversized = 'a'.repeat(MAX_RSS_BYTES + 1)
    expect(() => parseRss2Feed(oversized, cdcNewsroom)).toThrowError(
      expect.objectContaining({ code: 'PAYLOAD_TOO_LARGE' }),
    )
  })

  it('rejects unreasonable future publication dates and non-empty feeds with zero valid items', () => {
    const fixedNow = Date.parse('2026-11-29T12:00:00Z')
    const futureAndEmptyXml = wrapRss(`
      <item>
        <title>Far Future Item</title>
        <link>https://tools.cdc.gov/future.html</link>
        <pubDate>Tue, 01 Dec 2026 12:00:00 GMT</pubDate>
      </item>
    `)

    expect(() => parseRss2Feed(futureAndEmptyXml, cdcNewsroom, { nowMs: fixedNow })).toThrowError(
      expect.objectContaining({ code: 'NO_VALID_ITEMS' }),
    )

    expect(() => parseRss2Feed('   ', cdcNewsroom)).toThrowError(
      expect.objectContaining({ code: 'EMPTY_FEED' }),
    )
  })
})
