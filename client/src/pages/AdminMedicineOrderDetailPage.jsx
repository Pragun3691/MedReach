import { MedicinePaymentStatus } from '../components/MedicinePaymentUI.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { cancelAdminMedicineOrder, getAdminMedicineOrder, transitionAdminMedicineOrder } from '../lib/api.js'
import { canAdminCancelMedicineOrder, medicineOrderStatuses, nextMedicineOrderStatus } from '../lib/medicine-order.js'
import { isMarketplaceId } from '../lib/marketplace-cart.js'
import { MarketplaceFrame } from '../components/MarketplaceUI.jsx'
import { MedicineOrderSnapshot, MedicineOrderStatus, MedicineOrderTimeline } from '../components/MedicineOrderUI.jsx'
import { AdminMarketplaceNavigation } from '../components/AdminMarketplaceNavigation.jsx'
import { AdminOrderBuyer, AdminOrderLoadState } from '../components/AdminOrderUI.jsx'

function Detail({ orderId }) {
  const { m } = useMarketplace()
  const loader = useCallback(async signal => {
    if (!isMarketplaceId(orderId)) throw Object.assign(new Error('Invalid order identifier'), { status: 404 })
    const result = await getAdminMedicineOrder(orderId, signal)
    if (result?.order?.id !== orderId || !medicineOrderStatuses.includes(result.order.status)) throw new Error('Invalid order response')
    return result
  }, [orderId])
  const state = useMarketplaceResource(loader)
  const [action, setAction] = useState(null), [confirmed, setConfirmed] = useState(false)
  const [reason, setReason] = useState(''), [reasonError, setReasonError] = useState(false)
  const [error, setError] = useState(''), [success, setSuccess] = useState(null), [pending, setPending] = useState(false)
  const busy = useRef(false), active = useRef(true), controller = useRef(null), confirmation = useRef(null), heading = useRef(null), reasonInput = useRef(null)
  useEffect(() => { active.current = true; return () => { active.current = false; controller.current?.abort() } }, [])
  useEffect(() => { if (action) confirmation.current?.focus() }, [action])
  const order = state.data?.order
  useEffect(() => { if (order?.id) heading.current?.focus() }, [order?.id])
  const next = order && Object.hasOwn(nextMedicineOrderStatus, order.status) ? nextMedicineOrderStatus[order.status] : null
  const canCancel = canAdminCancelMedicineOrder(order)
  function open(nextAction) { setAction(nextAction); setConfirmed(false); setReasonError(false); setError(''); setSuccess(null) }
  function refresh() { if (busy.current) return; setAction(null); setConfirmed(false); setReasonError(false); state.retry() }
  async function submit(event) {
    event.preventDefault()
    if (busy.current || !confirmed || !action || !order || state.loading || state.error) return
    const validAction = action.type === 'status' ? action.status === next : canCancel
    if (!validAction) { setError('adminOrderConflict'); refresh(); return }
    if (action.type === 'cancel' && (!reason.trim() || reason.trim().length > 1000)) { setReasonError(true); reasonInput.current?.focus(); return }
    busy.current = true; setPending(true); setError(''); setSuccess(null); controller.current = new AbortController()
    try {
      const result = action.type === 'status'
        ? await transitionAdminMedicineOrder(orderId, action.status, controller.current.signal)
        : await cancelAdminMedicineOrder(orderId, reason, controller.current.signal)
      if (!active.current) return
      if (result?.order?.id !== orderId || result.order.status !== (action.type === 'status' ? action.status : 'cancelled')) throw new Error('Uncertain order response')
      setSuccess(action); setAction(null); setConfirmed(false)
      if (action.type === 'cancel') setReason('')
      state.retry()
    } catch (cause) {
      if (!active.current || cause.name === 'AbortError') return
      setConfirmed(false)
      const uncertain = !cause.status || cause.status >= 500
      const conflict = cause.code === 'MEDICINE_ORDER_STATE_CONFLICT' || (cause.status === 409 && cause.code !== 'INVENTORY_OVERFLOW')
      setError(uncertain ? 'adminOrderUncertain' : conflict ? 'adminOrderConflict' : cause.code === 'CSRF_INVALID' ? 'CSRF_INVALID'
        : cause.status === 401 ? 'adminOrderUnauthorized' : cause.status === 403 ? 'adminOrderForbidden' : cause.status === 404 ? 'adminOrderMissing'
          : cause.code === 'INVENTORY_OVERFLOW' ? 'adminOrderOverflow' : cause.code === 'VALIDATION_ERROR' ? 'adminOrderValidation' : 'adminOrderMutationError')
      if (uncertain || conflict || [401, 403, 404].includes(cause.status) && cause.code !== 'CSRF_INVALID') { setAction(null); state.retry() }
    } finally { busy.current = false; if (active.current) setPending(false) }
  }
  const buttonClass = 'min-h-11 rounded-lg border px-4 py-3 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-emerald-700'
  return <MarketplaceFrame><AdminMarketplaceNavigation />
    <div className="my-5 flex flex-wrap items-center justify-between gap-4"><Link className="rounded py-2 underline focus-visible:ring-2" to="/admin/medicine-orders">{m('adminOrderBack')}</Link><button type="button" className={buttonClass} disabled={pending} onClick={refresh}>{m('orderDetailsRefresh')}</button></div>
    {error && <p role="alert" className="my-4 rounded border border-amber-300 bg-amber-50 p-4">{m(error)}</p>}
    {success && <p role="status" className="my-4 text-emerald-900">{success.type === 'cancel' ? m('adminOrderCancelled') : m('orderStatusSaved', { status: m(success.status) })}</p>}
    <AdminOrderLoadState state={state} details />
    {order && <><p>{m('adminOrderDetails')}</p><h1 ref={heading} tabIndex="-1" className="my-3 text-3xl font-semibold">{m('orderTitle', { id: order.id })}</h1>
      <MedicineOrderStatus status={order.status} /><MedicinePaymentStatus payment={order.payment} admin onRefresh={state.retry}/><AdminOrderBuyer buyer={order.buyer} />
      <MedicineOrderTimeline order={order} timeZone="Asia/Kolkata" /><MedicineOrderSnapshot order={order} />
      {order.cancelledAt && <p className="my-4">{m('cancellationReason')}: {order.cancellationReason ?? '—'}</p>}
      {!action && <div className="my-5 flex flex-wrap gap-3">{next && <button type="button" className={`${buttonClass} bg-[#174E43] text-white`} disabled={pending} onClick={() => open({ type: 'status', status: next })}>{m('nextOrderStatus', { status: m(next) })}</button>}
        {canCancel && <button type="button" className={`${buttonClass} border-red-300 text-red-900`} disabled={pending} onClick={() => open({ type: 'cancel' })}>{m('cancelOrder')}</button>}</div>}
      {action && <form noValidate onSubmit={submit} aria-label={m(action.type === 'cancel' ? 'cancelOrder' : 'confirmOrderStatus')} aria-busy={pending} className="my-5 space-y-4 rounded-xl border bg-white p-5">
        <h2 ref={confirmation} tabIndex="-1" className="text-xl font-semibold">{m(action.type === 'cancel' ? 'cancelOrder' : 'confirmOrderStatus')}</h2>
        <p>{action.type === 'cancel' ? m('adminCancelCopy') : m('confirmOrderStatusCopy', { from: m(order.status), to: m(action.status) })}</p>
        {action.type === 'cancel' && <label className="block">{m('adminCancelReason')}<textarea ref={reasonInput} name="reason" className="mt-2 block w-full rounded-lg border p-3 focus-visible:ring-2 focus-visible:ring-emerald-700" required maxLength={1000} disabled={pending} value={reason} aria-invalid={reasonError} aria-describedby="admin-cancel-reason-error" onChange={event => { setReason(event.target.value); setReasonError(false); setConfirmed(false) }} /><small id="admin-cancel-reason-error">{reasonError && m('adminCancelReasonInvalid')}</small></label>}
        <label className="flex items-start gap-3"><input type="checkbox" className="mt-1" checked={confirmed} disabled={pending} onChange={event => setConfirmed(event.target.checked)} />{action.type === 'cancel' ? m('adminConfirmCancellation') : m('acknowledgeOrderStatus', { status: m(action.status) })}</label>
        <div className="flex flex-wrap gap-3"><button type="submit" className={`${buttonClass} ${action.type === 'cancel' ? 'bg-red-800' : 'bg-[#174E43]'} text-white`} disabled={!confirmed || pending}>{m(pending ? 'orderActionPending' : action.type === 'cancel' ? 'submitCancellation' : 'applyOrderStatus')}</button><button type="button" className={buttonClass} disabled={pending} onClick={() => { setAction(null); setConfirmed(false) }}>{m('adminKeepOrder')}</button></div>
      </form>}
    </>}
  </MarketplaceFrame>
}

export function AdminMedicineOrderDetailPage() {
  const { currentUser, status } = useAuth()
  const { orderId } = useParams()
  if (status !== 'authenticated' || currentUser?.role !== 'admin') return null
  return <Detail key={`${currentUser.id}:${orderId}`} orderId={orderId} />
}
