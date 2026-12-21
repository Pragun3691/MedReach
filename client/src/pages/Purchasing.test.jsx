// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { MarketplaceCartProvider } from '../context/MarketplaceCartProvider.jsx'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { ProtectedRoute } from '../components/ProtectedRoute.jsx'
import { CartPage } from './CartPage.jsx'
import { CheckoutPage } from './CheckoutPage.jsx'
import { MedicineOrdersPage } from './MedicineOrdersPage.jsx'
import { MedicineOrderDetailPage } from './MedicineOrderDetailPage.jsx'
import { pendingCheckoutKey } from '../lib/checkout-attempt.js'

const api=vi.hoisted(()=>({getMedicine:vi.fn(),getMedicineEligibility:vi.fn(),previewMedicineCheckout:vi.fn(),resumeMedicinePayment:vi.fn(),cancelMedicinePayment:vi.fn(),placeMedicineOrder:vi.fn(),reconcileMedicineOrder:vi.fn(),getMedicineOrder:vi.fn(),listMedicineOrders:vi.fn(),cancelMedicineOrder:vi.fn()}))
vi.mock('../lib/api.js',async original=>({...await original(),listMedicinePayments:vi.fn().mockResolvedValue({payments:[]}),...api}))
vi.mock('../components/PublicHeader.jsx',()=>({PublicHeader:()=>null}))
vi.mock('../components/PublicFooter.jsx',()=>({PublicFooter:()=>null}))
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const product={id:'1',name:'Zora Fictional',nameHi:'ज़ोरा काल्पनिक',manufacturer:'Demo Labs',strength:'Demo',dosageForm:'tablet',sellingUnit:'tablet',price:'1.25',stockQuantity:10,isActive:true,prescriptionClassification:'otc'}
const order={id:'77',status:'placed',totalAmount:'2.50',createdAt:'2030-01-01T00:00:00Z',canCancel:true,simulated:true,confirmedAt:null,processingAt:null,shippedAt:null,deliveredAt:null,cancelledAt:null,cancellationReason:null,
  items:[{id:'5',medicineId:'1',medicineName:'Historical Demo',medicineNameHi:'ऐतिहासिक डेमो',manufacturer:'Old Labs',strength:'Old Demo',dosageForm:'tablet',sellingUnit:'tablet',quantity:2,unitPrice:'1.25',lineTotal:'2.50'}]}
function preview(items,unitPrice='1.25') { return {canPlaceOrder:true,total:unitPrice==='1.50'?'3.00':items[0].quantity===3?'3.75':'2.50',issues:[],items:items.map(item=>({...item,unitPrice,lineTotal:unitPrice==='1.50'?'3.00':item.quantity===3?'3.75':'2.50',issues:[]}))} }
let root,host,cart,entry,identity
function Probe(){const value=useMarketplaceCart();useEffect(()=>{cart=value},[value]);return <><Link to="/orders">History shortcut</Link><Link to="/checkout">Checkout shortcut</Link></>}
async function mount(path='/cart',role='patient',id=1){
  entry=path;identity={role,id};host=document.createElement('div');document.body.append(host);root=createRoot(host);await rerender(role,id)
}
async function rerender(role=identity.role,id=identity.id){identity={role,id};await act(async()=>root.render(<LanguageProvider><AuthContext.Provider value={{status:role?'authenticated':'anonymous',currentUser:role?{id,role,fullName:'Demo User'}:null}}><MemoryRouter initialEntries={[entry]}><MarketplaceCartProvider><Probe/><Routes>
  <Route path="/cart" element={<ProtectedRoute allowedRoles={['patient']}><CartPage/></ProtectedRoute>}/>
  <Route path="/checkout" element={<ProtectedRoute allowedRoles={['patient']}><CheckoutPage/></ProtectedRoute>}/>
  <Route path="/orders" element={<ProtectedRoute allowedRoles={['patient']}><MedicineOrdersPage/></ProtectedRoute>}/>
  <Route path="/orders/:orderId" element={<ProtectedRoute allowedRoles={['patient']}><MedicineOrderDetailPage/></ProtectedRoute>}/>
  <Route path="/login" element={<p>Sign in</p>}/>
  </Routes></MarketplaceCartProvider></MemoryRouter></AuthContext.Provider></LanguageProvider>))}
