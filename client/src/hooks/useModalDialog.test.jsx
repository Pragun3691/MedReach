// @vitest-environment jsdom
import { act, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { useModalDialog } from './useModalDialog.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; document.body.replaceChildren() })

function Dialog({ onClose, empty = false }) {
  const dialogRef = useRef(null), initialFocusRef = useRef(null)
  useModalDialog({ open: true, onClose, dialogRef, initialFocusRef })
  return <section ref={dialogRef} tabIndex={-1} role="dialog">{!empty && <><button ref={initialFocusRef}>First</button><button>Last</button></>}</section>
}

it('contains keyboard focus, keeps focus through callback changes, and restores the trigger', async () => {
  const trigger = document.createElement('button'), host = document.createElement('div')
  document.body.append(trigger, host); trigger.focus()
  root = createRoot(host)
  const oldClose = vi.fn(), newClose = vi.fn()
  await act(async () => root.render(<Dialog onClose={oldClose} />))
  const [first, last] = host.querySelectorAll('button')
  expect(document.activeElement).toBe(first)
  last.focus()
  await act(async () => root.render(<Dialog onClose={newClose} />))
  expect(document.activeElement).toBe(last)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
  expect(document.activeElement).toBe(first)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }))
  expect(document.activeElement).toBe(last)
  trigger.focus()
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
  expect(document.activeElement).toBe(first)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  expect(oldClose).not.toHaveBeenCalled(); expect(newClose).toHaveBeenCalledOnce()
  await act(async () => root.unmount()); root = null
  expect(document.activeElement).toBe(trigger)
  expect(document.body.style.overflow).toBe('')
})

it('keeps Tab inside a dialog when all actions are unavailable', async () => {
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await act(async () => root.render(<Dialog empty onClose={() => {}} />))
  const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
  document.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(host.querySelector('[role="dialog"]'))
})
