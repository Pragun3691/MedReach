// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { ArticleStatusBadge } from './ArticleStatusBadge.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

async function renderBadge(props) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(<ArticleStatusBadge {...props} />)
  })
  return { host, root }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('ArticleStatusBadge', () => {
  it.each([
    ['draft', 'Draft'],
    ['pending_review', 'Pending review'],
    ['published', 'Published'],
    ['rejected', 'Rejected'],
    ['archived', 'Archived'],
  ])('renders %s status label', async (status, expectedLabel) => {
    const { host, root } = await renderBadge({ status })
    expect(host.textContent).toContain(expectedLabel)
    expect(host.textContent).not.toContain('Edited after publish')
    await act(async () => root.unmount())
  })

  it('shows the edited-after-publish indicator only when published and lastEditedAfterPublishAt is set', async () => {
    const { host, root } = await renderBadge({
      status: 'published',
      lastEditedAfterPublishAt: '2026-11-28T12:30:00.000Z',
    })
    expect(host.textContent).toContain('Published')
    expect(host.textContent).toContain('Edited after publish')
    await act(async () => root.unmount())
  })

  it('does not show edited-after-publish indicator for non-published statuses even if timestamp is present', async () => {
    const { host, root } = await renderBadge({
      status: 'archived',
      lastEditedAfterPublishAt: '2026-11-28T12:30:00.000Z',
    })
    expect(host.textContent).toContain('Archived')
    expect(host.textContent).not.toContain('Edited after publish')
    await act(async () => root.unmount())
  })
})
