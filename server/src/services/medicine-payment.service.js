import { createHash } from 'node:crypto'
import { AppError } from '../errors/app-error.js'
import { medicinePaymentRepository } from '../data-access/medicine-payment.repository.js'
import { canonicalCheckout } from './medicine-order.service.js'
import { medicineRefundNeedsReview } from '../lib/refund-outcome.js'
import { defaultPaymentProvider, isDefiniteRefundRejection, refundRequestError } from './razorpay.service.js'

export function mapMedicinePayment(row) {
  return {id:String(row.id),status:row.status,refundStatus:row.refund_status,orderId:row.order_id?String(row.order_id):null,
    amountPaise:Number(row.amount_paise),currency:row.currency,
    capturedAmountPaise:row.captured_amount_paise==null?null:Number(row.captured_amount_paise),capturedCurrency:row.captured_currency??null,
    refundReviewRequired:medicineRefundNeedsReview(row),
    mode:'test',expiresAt:row.expires_at,
    failureCode:row.failure_code,refundFailureCode:row.refund_failure_code,createdAt:row.created_at}
}
export function createMedicinePaymentService({repository=medicinePaymentRepository,provider=defaultPaymentProvider}={}) {
  async function result(row,includeCheckout=false) {
    const config=provider.getClientConfig()
    const live=new Date(row.expires_at).getTime()>Date.now()
    return {payment:mapMedicinePayment(row),order:await repository.order(row),
      ...(includeCheckout&&config.enabled&&live&&row.status==='checkout_started'&&row.provider_order_id?{checkout:{keyId:config.keyId,orderId:row.provider_order_id,amountPaise:Number(row.amount_paise),currency:'INR',mode:'test'}}:{})}
  }
  async function recover(row) {
    if (!row.provider_order_id && ['creating', 'uncertain', 'expired', 'cancelled'].includes(row.status)) {
      const receipt = `mr_med_${row.id}`
      const found = await provider.findOrderByReceipt(receipt)
      if (found) {
        if (typeof found.id !== 'string' || !found.id.trim() || found.receipt !== receipt
            || found.amount !== Number(row.amount_paise) || found.currency !== row.currency) {
          throw new AppError(409, 'PAYMENT_ORDER_MISMATCH', 'The provider order did not match the checkout.')
        }
        row = await repository.attach(row.id, found)
      }
    }
    if (row.provider_order_id && !row.provider_payment_id) {
      const candidates = await provider.fetchOrderPayments(row.provider_order_id)
      const captures = candidates.filter(payment => payment.status === 'captured')
      if (captures.length > 1 || candidates.some(payment => payment.orderId !== row.provider_order_id
          || typeof payment.id !== 'string' || !payment.id.trim())) {
        throw new AppError(503, 'PAYMENT_CAPTURE_UNCERTAIN', 'Payment status requires reconciliation before checkout can continue.')
      }
      if (captures.length === 1) {
        const [payment] = captures
        if (!Number.isSafeInteger(payment.amount) || payment.amount <= 0 || !/^[A-Z]{3}$/.test(payment.currency ?? '')) {
          throw new AppError(503, 'PAYMENT_CAPTURE_UNCERTAIN', 'Captured payment details could not be verified.')
        }
        row = await repository.capture(row.id, payment)
      } else if (candidates.some(payment => payment.status !== 'failed')) {
        throw new AppError(503, 'PAYMENT_CAPTURE_UNCERTAIN', 'Payment has not reached a final status. Check the original attempt again.')
      }
    }
    return row
  }

  return {
    async create(patientId,input) {
      const config=provider.getClientConfig()
      if(!config.enabled||config.mode!=='test')throw new AppError(503,'PAYMENT_PROVIDER_UNAVAILABLE','Razorpay Test Mode is unavailable. No order was placed.')
      const payload=canonicalCheckout(input),hash=createHash('sha256').update(JSON.stringify(payload)).digest('hex')
      const reservation=await repository.reserve(patientId,input.idempotencyKey,hash,payload)
      let row=reservation.payment
      if (reservation.reused) {
        const recovered = await recover(row)
        if (!recovered.provider_order_id && ['creating', 'uncertain'].includes(recovered.status)) {
          throw new AppError(503, 'PAYMENT_ORDER_UNCERTAIN', 'Payment order creation is still being reconciled. Retry the original checkout.')
        }
        return result(recovered, true)
      }
      if(new Date(row.expires_at)<=new Date())return result(row)
      const receipt=`mr_med_${row.id}`
      let order
      try {
        order=await provider.createOrder({amountPaise:Number(row.amount_paise),currency:'INR',receipt,notes:{purpose:'medicine',medicinePaymentId:String(row.id)}})
        if(typeof order?.id !== 'string' || !order.id.trim())throw new AppError(503,'PAYMENT_ORDER_UNCERTAIN','Payment order creation is still being reconciled. Retry the original checkout.')
        if(order.amount!==Number(row.amount_paise)||order.currency!=='INR'||order.receipt && order.receipt!==receipt)throw new AppError(409,'PAYMENT_ORDER_MISMATCH','The provider order did not match the checkout.')
        row=await repository.attach(row.id,order)
      } catch(error){await repository.uncertain(row.id);throw error}
      return result(row,true)
    },
    async reconcile(patientId, key) {
      const row = await repository.find({ patientId, key })
      if (!row) return { resolved: false }
      return { resolved: true, ...await result(await recover(row), true) }
    },
    async verify(patientId,{razorpayOrderId,razorpayPaymentId,razorpaySignature}) {
      const row=await repository.find({patientId,orderId:razorpayOrderId})
      if(!row)throw new AppError(404,'MEDICINE_PAYMENT_NOT_FOUND','Medicine payment not found.')
      if(!provider.verifyCheckoutSignature({orderId:razorpayOrderId,paymentId:razorpayPaymentId,signature:razorpaySignature}))throw new AppError(400,'PAYMENT_SIGNATURE_INVALID','Payment signature is invalid.')
      const payment=await provider.fetchPayment(razorpayPaymentId)
      if(payment.id!==razorpayPaymentId||payment.orderId!==razorpayOrderId)throw new AppError(409,'PAYMENT_ORDER_MISMATCH','Payment belongs to a different order.')
      if(!Number.isSafeInteger(payment.amount)||payment.amount<=0)throw new AppError(409,'PAYMENT_AMOUNT_MISMATCH','Invalid provider payment amount.')
      if(payment.status!=='captured')throw new AppError(409,'PAYMENT_NOT_CAPTURED','Payment has not been captured. Retry verification.')
      return result(await repository.capture(row.id,payment))
    },
    async cancel(patientId,id) {return result(await repository.cancel(id,patientId))},
    async routeWebhook(payload,eventId) {
      const entity=payload?.payload?.payment?.entity,refund=payload?.payload?.refund?.entity
      const row=entity?.order_id?await repository.find({orderId:entity.order_id}):refund?.payment_id?await repository.find({providerPaymentId:refund.payment_id}):null
      if(!row)return null
      const info={id:eventId,type:payload.event}
      if(payload.event==='payment.captured'&&entity.status==='captured'&&Number.isSafeInteger(entity.amount)&&entity.amount>0){
        await repository.capture(row.id,{id:entity.id,orderId:entity.order_id,amount:entity.amount,currency:entity.currency,status:entity.status},info)
      }else if(payload.event==='payment.failed')await repository.failed(row.id,info)
      else if(payload.event==='refund.processed'){
        if(refund?.status!=='processed')throw new AppError(400,'WEBHOOK_PAYLOAD_INVALID','Invalid processed refund details.')
        await repository.refundResult(row.id,{id:refund.id,paymentId:refund.payment_id,amount:refund.amount,currency:refund.currency,status:refund.status},info)
      }
      return {handled:true,medicinePayment:true}
    },
    async list(patientId){return {payments:(await repository.list(patientId)).map(row=>({...mapMedicinePayment(row),status:['creating','uncertain','checkout_started'].includes(row.status)&&new Date(row.expires_at)<=new Date()?'expired':row.status}))}},
    async refunds() {
      const rows = await repository.refunds()
      return { payments: rows.map(row => ({
        ...mapMedicinePayment(row),
        providerPaymentId: row.provider_payment_id,
        providerRefundId: row.provider_refund_id,
      })) }
    },
    async refund(adminId,id){
      const row=await repository.beginRefund(id,adminId)
      try {
        const refund=await provider.createRefund({paymentId:row.provider_payment_id,amountPaise:Number(row.captured_amount_paise),notes:{purpose:'medicine',medicinePaymentId:String(row.id)}})
        return {payment:mapMedicinePayment(await repository.refundResult(id,refund))}
      } catch (error) {
        const uncertain = !isDefiniteRefundRejection(error)
        await repository.refundFailure(id, uncertain)
        throw refundRequestError(uncertain)
      }
    },
  }
}
export const medicinePaymentService=createMedicinePaymentService()