const button=text=>[...host.querySelectorAll('button')].find(node=>node.textContent===text)
async function click(text){await act(async()=>button(text).click())}
async function input(node,value){await act(async()=>{Object.getOwnPropertyDescriptor(node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}))})}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
beforeEach(()=>{
  localStorage.clear();localStorage.setItem('medreach.marketplace.cart.1',JSON.stringify([{medicineId:'1',quantity:2}]))
  for(const mock of Object.values(api))mock.mockReset()
  api.getMedicine.mockImplementation(id=>Promise.resolve({medicine:{...product,id}}))
  api.getMedicineEligibility.mockResolvedValue({items:[{medicineId:'1',available:true,stockQuantity:10,remainingQuantity:'10',prescriptions:[]}]})
  api.previewMedicineCheckout.mockImplementation(items=>Promise.resolve(preview(items)))
  api.placeMedicineOrder.mockResolvedValue({order,idempotentReplay:false})
  api.getMedicineOrder.mockResolvedValue({order})
  api.listMedicineOrders.mockResolvedValue({items:[order],total:21,limit:10,offset:0})
  api.cancelMedicineOrder.mockResolvedValue({order:{...order,status:'cancelled',canCancel:false}})
  vi.spyOn(window,'confirm').mockReturnValue(true)
})
afterEach(async()=>{if(root)await act(async()=>root.unmount());root=null;document.body.replaceChildren();vi.restoreAllMocks()})

