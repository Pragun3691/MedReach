import { useCallback, useRef } from 'react'
import { useModalDialog } from '../hooks/useModalDialog.js'
import { unicodeLength } from '../lib/articleValidation.js'

export function AdminModerationReasonDialog({
  open,
  eyebrow,
  title,
  description,
  reasonLabel,
  reasonPlaceholder,
  confirmLabel,
  reason,
  onReasonChange,
  validationError = '',
  serverError = '',
  pending = false,
  onConfirm,
  onClose,
}) {
  const dialogRef = useRef(null)
  const textareaRef = useRef(null)

  const guardedClose = useCallback(() => {
    if (!pending) onClose()
  }, [onClose, pending])

  useModalDialog({
    open,
    onClose: guardedClose,
    dialogRef,
    initialFocusRef: textareaRef,
  })

  if (!open) return null

  const trimmedCount = unicodeLength((reason ?? '').trim())
  const combinedError = validationError || serverError

  function handleSubmit(event) {
    event.preventDefault()
    onConfirm()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-6"
      onMouseDown={event => event.target === event.currentTarget && guardedClose()}
      role="presentation"
    >
      <section
        aria-labelledby="admin-moderation-reason-heading"
        aria-modal="true"
        className="w-full rounded-t-2xl bg-white p-6 shadow-2xl sm:max-w-lg sm:rounded-2xl"
        ref={dialogRef}
        role="dialog"
      >
        {eyebrow && (
          <p className="text-sm font-semibold text-rose-700">{eyebrow}</p>
        )}
        <h2
          className="mt-1 text-2xl font-semibold tracking-tight text-[#0f2747]"
          id="admin-moderation-reason-heading"
        >
          {title}
        </h2>
        <p className="mt-2.5 text-sm leading-6 text-slate-600">{description}</p>

        <form className="mt-5" onSubmit={handleSubmit}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label className="block text-sm font-semibold text-slate-800" htmlFor="moderation-reason-input">
              {reasonLabel}
            </label>
            <span className="text-xs text-slate-500">{trimmedCount} / 2,000</span>
          </div>

          <textarea
            aria-describedby={combinedError ? 'moderation-reason-error' : undefined}
            aria-invalid={Boolean(combinedError)}
            className="mt-2 min-h-28 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20 disabled:bg-slate-100"
            disabled={pending}
            id="moderation-reason-input"
            onChange={event => onReasonChange(event.target.value)}
            placeholder={reasonPlaceholder}
            ref={textareaRef}
            value={reason}
          />

          {combinedError && (
            <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800" id="moderation-reason-error" role="alert">
              {combinedError}
            </p>
          )}

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button
              className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:opacity-50"
              disabled={pending}
              onClick={guardedClose}
              type="button"
            >
              Cancel
            </button>
            <button
              className="min-h-11 rounded-lg bg-rose-700 px-4 text-sm font-semibold text-white hover:bg-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-wait disabled:opacity-60"
              disabled={pending}
              type="submit"
            >
              {pending ? 'Working…' : confirmLabel}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
