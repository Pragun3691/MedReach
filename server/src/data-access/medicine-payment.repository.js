import { getPool } from '../db/pool.js'
import { AppError } from '../errors/app-error.js'
import { executeMedicineCheckout, orderDetails } from './medicine-order.repository.js'
import { MarketplaceMoneyError } from '../lib/marketplace-money.js'
import { medicineRefundNeedsReview } from '../lib/refund-outcome.js'

const missing = () => new AppError(404,'MEDICINE_PAYMENT_NOT_FOUND','Medicine payment not found.')
const conflict = code => new AppError(409,code,'Review the medicine payment status before retrying.')
export function createMedicinePaymentRepository(databaseProvider=getPool) {
  async function transaction(work) {
    const client=await databaseProvider().connect()
    try { await client.query('BEGIN'); const result=await work(client); await client.query('COMMIT'); return result }
    catch(error){
      await client.query('ROLLBACK')
      if(error instanceof MarketplaceMoneyError)throw new AppError(409,'MONETARY_OVERFLOW','Checkout exceeds the supported monetary range.')
      throw error
    } finally { client.release() }
  }
  async function patientLock(client,id) {
    if(!(await client.query("SELECT u.id FROM users u JOIN patient_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.role='patient' AND u.is_enabled FOR UPDATE OF u,p",[id])).rows[0]) throw new AppError(403,'ROLE_FORBIDDEN','An enabled Patient is required.')
  }
  async function locked(client,id,patientId) {
    const owner=(await client.query('SELECT patient_id FROM medicine_payments WHERE id=$1 AND ($2::bigint IS NULL OR patient_id=$2)',[id,patientId??null])).rows[0]
    if(!owner)throw missing()
    // Capture must retain money even if an account was disabled after checkout.
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner.patient_id])
    return (await client.query('SELECT * FROM medicine_payments WHERE id=$1 FOR UPDATE',[id])).rows[0]
  }
  async function event(client,info) {
    if(!info)return true
    return Boolean((await client.query('INSERT INTO medicine_payment_webhook_events(event_id,event_type) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING event_id',[info.id,info.type])).rows[0])
  }
  return {
    async find({id,patientId,key,orderId,providerPaymentId}={}) {
      return (await databaseProvider().query(`SELECT * FROM medicine_payments WHERE
        ($1::bigint IS NULL OR id=$1) AND ($2::bigint IS NULL OR patient_id=$2)
        AND ($3::text IS NULL OR idempotency_key=$3) AND ($4::text IS NULL OR provider_order_id=$4)
        AND ($5::text IS NULL OR provider_payment_id=$5) LIMIT 1`,[id??null,patientId??null,key??null,orderId??null,providerPaymentId??null])).rows[0]??null
    },
    async order(row) { return row.order_id ? orderDetails(databaseProvider(),row.order_id,row.patient_id) : null },
    async reserve(patientId,key,hash,payload) {
      return transaction(async client=>{
        await patientLock(client,patientId)
        const existing=(await client.query('SELECT * FROM medicine_payments WHERE patient_id=$1 AND idempotency_key=$2 FOR UPDATE',[patientId,key])).rows[0]
        if(existing){ if(existing.payload_hash!==hash)throw conflict('IDEMPOTENCY_KEY_CONFLICT'); return {payment:existing,reused:true} }
        const old=(await client.query('SELECT id FROM medicine_orders WHERE patient_id=$1 AND idempotency_key=$2',[patientId,key])).rows[0]
        if(old)throw conflict('IDEMPOTENCY_KEY_CONFLICT')
        const payment=await executeMedicineCheckout(client,patientId,key,hash,payload,{reserve:true})
        return {payment,reused:false}
      })
    },
    async attach(id,providerOrder) {
      return transaction(async client=>{
        const row=await locked(client,id)
        if(row.provider_order_id && row.provider_order_id!==providerOrder.id)throw conflict('PAYMENT_ORDER_MISMATCH')
        return (await client.query(`UPDATE medicine_payments SET provider_order_id=$2,
          status=CASE WHEN status IN ('creating','uncertain') AND expires_at <= clock_timestamp() THEN 'expired'
            WHEN status IN ('creating','uncertain') THEN 'checkout_started' ELSE status END,
          updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,[id,providerOrder.id])).rows[0]
      })
    },
    async uncertain(id) { return (await databaseProvider().query("UPDATE medicine_payments SET status='uncertain',failure_code='PAYMENT_ORDER_UNCERTAIN',updated_at=clock_timestamp() WHERE id=$1 AND status='creating' RETURNING *",[id])).rows[0] },
    async cancel(id,patientId) {
      return transaction(async client=>{
        const row=await locked(client,id,patientId)
        if(['captured','reconciliation_required'].includes(row.status))return row
        return (await client.query("UPDATE medicine_payments SET status='cancelled',updated_at=clock_timestamp() WHERE id=$1 RETURNING *",[id])).rows[0]
      })
    },
    async capture(id,payment,info) {
      return transaction(async client=>{
        const row=await locked(client,id)
        if(!await event(client,info))return row
        if(row.provider_payment_id){if(row.provider_payment_id!==payment.id)throw conflict('PAYMENT_CONFLICT');return row}
        if(payment.orderId!==row.provider_order_id)throw conflict('PAYMENT_ORDER_MISMATCH')
        let order=null, failure=null
        const live=(await client.query('SELECT expires_at>clock_timestamp() AS live FROM medicine_payments WHERE id=$1',[id])).rows[0].live
        if(payment.amount!==Number(row.amount_paise)||payment.currency!==row.currency)failure='PAYMENT_AMOUNT_CURRENCY_MISMATCH'
        else if(!live||!['creating','uncertain','checkout_started'].includes(row.status))failure='PAYMENT_RESERVATION_EXPIRED_OR_RELEASED'
        else {
          await client.query('SAVEPOINT fulfill')
          try { order=(await executeMedicineCheckout(client,row.patient_id,row.idempotency_key,row.payload_hash,row.payload,{paymentId:id})).order }
          catch(error){ await client.query('ROLLBACK TO SAVEPOINT fulfill'); if(!(error instanceof AppError))throw error; failure=error.code }
        }
        return (await client.query(`UPDATE medicine_payments SET provider_payment_id=$2,captured_amount_paise=$3,
          status=$4,order_id=$5,failure_code=$6,refund_status=$7,captured_currency=$8,updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
        [id,payment.id,payment.amount,order?'captured':'reconciliation_required',order?.id??null,failure,order?'none':'refund_required',payment.currency])).rows[0]
      })
    },
    async failed(id,info) {
      return transaction(async client=>{
        await locked(client,id)
        if(!await event(client,info))return
        await client.query("UPDATE medicine_payments SET status='failed',failure_code='PAYMENT_FAILED',updated_at=clock_timestamp() WHERE id=$1 AND status IN ('creating','uncertain','checkout_started')",[id])
      })
    },
    async list(patientId){return (await databaseProvider().query('SELECT * FROM medicine_payments WHERE patient_id=$1 ORDER BY id DESC LIMIT 100',[patientId])).rows},
    async refunds() { return (await databaseProvider().query("SELECT * FROM medicine_payments WHERE refund_status<>'none' ORDER BY id DESC LIMIT 200")).rows },
    async beginRefund(id,adminId) {
      return transaction(async client=>{
        if(!(await client.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND is_enabled FOR SHARE",[adminId])).rows[0])throw new AppError(403,'ROLE_FORBIDDEN','Admin required.')
        const row=await locked(client,id)
        if(row.captured_currency!=='INR')throw conflict('REFUND_CURRENCY_REVIEW_REQUIRED')
        if(medicineRefundNeedsReview(row))throw conflict('REFUND_REVIEW_REQUIRED')
        if(!['refund_required','refund_failed'].includes(row.refund_status)||!row.provider_payment_id)throw conflict('REFUND_NOT_ELIGIBLE')
        return (await client.query(`UPDATE medicine_payments SET refund_status='refund_pending',
          provider_refund_id=NULL,refund_failure_code=NULL,updated_at=clock_timestamp()
          WHERE id=$1 RETURNING *`,[id])).rows[0]
      })
    },
    async refundResult(id,refund,info) {
      return transaction(async client=>{
        const row=await locked(client,id)
        if(!await event(client,info))return row
        if(row.refund_status==='none'||typeof refund.id!=='string'||!refund.id
          ||refund.id.length>100||refund.id!==refund.id.trim()
          ||!Number.isSafeInteger(refund.amount)||refund.amount<=0
          ||refund.paymentId!==row.provider_payment_id||refund.amount!==Number(row.captured_amount_paise)
          ||refund.currency!=='INR'||row.captured_currency!=='INR'
          ||row.failure_code==='PAYMENT_AMOUNT_CURRENCY_MISMATCH'
          ||!['pending','processed','failed'].includes(refund.status))throw conflict('REFUND_DETAILS_MISMATCH')
        if(row.provider_refund_id && row.provider_refund_id!==refund.id)throw conflict('REFUND_DETAILS_MISMATCH')
        if (row.refund_status === 'refunded') return row
        return (await client.query(`UPDATE medicine_payments SET provider_refund_id=$2,
          refund_status=CASE WHEN $3='processed' THEN 'refunded'
            WHEN $3='failed' THEN 'refund_failed' ELSE 'refund_pending' END,
          refund_failure_code=CASE WHEN $3='failed' THEN 'REFUND_DEFINITIVELY_FAILED' ELSE NULL END,
          updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,[id,refund.id,refund.status])).rows[0]
      })
    },
    async refundFailure(id,uncertain) { await databaseProvider().query(`UPDATE medicine_payments SET refund_status=$2,
      refund_failure_code=$3,updated_at=clock_timestamp() WHERE id=$1 AND refund_status='refund_pending'`,[id,uncertain?'refund_pending':'refund_failed',uncertain?'REFUND_OUTCOME_UNCERTAIN':'REFUND_DEFINITIVELY_REJECTED']) },
  }
}
export const medicinePaymentRepository=createMedicinePaymentRepository()