describe('Patient purchasing routes',()=>{
  it('resumes a reserved payment after reload and consumes cart only after verified fulfillment',async()=>{
    const key='synthetic-pending-payment-key';localStorage.setItem(pendingCheckoutKey('1'),key)
    const response={resolved:true,payment:{id:'12',status:'checkout_started'},checkout:{orderId:'order_fixture'}}
    api.reconcileMedicineOrder.mockResolvedValue(response);api.resumeMedicinePayment.mockResolvedValue({order})
    await mount('/checkout');await click('Recover confirmed order')
    expect(api.resumeMedicinePayment).toHaveBeenCalled();expect(host.textContent).toContain('Medicine order #77');expect(cart.items).toEqual([])
  })
  it('releases an expired checkout without consuming cart or placing an unpaid order',async()=>{
    const key='synthetic-expired-payment-key';localStorage.setItem(pendingCheckoutKey('1'),key)
    api.reconcileMedicineOrder.mockResolvedValue({resolved:true,payment:{id:'12',status:'checkout_started',expiresAt:'2000-01-01T00:00:00Z'}})
    api.cancelMedicinePayment.mockResolvedValue({payment:{id:'12',status:'cancelled'},order:null})
    await mount('/checkout');await click('Recover confirmed order')
    expect(api.cancelMedicinePayment).toHaveBeenCalled();expect(cart.items[0].quantity).toBe(2);expect(api.placeMedicineOrder).not.toHaveBeenCalled();expect(localStorage.getItem(pendingCheckoutKey('1'))).toBeNull()
  })
  it('handles capture racing expiration cleanup as a confirmed order',async()=>{
    const key='synthetic-racing-payment-key';localStorage.setItem(pendingCheckoutKey('1'),key)
    api.reconcileMedicineOrder.mockResolvedValue({resolved:true,payment:{id:'12',status:'checkout_started',expiresAt:'2000-01-01T00:00:00Z'}})
    api.cancelMedicinePayment.mockResolvedValue({payment:{id:'12',status:'captured'},order})
    await mount('/checkout');await click('Recover confirmed order')
    expect(host.textContent).toContain('Medicine order #77');expect(cart.items).toEqual([])
  })

  it('recovers a committed lost-response order once and opens its owned detail without placing another order',async()=>{
    const key='synthetic-lost-checkout-key'
    localStorage.setItem(pendingCheckoutKey('1'),key)
    api.reconcileMedicineOrder.mockResolvedValue({resolved:true,order})
    await mount('/checkout');await click('Recover confirmed order')
    expect(api.reconcileMedicineOrder.mock.calls[0][0]).toBe(key)
    expect(api.reconcileMedicineOrder.mock.calls[0][2]).toBe('1')
    expect(api.placeMedicineOrder).not.toHaveBeenCalled()
    expect(cart.count).toBe(0);expect(localStorage.getItem(pendingCheckoutKey('1'))).toBeNull()
    expect(host.textContent).toContain('Medicine order #77')
  })
  it.each([false,'network'])('keeps the cart and marker when reconciliation is unresolved: %s',async outcome=>{
    const key='synthetic-unresolved-key'
    localStorage.setItem(pendingCheckoutKey('1'),key)
    if(outcome===false)api.reconcileMedicineOrder.mockResolvedValue({resolved:false})
    else api.reconcileMedicineOrder.mockRejectedValue(new Error('offline'))
    await mount('/checkout');await click('Recover confirmed order')
    expect(cart.count).toBe(2);expect(localStorage.getItem(pendingCheckoutKey('1'))).toBe(key)
    expect(api.placeMedicineOrder).not.toHaveBeenCalled()
    expect(button('Pay with Razorpay · Test Mode')).toBeUndefined()
  })
  it('retains one key through consecutive failed retries and sends the original Patient fence',async()=>{
    api.placeMedicineOrder.mockRejectedValueOnce({status:500}).mockRejectedValueOnce({status:401}).mockRejectedValueOnce({status:403,code:'CSRF_INVALID'}).mockRejectedValueOnce({status:409,code:'MARKETPLACE_ACCOUNT_CHANGED'}).mockResolvedValueOnce({order,idempotentReplay:true})
    await mount('/checkout');await click('Pay with Razorpay · Test Mode')
    const original=api.placeMedicineOrder.mock.calls[0][0]
    for(let i=0;i<3;i++){
      await click('Retry original checkout')
      expect(localStorage.getItem(pendingCheckoutKey('1'))).toBe(original.idempotencyKey)
      expect(button('Pay with Razorpay · Test Mode')).toBeUndefined()
    }
    await click('Retry original checkout')
    for(const call of api.placeMedicineOrder.mock.calls){expect(call[0]).toBe(original);expect(call[2]).toBe('1')}
    expect(cart.items).toEqual([])
  })
  it('retains the original checkout key when capture verification returns a conflict',async()=>{
    api.placeMedicineOrder.mockRejectedValueOnce({status:409,code:'PAYMENT_NOT_CAPTURED',uncertainOutcome:true})
    await mount('/checkout');await click('Pay with Razorpay · Test Mode')
    expect(localStorage.getItem(pendingCheckoutKey('1'))).toBe(api.placeMedicineOrder.mock.calls[0][0].idempotencyKey)
    expect(button('Retry original checkout')).toBeDefined()
    expect(cart.count).toBe(2)
  })
  it.each([{status:401},{status:403},{status:403,code:'CSRF_INVALID'}])('permits fresh review after a definitive initial rejection %j',async failure=>{
    api.placeMedicineOrder.mockRejectedValueOnce(failure)
    await mount('/checkout');await click('Pay with Razorpay · Test Mode')
    expect(localStorage.getItem(pendingCheckoutKey('1'))).toBeNull();expect(cart.count).toBe(2)
    await click('Review a fresh preview');await click('Pay with Razorpay · Test Mode')
    expect(api.placeMedicineOrder.mock.calls[0][0].idempotencyKey).not.toBe(api.placeMedicineOrder.mock.calls[1][0].idempotencyKey)
  })
  it('keeps an unresolved marker across navigation while an original request completes late',async()=>{
    const late=deferred();api.placeMedicineOrder.mockReturnValue(late.promise)
    await mount('/checkout');await click('Pay with Razorpay · Test Mode')
    const key=api.placeMedicineOrder.mock.calls[0][0].idempotencyKey
    await act(async()=>host.querySelector('a[href="/orders"]').click())
    expect(button('I checked my orders; start a new checkout')).toBeUndefined()
    await act(async()=>late.resolve({order}))
    expect(localStorage.getItem(pendingCheckoutKey('1'))).toBe(key);expect(cart.count).toBe(2)
    await act(async()=>host.querySelector('a[href="/checkout"]').click())
    expect(button('Pay with Razorpay · Test Mode')).toBeUndefined();expect(api.placeMedicineOrder).toHaveBeenCalledTimes(1)
  })
  it('never applies a recovered old-account replay to a newly selected account',async()=>{
    const late=deferred();api.placeMedicineOrder.mockRejectedValueOnce({status:500}).mockReturnValueOnce(late.promise)
    await mount('/checkout');await click('Pay with Razorpay · Test Mode');await click('Retry original checkout')
    const key=api.placeMedicineOrder.mock.calls[0][0].idempotencyKey
    await rerender('patient',2);await act(async()=>late.resolve({order,idempotentReplay:true}))
    expect(cart.items).toEqual([]);expect(localStorage.getItem(pendingCheckoutKey('1'))).toBe(key)
    expect(JSON.parse(localStorage.getItem('medreach.marketplace.cart.1'))).toEqual([{medicineId:'1',quantity:2}])
  })
  it.each([{status:401},{status:403},{status:403,code:'CSRF_INVALID'}])('retains an uncertain attempt after a later rejection %j and safely replays it',async failure=>{
    api.placeMedicineOrder.mockRejectedValueOnce(new TypeError('lost response')).mockRejectedValueOnce(failure).mockResolvedValueOnce({order,idempotentReplay:true})
    await mount('/checkout');await click('Pay with Razorpay · Test Mode')
    const original=api.placeMedicineOrder.mock.calls[0][0],marker=localStorage.getItem(pendingCheckoutKey('1'))
    await click('Retry original checkout')
    expect(localStorage.getItem(pendingCheckoutKey('1'))).toBe(marker)
    expect(cart.count).toBe(2)
    await click('Retry original checkout')
    expect(api.placeMedicineOrder.mock.calls.map(call=>call[0])).toEqual([original,original,original])
    expect(cart.items).toEqual([]);expect(localStorage.getItem(pendingCheckoutKey('1'))).toBeNull()
  })
  it.each(['/cart','/checkout','/orders','/orders/77'].flatMap(path=>[null,'doctor','admin'].map(role=>[path,role])))('protects %s from %s',async(path,role)=>{
    await mount(path,role);expect(host.textContent).toContain(role?'Role-protected area':'Sign in');expect(api.getMedicine).not.toHaveBeenCalled();expect(api.previewMedicineCheckout).not.toHaveBeenCalled();expect(api.getMedicineOrder).not.toHaveBeenCalled()
  })
  it('shows current products and exact estimated totals; updates quantities and removes items',async()=>{
    await mount();expect(host.textContent).toContain('Zora Fictional');expect(host.textContent).toContain('₹2.50');expect(host.querySelector('a[href="/checkout"]')).not.toBeNull()
    await input(host.querySelector('input[type=number]'),'3');expect(cart.items[0].quantity).toBe(3);expect(host.textContent).toContain('₹3.75')
    await click('Remove');expect(host.textContent).toContain('Your cart is empty');expect(cart.items).toEqual([])
  })
  it('confirms clearing the cart and preserves it when declined',async()=>{
    await mount();window.confirm.mockReturnValueOnce(false);await click('Clear cart');expect(cart.count).toBe(2);await click('Clear cart');expect(cart.count).toBe(0)
  })
  it('keeps the quantity input and keyboard focus while entering multiple digits',async()=>{
    await mount()
    const field=host.querySelector('input[type=number]')
    field.focus()
    for(const value of ['1','10','100','1000']){
      await input(field,value)
      expect(host.querySelector('input[type=number]')).toBe(field)
      expect(document.activeElement).toBe(field)
      expect(field.value).toBe(value)
      expect(cart.items[0].quantity).toBe(Number(value))
    }
    expect(api.getMedicine).toHaveBeenCalledTimes(1)
    expect(api.getMedicineEligibility).toHaveBeenCalledTimes(1)
    expect(button('Proceed to checkout').disabled).toBe(true)
    expect(host.textContent).toContain('Insufficient stock')
  })
  it('synchronizes an external quantity update without replacing the focused input',async()=>{
    await mount()
    const field=host.querySelector('input[type=number]')
    field.focus()
    await act(async()=>{
      localStorage.setItem('medreach.marketplace.cart.1',JSON.stringify([{medicineId:'1',quantity:5}]))
      window.dispatchEvent(new StorageEvent('storage',{key:'medreach.marketplace.cart.1'}))
    })
    expect(host.querySelector('input[type=number]')).toBe(field)
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('5')
    expect(host.textContent).toContain('₹6.25')
  })
  it('blocks checkout when a quantity edit is invalid',async()=>{await mount();await input(host.querySelector('input[type=number]'),'1001');expect(button('Proceed to checkout').disabled).toBe(true);expect(cart.items[0].quantity).toBe(2)})
  it.each(['missing','inactive','stock','prescription'])('preserves invalid cart products: %s',async kind=>{
    if(kind==='missing')api.getMedicine.mockRejectedValue({status:404})
    else api.getMedicine.mockResolvedValue({medicine:{...product,isActive:kind!=='inactive',stockQuantity:kind==='stock'?0:10,prescriptionClassification:kind==='prescription'?'prescription_only':'otc'}})
    if(kind==='prescription')api.getMedicineEligibility.mockResolvedValue({items:[{medicineId:'1',available:true,remainingQuantity:'0'}]})
    await mount();expect(host.querySelector('[role=alert]')).not.toBeNull();expect(button('Proceed to checkout').disabled).toBe(true);expect(cart.items).toHaveLength(1)
  })
  it('handles catalog errors with retry',async()=>{api.getMedicine.mockRejectedValueOnce(new Error('offline'));await mount();expect(host.textContent).toContain('We could not load');await click('Try again');expect(host.textContent).toContain('Zora Fictional')})
  it('shows server preview issues and prevents confirmation',async()=>{
    api.previewMedicineCheckout.mockResolvedValue({...preview([{medicineId:'1',quantity:2}]),canPlaceOrder:false,items:[{medicineId:'1',quantity:2,unitPrice:'1.25',lineTotal:'2.50',issues:['INSUFFICIENT_STOCK','PRESCRIPTION_ELIGIBILITY_INSUFFICIENT']}]})
    await mount('/checkout');expect(host.textContent).toContain('Insufficient stock');expect(button('Pay with Razorpay · Test Mode').disabled).toBe(true)
  })
  it('handles preview network errors',async()=>{api.previewMedicineCheckout.mockRejectedValue(new Error('offline'));await mount('/checkout');expect(host.textContent).toContain('We could not load');expect(button('Pay with Razorpay · Test Mode').disabled).toBe(true)})
  it('ignores out-of-order preview responses after cart changes',async()=>{
    const old=deferred(),newer=deferred();api.previewMedicineCheckout.mockReturnValueOnce(old.promise).mockReturnValueOnce(newer.promise)
    await mount('/checkout');await act(async()=>cart.update('1',3));expect(button('Pay with Razorpay · Test Mode').disabled).toBe(true)
    await act(async()=>newer.resolve(preview([{medicineId:'1',quantity:3}])));expect(host.textContent).toContain('₹3.75')
    await act(async()=>old.resolve(preview([{medicineId:'1',quantity:2}])));expect(host.textContent).not.toContain('₹2.50')
    await click('Pay with Razorpay · Test Mode');expect(api.placeMedicineOrder.mock.calls[0][0].items[0].quantity).toBe(3)
  })
  it('prevents duplicate clicks and navigates only after confirmed success',async()=>{
    const pending=deferred();api.placeMedicineOrder.mockReturnValue(pending.promise)
    await mount('/checkout');const confirm=button('Pay with Razorpay · Test Mode');await act(async()=>{confirm.click();confirm.click()})
    expect(api.placeMedicineOrder).toHaveBeenCalledTimes(1);expect(cart.count).toBe(2);expect(host.textContent).not.toContain('Medicine order #77')
    await act(async()=>pending.resolve({order,idempotentReplay:false}));expect(host.textContent).toContain('Medicine order #77');expect(cart.items).toEqual([])
  })
  it('reuses the exact frozen key and payload after an uncertain failure and preserves unrelated cart edits',async()=>{
    api.placeMedicineOrder.mockRejectedValueOnce(new TypeError('network')).mockResolvedValue({order,idempotentReplay:true})
    await mount('/checkout');await click('Pay with Razorpay · Test Mode');expect(cart.count).toBe(2);expect(host.textContent).toContain('outcome is uncertain')
    const payload=api.placeMedicineOrder.mock.calls[0][0]
    await act(async()=>{cart.add('1',1);cart.add('2',1)})
    await click('Retry original checkout');expect(api.placeMedicineOrder.mock.calls[1][0]).toBe(payload)
    expect(cart.items).toEqual([{medicineId:'1',quantity:1},{medicineId:'2',quantity:1}])
  })
  it('requires fresh price review and a new explicit confirmation after a price conflict',async()=>{
    api.placeMedicineOrder.mockRejectedValueOnce({status:409,code:'CHECKOUT_PRICE_CHANGED'}).mockResolvedValue({order})
    api.previewMedicineCheckout.mockResolvedValueOnce(preview([{medicineId:'1',quantity:2}])).mockResolvedValue(preview([{medicineId:'1',quantity:2}],'1.50'))
    await mount('/checkout');await click('Pay with Razorpay · Test Mode');expect(cart.count).toBe(2);expect(button('Pay with Razorpay · Test Mode').disabled).toBe(true);expect(host.textContent).toContain('Prices changed')
    await click('Review a fresh preview');expect(host.textContent).toContain('₹3.00');expect(api.placeMedicineOrder).toHaveBeenCalledTimes(1)
    await click('Pay with Razorpay · Test Mode');expect(api.placeMedicineOrder.mock.calls[1][0]).toMatchObject({expectedTotalAmount:'3.00',items:[{expectedUnitPrice:'1.50'}]})
    expect(api.placeMedicineOrder.mock.calls[1][0].idempotencyKey).not.toBe(api.placeMedicineOrder.mock.calls[0][0].idempotencyKey)
  })
  it('preserves the cart after stock conflicts',async()=>{api.placeMedicineOrder.mockRejectedValue({status:409,code:'INSUFFICIENT_STOCK'});await mount('/checkout');await click('Pay with Razorpay · Test Mode');expect(cart.count).toBe(2);expect(host.textContent).toContain('Insufficient stock');expect(localStorage.getItem(pendingCheckoutKey('1'))).toBeNull()})
  it('keeps the same request after a server failure and blocks order submission if safe retry storage fails',async()=>{
    api.placeMedicineOrder.mockRejectedValue({status:500});await mount('/checkout');await click('Pay with Razorpay · Test Mode');await click('Retry original checkout')
    expect(api.placeMedicineOrder.mock.calls[1][0]).toBe(api.placeMedicineOrder.mock.calls[0][0]);expect(cart.count).toBe(2)
  })
  it('does not submit when it cannot durably mark the attempt',async()=>{
    await mount('/checkout');vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('blocked')})
    await click('Pay with Razorpay · Test Mode');expect(api.placeMedicineOrder).not.toHaveBeenCalled();expect(host.textContent).toContain('Safe retry storage is unavailable')
  })
  it('keeps a review marker if confirmed success cannot persist cart cleanup',async()=>{
    const pending=deferred();api.placeMedicineOrder.mockReturnValue(pending.promise)
    await mount('/checkout');await click('Pay with Razorpay · Test Mode')
    vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('blocked')})
    await act(async()=>pending.resolve({order}));expect(host.textContent).toContain('Medicine order #77');expect(localStorage.getItem(pendingCheckoutKey('1'))).not.toBeNull()
  })
  it('blocks a new attempt after reload loses the retry payload and directs to order history',async()=>{
    localStorage.setItem(pendingCheckoutKey('1'),'earlier-uncertain-key')
    await mount('/checkout');expect(host.textContent).toContain('checkout remains unresolved');expect(button('Pay with Razorpay · Test Mode')).toBeUndefined();expect(api.placeMedicineOrder).not.toHaveBeenCalled()
    await act(async()=>host.querySelector('a[href="/orders"]').click());expect(host.textContent).toContain('My Orders');expect(button('I checked my orders; start a new checkout')).toBeUndefined()
    expect(localStorage.getItem(pendingCheckoutKey('1'))).toBe('earlier-uncertain-key')
  })
  it('checks fresh storage before confirming and invalidates stale cart state',async()=>{
    await mount('/checkout');localStorage.setItem('medreach.marketplace.cart.1',JSON.stringify([{medicineId:'1',quantity:3}]))
    await click('Pay with Razorpay · Test Mode');expect(api.placeMedicineOrder).not.toHaveBeenCalled();expect(cart.count).toBe(3);expect(button('Pay with Razorpay · Test Mode').disabled).toBe(true)
  })
  it('isolates accounts during a pending submission and retains the old account review marker',async()=>{
    const pending=deferred();api.placeMedicineOrder.mockReturnValue(pending.promise)
    localStorage.setItem('medreach.marketplace.cart.2',JSON.stringify([{medicineId:'2',quantity:4}]))
    await mount('/checkout');await click('Pay with Razorpay · Test Mode');await rerender('patient',2)
    await act(async()=>pending.resolve({order,idempotentReplay:false}));expect(cart.items).toEqual([{medicineId:'2',quantity:4}]);expect(localStorage.getItem(pendingCheckoutKey('1'))).not.toBeNull();expect(host.textContent).not.toContain('Medicine order #77')
  })
  it('filters and paginates owned order history',async()=>{
    await mount('/orders');expect(host.textContent).toContain('Historical Demo');expect(host.textContent).toContain('₹2.50')
    await act(async()=>{host.querySelector('select').value='cancelled';host.querySelector('select').dispatchEvent(new Event('change',{bubbles:true}))})
    expect(api.listMedicineOrders.mock.lastCall[0]).toMatchObject({status:'cancelled',offset:0})
    await click('Next');expect(api.listMedicineOrders.mock.lastCall[0].offset).toBe(10)
  })
  it('shows empty and unavailable orders safely',async()=>{
    api.listMedicineOrders.mockResolvedValue({items:[],total:0});await mount('/orders');expect(host.textContent).toContain('No medicine orders')
  })
  it('renders historical details and timeline without fetching live catalog prices',async()=>{await mount('/orders/77');expect(host.textContent).toContain('Historical Demo');expect(host.textContent).toContain('₹1.25');expect(host.querySelector('[aria-label="Simulated order progress"]')).not.toBeNull();expect(api.getMedicine).not.toHaveBeenCalled()})
  it('handles nonexistent and foreign order errors identically',async()=>{api.getMedicineOrder.mockRejectedValue({status:404});await mount('/orders/77');expect(host.textContent).toContain('Order not found or unavailable');expect(button('Cancel order')).toBeUndefined()})
  it('requires explicit cancellation confirmation and refreshes details',async()=>{
    await mount('/orders/77');await click('Cancel order');expect(button('Confirm cancellation').disabled).toBe(true)
    await act(async()=>host.querySelector('input[type=checkbox]').click());await input(host.querySelector('textarea'),'Demo reason')
    api.getMedicineOrder.mockResolvedValue({order:{...order,status:'cancelled',canCancel:false,cancelledAt:'2030-01-02T00:00Z',cancellationReason:'Demo reason'}})
    await click('Confirm cancellation');expect(api.cancelMedicineOrder.mock.calls[0].slice(0,2)).toEqual(['77','Demo reason']);expect(host.textContent).toContain('Cancelled');expect(button('Cancel order')).toBeUndefined()
  })
  it('does not offer cancellation when the backend disallows it',async()=>{api.getMedicineOrder.mockResolvedValue({order:{...order,status:'shipped',canCancel:false}});await mount('/orders/77');expect(button('Cancel order')).toBeUndefined()})
  it('prevents repeated cancellation submissions',async()=>{
    const pending=deferred();api.cancelMedicineOrder.mockReturnValue(pending.promise)
    await mount('/orders/77');await click('Cancel order');await act(async()=>host.querySelector('input[type=checkbox]').click())
    const submit=button('Confirm cancellation');await act(async()=>{submit.click();submit.click()});expect(api.cancelMedicineOrder).toHaveBeenCalledTimes(1)
    await act(async()=>pending.resolve({order:{...order,status:'cancelled'}}))
  })
  it('handles cancellation conflicts by refreshing backend authority',async()=>{
    api.cancelMedicineOrder.mockRejectedValue({status:409,code:'MEDICINE_ORDER_STATE_CONFLICT'});await mount('/orders/77');await click('Cancel order');await act(async()=>host.querySelector('input[type=checkbox]').click())
    api.getMedicineOrder.mockResolvedValue({order:{...order,status:'confirmed',canCancel:false}})
    await click('Confirm cancellation');expect(host.textContent).toContain('order status changed');expect(button('Cancel order')).toBeUndefined()
  })
  it.each(['/cart','/checkout','/orders','/orders/77'])('renders purchasing page in Hindi: %s',async path=>{localStorage.setItem('medreach.language','hi');await mount(path);expect(host.textContent).toContain('सिमुलेशन');expect(host.textContent).not.toContain('Your medicine cart');if(path==='/orders/77')expect(host.textContent).toContain('ऐतिहासिक डेमो')})
})
