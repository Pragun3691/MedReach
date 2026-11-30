import { MedicinePaymentHistory } from '../components/MedicinePaymentUI.jsx'
import { useCallback } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { listAdminMedicineOrders } from '../lib/api.js'
import { medicineOrderStatuses } from '../lib/medicine-order.js'
import { isMarketplaceId } from '../lib/marketplace-cart.js'
import { MarketplaceFrame } from '../components/MarketplaceUI.jsx'
import { MedicineOrderStatus } from '../components/MedicineOrderUI.jsx'
import { AdminMarketplaceNavigation } from '../components/AdminMarketplaceNavigation.jsx'
import { AdminOrderBuyer, AdminOrderLoadState } from '../components/AdminOrderUI.jsx'

function OrderList() {
  const { m, language, locale } = useMarketplace()
  const [params, setParams] = useSearchParams()
  const status = medicineOrderStatuses.includes(params.get('status')) ? params.get('status') : ''
  const parsedOffset = Number(params.get('offset') ?? 0)
  const offset = Number.isSafeInteger(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0
  const loader = useCallback(async signal => {
    const result = await listAdminMedicineOrders({ status, offset, limit: 10 }, signal)
    if (!Array.isArray(result?.items) || result.items.some(order => !isMarketplaceId(order.id) || !medicineOrderStatuses.includes(order.status))) throw new Error('Invalid order list response')
    return result
  }, [status, offset])
  const state = useMarketplaceResource(loader)
  function page(nextOffset) { const next = new URLSearchParams(params); next.set('offset', String(nextOffset)); setParams(next) }
  const buttonClass = 'min-h-11 rounded-lg border px-4 py-2 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-emerald-700'
  return <MarketplaceFrame><MedicinePaymentHistory admin/><AdminMarketplaceNavigation />
    <div className="flex flex-wrap items-center justify-between gap-4"><h1 className="text-3xl font-semibold">{m('adminOrdersTitle')}</h1><button type="button" className={buttonClass} onClick={state.retry}>{m('orderRefresh')}</button></div>
    <label className="my-5 block">{m('orderFilter')}<select className="ml-3 min-h-11 rounded-lg border bg-white p-3 focus-visible:ring-2 focus-visible:ring-emerald-700" value={status} onChange={event => setParams(event.target.value ? { status: event.target.value } : {})}><option value="">{m('all')}</option>{medicineOrderStatuses.map(value => <option key={value} value={value}>{m(value)}</option>)}</select></label>
    <AdminOrderLoadState state={state} />
    {state.data && <>{!state.data.items.length && <p className="my-5 rounded-xl bg-white p-6">{m('orderEmpty')}</p>}
      <ul className="my-5 grid gap-5 lg:grid-cols-2" aria-label={m('adminOrderList')}>{state.data.items.map(order => <li className="rounded-2xl border bg-white p-5" key={order.id}>
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{m('orderTitle', { id: order.id })}</h2><MedicineOrderStatus status={order.status} /></div>
        <AdminOrderBuyer buyer={order.buyer} />
        <p>{m('orderPlaced')}: <time dateTime={order.createdAt}>{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(order.createdAt))}</time></p>
        <p className="my-3">{order.items?.length ? order.items.map(item => `${language === 'hi' ? item.medicineNameHi || item.medicineName : item.medicineName} × ${item.quantity} ${m(item.sellingUnit)}`).join(' · ') : m('adminNoOrderSummary')}</p>
        <p className="font-semibold">{m('total')}: ₹{order.totalAmount}</p>
        <Link className="mt-3 inline-block min-h-11 rounded py-2 underline focus-visible:ring-2 focus-visible:ring-emerald-700" to={`/admin/medicine-orders/${order.id}`}>{m('viewOrder')}</Link>
      </li>)}</ul>
      <nav className="flex gap-4" aria-label={m('adminOrderPagination')}><button type="button" className={buttonClass} disabled={!offset} onClick={() => page(Math.max(0, offset - 10))}>{m('previous')}</button><button type="button" className={buttonClass} disabled={offset + 10 >= state.data.total} onClick={() => page(offset + 10)}>{m('next')}</button></nav>
    </>}
  </MarketplaceFrame>
}

export function AdminMedicineOrdersPage() {
  const { status, currentUser } = useAuth()
  if (status !== 'authenticated' || currentUser?.role !== 'admin') return null
  return <OrderList key={String(currentUser.id)} />
}
