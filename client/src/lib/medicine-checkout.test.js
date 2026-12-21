// @vitest-environment jsdom
import { beforeEach,afterEach,describe,expect,it,vi } from 'vitest'
import { openMedicineCheckout } from './medicine-checkout.js'
import { loadRazorpayCheckout } from './razorpay.js'
vi.mock('./razorpay.js',()=>({loadRazorpayCheckout:vi.fn()}))
let options,gateway,api
const result={payment:{id:'9007199254740993'},checkout:{keyId:'rzp_test_fixture',orderId:'order_fixture',amountPaise:250,currency:'INR',mode:'test'}}
beforeEach(()=>{
  api={verify:vi.fn().mockResolvedValue({order:{id:'10'}}),cancel:vi.fn().mockResolvedValue({payment:{status:'cancelled'}})}
  gateway={open:vi.fn(),on:vi.fn(),close:vi.fn()}
  loadRazorpayCheckout.mockResolvedValue(function(config){options=config;return gateway})
})
afterEach(()=>vi.clearAllMocks())
const flush=async()=>{await Promise.resolve();await Promise.resolve()}
describe('medicine Test Mode gateway boundary',()=>{
  it('uses server amounts and forwards hints exclusively to authoritative verification',async()=>{
    const pending=openMedicineCheckout(api,result,undefined,'7');await flush()
    expect(options).toMatchObject({key:'rzp_test_fixture',order_id:'order_fixture',amount:250,currency:'INR'})
    await options.handler({razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',razorpay_signature:'signature'})
    expect(await pending).toEqual({order:{id:'10'}})
    expect(api.verify).toHaveBeenCalledWith({razorpayOrderId:'order_fixture',razorpayPaymentId:'pay_fixture',razorpaySignature:'signature'},undefined,'7')
  })
  it('does not mistake a captured reconciliation response for a fulfilled order',async()=>{
    api.verify.mockResolvedValue({payment:{status:'reconciliation_required',refundStatus:'refund_required'},order:null})
    const pending=openMedicineCheckout(api,result);await flush();await options.handler({})
    expect((await pending).order).toBeNull()
  })
  it('waits for server cancellation before releasing the checkout marker',async()=>{
    const pending=openMedicineCheckout(api,result);const rejected=expect(pending).rejects.toMatchObject({code:'medicinePaymentCancelled',paymentReleased:true});await flush();await options.modal.ondismiss();await rejected
    expect(api.cancel).toHaveBeenCalledWith(result.payment.id,undefined,undefined);expect(api.verify).not.toHaveBeenCalled()
  })
  it('distinguishes a gateway failure from voluntary dismissal',async()=>{
    const pending=openMedicineCheckout(api,result),rejected=expect(pending).rejects.toMatchObject({code:'medicinePaymentFailed',paymentReleased:true})
    await flush();await gateway.on.mock.calls.find(([event])=>event==='payment.failed')[1]();await rejected
  })
  it('preserves ambiguity when cancellation response is lost',async()=>{
    api.cancel.mockRejectedValue(new Error('Lost cancellation response'))
    const pending=openMedicineCheckout(api,result);const rejected=expect(pending).rejects.toThrow('Lost cancellation response');await flush();await options.modal.ondismiss();await rejected
  })
  it('returns an order captured by a webhook racing modal dismissal',async()=>{
    api.cancel.mockResolvedValue({order:{id:'10'}})
    const pending=openMedicineCheckout(api,result);await flush();await options.modal.ondismiss();expect((await pending).order.id).toBe('10')
  })
  it('does not cancel while verification is in progress',async()=>{
    let finish;api.verify.mockReturnValue(new Promise(resolve=>{finish=resolve}))
    const pending=openMedicineCheckout(api,result);await flush();const verification=options.handler({});await options.modal.ondismiss();expect(api.cancel).not.toHaveBeenCalled();finish({order:{id:'10'}});await verification;await pending
  })
  it('retains verification failure for recovery rather than reporting success',async()=>{
    api.verify.mockRejectedValue(Object.assign(new Error('Invalid signature'),{code:'PAYMENT_SIGNATURE_INVALID'}))
    const pending=openMedicineCheckout(api,result);const rejected=expect(pending).rejects.toMatchObject({code:'PAYMENT_SIGNATURE_INVALID',uncertainOutcome:true});await flush();await options.handler({});await rejected
  })
  it('does not reopen the gateway for an already fulfilled result',async()=>{
    expect(await openMedicineCheckout(api,{order:{id:'10'}})).toEqual({order:{id:'10'}});expect(loadRazorpayCheckout).not.toHaveBeenCalled()
  })
  it('closes on account-scope abort and ignores subsequent provider callbacks',async()=>{
    const controller=new AbortController(),pending=openMedicineCheckout(api,result,controller.signal,'7'),rejected=expect(pending).rejects.toMatchObject({name:'AbortError'})
    await flush();controller.abort();await rejected;expect(gateway.close).toHaveBeenCalled();await options.handler({});expect(api.verify).not.toHaveBeenCalled()
  })
  it('never opens the gateway after an account change during script loading',async()=>{
    const controller=new AbortController();controller.abort()
    await expect(openMedicineCheckout(api,result,controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(loadRazorpayCheckout).not.toHaveBeenCalled()
  })
})
