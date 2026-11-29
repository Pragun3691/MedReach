import { useMarketplace } from '../hooks/useMarketplace.js'

export function MedicineOrderStatus({status}) {
  const {m}=useMarketplace()
  return <span className={`medicine-status medicine-status-${status} inline-block rounded-full px-3 py-1 text-sm font-semibold ${status==='cancelled'?'bg-red-50 text-red-900':'bg-emerald-50 text-emerald-900'}`}>{m(status)}</span>
}
export function MedicineOrderSnapshot({order}) {
  const {m,language}=useMarketplace()
  return <><ul className="my-5 space-y-4">{order.items.map(item=><li className="rounded-xl border bg-white p-5" key={item.id}>
    <h2 className="text-xl font-semibold">{language==='hi'?item.medicineNameHi||item.medicineName:item.medicineName}</h2>
    <p>{item.manufacturer} · {item.strength} · {m(item.dosageForm)} · {m(item.sellingUnit)}</p>
    <p>{m('quantity')}: {item.quantity}</p><p>{m('unitPrice')}: ₹{item.unitPrice} · {m('lineTotal')}: ₹{item.lineTotal}</p>
  </li>)}</ul><p className="my-5 text-xl font-semibold">{m('total')}: ₹{order.totalAmount}</p></>
}
export function MedicineOrderTimeline({order, timeZone}) {
  const {m,locale}=useMarketplace()
  const steps=[['placed',order.createdAt],['confirmed',order.confirmedAt],['processing',order.processingAt],['shipped',order.shippedAt],['delivered',order.deliveredAt]]
  if(order.cancelledAt)steps.push(['cancelled',order.cancelledAt])
  return <ol aria-label={m('timeline')} className="medicine-timeline my-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">{steps.map(([status,time],index)=><li className={`rounded-lg border p-3 ${time?'border-emerald-500 bg-emerald-50':'border-slate-200 text-slate-500'}`} key={status} aria-current={order.status===status?'step':undefined}><span aria-hidden="true" className="medicine-timeline-dot">{time?'✓':index+1}</span>
    <p className="font-semibold">{m(status)}</p>{time&&<time dateTime={time}>{new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',...(timeZone?{timeZone}:{})}).format(new Date(time))}</time>}
  </li>)}</ol>
}
