import { useCallback, useRef } from 'react'
import { useModalDialog } from '../hooks/useModalDialog.js'

export function ArticleConfirmDialog({
  open,
  eyebrow,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  confirmTone = 'primary',
  pending = false,
  error = '',
  onConfirm,
  onClose,
}) {
  const dialogRef = useRef(null)
  const cancelButtonRef = useRef(null)

  const guardedClose = useCallback(() => {
    if (!pending) onClose()
  }, [onClose, pending])

  useModalDialog({
    open,
    onClose: guardedClose,
    dialogRef,
    initialFocusRef: cancelButtonRef,
  })

  if (!open) return null

  const confirmClass = confirmTone === 'danger'
    ? 'bg-rose-700 text-white hover:bg-rose-800'
    : 'bg-[#0f2747] text-white hover:bg-[#173960]'

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-6"
      onMouseDown={event => event.target === event.currentTarget && guardedClose()}
      role="presentation"
    >
      <section
        aria-labelledby="article-confirm-dialog-heading"
        aria-modal="true"
        className="w-full rounded-t-2xl bg-white p-6 shadow-2xl sm:max-w-lg sm:rounded-2xl"
        ref={dialogRef}
        role="dialog"
      >
        {eyebrow && (
          <p className={`text-sm font-semibold ${confirmTone === 'danger' ? 'text-rose-700' : 'text-[#2c7a68]'}`}>
            {eyebrow}
          </p>
        )}
        <h2 className="mt-1 text-2xl font-semibold tracking-tight text-[#0f2747]" id="article-confirm-dialog-heading">
          {title}
        </h2>
        <p className="mt-3 text-sm leading-6 text-slate-600">{description}</p>

        {error && (
          <p className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800" role="alert">
            {error}
          </p>
        )}

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button
            className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:opacity-50"
            disabled={pending}
            onClick={guardedClose}
            ref={cancelButtonRef}
            type="button"
          >
            {cancelLabel}
          </button>
          <button
            className={`min-h-11 rounded-lg px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-wait disabled:opacity-60 ${confirmClass}`}
            disabled={pending}
            onClick={onConfirm}
            type="button"
          >
            {pending ? 'Working…' : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  )
}
