import { useMarketplace } from '../hooks/useMarketplace.js'

export function AdminOrderLoadState({ state, details = false }) {
  const { m } = useMarketplace()
  if (state.loading) return <p role="status" className="my-5">{m(details ? 'orderDetailsLoading' : 'orderLoading')}</p>
  if (!state.error) return null
  const key = state.error.status === 401 ? 'adminOrderUnauthorized' : state.error.status === 403 ? 'adminOrderForbidden' : state.error.status === 404 ? 'adminOrderMissing' : 'adminOrderError'
  return <div role="alert" className="my-5 rounded-xl border border-red-200 bg-red-50 p-4"><p>{m(key)}</p><button type="button" className="mt-3 min-h-11 rounded border px-4 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700" onClick={state.retry}>{m('retry')}</button></div>
}

export function AdminOrderBuyer({ buyer }) {
  const { m } = useMarketplace()
  return <dl className="my-4 grid gap-2 sm:grid-cols-2"><div><dt className="text-sm text-slate-600">{m('orderBuyer')}</dt><dd>{buyer?.fullName ?? '—'}</dd></div><div><dt className="text-sm text-slate-600">{m('orderBuyerId')}</dt><dd>{buyer?.id ?? '—'}</dd></div></dl>
}
