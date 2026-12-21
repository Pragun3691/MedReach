import { useCallback,useState } from 'react'
import { Link } from 'react-router-dom'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { refundMedicinePayment,listMedicinePayments } from '../lib/api.js'
import { MarketplaceMessage } from './MarketplaceUI.jsx'

export function MedicinePaymentStatus({payment,admin=false,onRefresh}){
  const {m}=useMarketplace(),[pending,setPending]=useState(false),[confirmed,setConfirmed]=useState(false),[error,setError]=useState(false)
  const [uncertainPayment, setUncertainPayment] = useState(null)
  async function refund(event){
    event.preventDefault();if(pending||!confirmed)return
    setPending(true);setError(false)
    try {
      await refundMedicinePayment(payment.id)
    } catch (cause) {
      setError(true)
      if (cause.code !== 'REFUND_PROVIDER_REJECTED') setUncertainPayment(payment)
    } finally {
      setPending(false)
      setConfirmed(false)
      onRefresh?.()
    }
  }
  if(!payment)return <p className="my-3 text-sm">{m('medicineHistorical')}</p>
  const needsReview = payment.refundStatus === 'refund_pending' || payment.refundReviewRequired
    || uncertainPayment === payment
  return <section className="my-4 rounded-lg border p-4" aria-label={m('medicinePayment')}>
    <p>{m('medicinePayment')} #{payment.id} · {m(`mp_${payment.status}`)}</p><p>{m(`mp_${payment.refundStatus}`)}</p>
    {payment.capturedAmountPaise!=null&&<p>{payment.capturedCurrency} {(payment.capturedAmountPaise/100).toFixed(2)}</p>}
    {admin&&needsReview&&<p className="my-3">{m('medicineRefundManualReview')}</p>}
    {admin&&payment.providerPaymentId&&<p className="break-all text-sm">{m('medicineProviderPaymentRef')} {payment.providerPaymentId}</p>}
    {admin&&payment.providerRefundId&&<p className="break-all text-sm">{m('medicineProviderRefundRef')} {payment.providerRefundId}</p>}
    {admin&&!needsReview&&['refund_required','refund_failed'].includes(payment.refundStatus)&&<form onSubmit={refund} className="my-3 space-y-3"><label className="flex gap-3"><input type="checkbox" checked={confirmed} disabled={pending} onChange={event=>setConfirmed(event.target.checked)}/>{m('medicineRefundConfirm')}</label><button className="rounded border p-3" disabled={!confirmed||pending}>{m('medicineRefund')}</button></form>}
    {error&&<p role="alert">{m('medicineRefundError')}</p>}
  </section>
}
export function MedicinePaymentHistory({admin=false}){
  const {m}=useMarketplace()
  const loader=useCallback(signal=>listMedicinePayments(admin,signal),[admin]),state=useMarketplaceResource(loader)
  return <section className="my-6"><h2 className="text-xl font-semibold">{m('medicinePaymentHistory')}</h2><button className="my-3 rounded border p-3" onClick={state.retry}>{m('medicinePaymentRefresh')}</button><MarketplaceMessage state={state}/>
    {state.data?.payments.map(payment=><div key={payment.id}><MedicinePaymentStatus payment={payment} admin={admin} onRefresh={state.retry}/><p>₹{(payment.amountPaise/100).toFixed(2)}</p>{payment.orderId?<Link className="underline" to={admin?`/admin/medicine-orders/${payment.orderId}`:`/orders/${payment.orderId}`}>{m('viewOrder')}</Link>:!admin&&<Link className="underline" to="/checkout">{m('recoverOrder')}</Link>}</div>)}
  </section>
}
