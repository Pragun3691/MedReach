import { loadRazorpayCheckout } from './razorpay.js'

// Gateway success is only a hint. Only the backend's captured verification returns an order.
export async function openMedicineCheckout(api,result,signal,patientId) {
  if(result.order)return result
  if(!result.checkout)throw Object.assign(new Error('Payment needs review'),{
    code:'medicinePaymentReview',status:409,uncertainOutcome:Boolean(result.payment),
  })
  if(signal?.aborted)throw new DOMException('Aborted','AbortError')
  const Razorpay=await loadRazorpayCheckout()
  if(signal?.aborted)throw new DOMException('Aborted','AbortError')
  return new Promise((resolve,reject)=>{
    let verifying=false,settled=false
    const finish=(callback,value)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);callback(value)}
    const cancel=async(code='medicinePaymentCancelled')=>{
      if(verifying||settled)return
      try {
        const cancelled=await api.cancel(result.payment.id,signal,patientId)
        if(cancelled.order)return finish(resolve,cancelled)
        finish(reject,Object.assign(new Error('Checkout released'),{status:409,code,paymentReleased:cancelled.payment?.status==='cancelled'}))
      }catch(error){finish(reject,error)}
    }
    const gateway=new Razorpay({key:result.checkout.keyId,order_id:result.checkout.orderId,amount:result.checkout.amountPaise,
      currency:'INR',name:'MedReach',description:'Medicine checkout · Test Mode',theme:{color:'#174E43'},
      modal:{ondismiss:cancel},handler:async response=>{
        if(verifying||settled)return
        verifying=true
        try {finish(resolve,await api.verify({razorpayOrderId:response.razorpay_order_id,razorpayPaymentId:response.razorpay_payment_id,razorpaySignature:response.razorpay_signature},signal,patientId))}
        catch(error){finish(reject,Object.assign(error,{uncertainOutcome:true}))}
      }})
    const abort=()=>{finish(reject,new DOMException('Aborted','AbortError'));gateway.close?.()}
    signal?.addEventListener('abort',abort,{once:true})
    gateway.on('payment.failed',()=>cancel('medicinePaymentFailed'))
    gateway.open()
  })
}
