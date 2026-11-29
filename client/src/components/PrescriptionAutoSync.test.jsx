// @vitest-environment jsdom
import { act, StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Link, MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { MarketplaceCartProvider } from '../context/MarketplaceCartProvider.jsx'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { PrescriptionAutoSync } from './PrescriptionAutoSync.jsx'
import { CartPage } from '../pages/CartPage.jsx'
import { cartStorageKey } from '../lib/marketplace-cart.js'
import { finishCheckout, pendingCheckoutKey } from '../lib/checkout-attempt.js'

const api=vi.hoisted(()=>({listPrescriptionSync:vi.fn(),getMedicine:vi.fn(),getMedicineEligibility:vi.fn(),placeMedicineOrder:vi.fn(),previewMedicineCheckout:vi.fn(),cancelMedicineOrder:vi.fn()}))
vi.mock('../lib/api.js',async original=>({...await original(),...api}))
vi.mock('./PublicHeader.jsx',()=>({PublicHeader:()=>null}))
vi.mock('./PublicFooter.jsx',()=>({PublicFooter:()=>null}))
globalThis.IS_REACT_ACT_ENVIRONMENT=true
let roots,hosts,carts,clock,elapsed,originalLocks
const row=(overrides={})=>({consultationId:'10',appointmentId:'20',prescriptionItemId:'30',medicineId:'40',authorizedQuantity:5,completedAt:new Date(clock-3600000).toISOString(),expiresAt:new Date(clock+29*86400000).toISOString(),available:true,stockQuantity:10,requiresPrescription:true,remainingQuantity:'5',aggregateRemainingQuantity:'5',...overrides})
const page=(items=[row()])=>({patientId:'1',items,hasMore:false,nextAfter:null,evaluatedAt:new Date(clock).toISOString()})
function locks(){
  const queues=new Map()
  return {request:vi.fn((name,options,callback)=>{
    const work=callback??options
    if(callback&&options.ifAvailable&&queues.has(name))return Promise.resolve().then(()=>work(null))
    const previous=queues.get(name)??Promise.resolve(),result=previous.then(()=>work({name})),tail=result.catch(()=>{})
    queues.set(name,tail)
    return result.finally(()=>{if(queues.get(name)===tail)queues.delete(name)})
  })}
}
function Probe({index}){const cart=useMarketplaceCart();useEffect(()=>{carts[index]=cart},[cart,index]);return <><output>{cart.count}</output><Link to="/cart">Open cart</Link></>}
async function mount({index=0,id='1',role='patient',path='/cart',cartPage=false,strict=false}={}){
  if(!roots[index]){hosts[index]=document.createElement('div');document.body.append(hosts[index]);roots[index]=createRoot(hosts[index])}
  const content=<LanguageProvider><AuthContext.Provider value={{status:role?'authenticated':'anonymous',currentUser:role?{id,role}:null}}><MemoryRouter initialEntries={[path]}><MarketplaceCartProvider><PrescriptionAutoSync/><Probe index={index}/>{cartPage&&<CartPage/>}</MarketplaceCartProvider></MemoryRouter></AuthContext.Provider></LanguageProvider>
  await act(async()=>roots[index].render(strict?<StrictMode>{content}</StrictMode>:content))
}
const saved=(id='1')=>JSON.parse(localStorage.getItem(cartStorageKey(id)))
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}}
async function focus(){clock+=2000;elapsed+=2000;await act(async()=>window.dispatchEvent(new Event('focus')))}
beforeEach(()=>{
  roots=[];hosts=[];carts=[];clock=Date.now();vi.spyOn(Date,'now').mockImplementation(()=>clock);localStorage.clear()
  elapsed=0;vi.spyOn(performance,'now').mockImplementation(()=>elapsed)
  originalLocks=Object.getOwnPropertyDescriptor(navigator,'locks');Object.defineProperty(navigator,'locks',{configurable:true,value:locks()})
  for(const mock of Object.values(api))mock.mockReset()
  api.listPrescriptionSync.mockImplementation(()=>Promise.resolve(page()))
  api.getMedicine.mockResolvedValue({medicine:{id:'40',name:'Fictional Demo',price:'1.25',stockQuantity:10,isActive:true,prescriptionClassification:'prescription_only',sellingUnit:'tablet'}})
  api.getMedicineEligibility.mockResolvedValue({items:[{medicineId:'40',available:true,stockQuantity:10,remainingQuantity:'10'}]})
})
afterEach(async()=>{
  for(const root of roots)if(root)await act(async()=>root.unmount())
  if(originalLocks)Object.defineProperty(navigator,'locks',originalLocks);else Reflect.deleteProperty(navigator,'locks')
  document.body.replaceChildren();vi.restoreAllMocks()
})
describe('automatic Patient prescription cart synchronization',()=>{
  it('accepts an empty owned result without Web Locks or a browser-storage write',async()=>{
    Object.defineProperty(navigator,'locks',{configurable:true,value:undefined})
    api.listPrescriptionSync.mockResolvedValue(page([]))
    await mount()
    expect(api.listPrescriptionSync).toHaveBeenCalledOnce()
    expect(hosts[0].querySelector('[role=alert]')).toBeNull()
    expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
  })
  it('clears a transient failure after a valid empty retry without changing the cart',async()=>{
    api.listPrescriptionSync.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(page([]))
    await mount();expect(hosts[0].textContent).toContain('could not be checked')
    await focus();expect(hosts[0].textContent).not.toContain('could not be checked')
    expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
  })
  it('still retries after the browser wall clock moves backwards during the session',async()=>{
    const response=page()
    api.listPrescriptionSync.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(response)
    await mount();expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
    clock-=60*86400000;await focus()
    expect(api.listPrescriptionSync).toHaveBeenCalledTimes(2);expect(saved().items[0].quantity).toBe(5)
  })
  it.each([-86400000,31*86400000])('uses server evaluation time despite browser wall clock skew %s',async skew=>{
    const serverTime=clock, response={...page([row({completedAt:new Date(serverTime-1000).toISOString()})]),evaluatedAt:new Date(serverTime).toISOString()}
    clock+=skew;api.listPrescriptionSync.mockResolvedValue(response)
    await mount();expect(saved().items).toEqual([{medicineId:'40',quantity:5}])
    await focus();expect(saved().items[0].quantity).toBe(5)
  })
  it.each([undefined,null,'bad','2030-02-30T00:00:00.000Z',0])('rejects malformed evaluation time %s without markers and safely retries',async evaluatedAt=>{
    api.listPrescriptionSync.mockResolvedValueOnce({...page(),evaluatedAt})
    await mount();expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
    await focus();expect(saved().processed).toEqual(['10:30']);expect(saved().items[0].quantity).toBe(5)
  })
  it('rejects a changed Patient on a later page without committing the earlier page',async()=>{
    api.listPrescriptionSync.mockResolvedValueOnce({...page(),hasMore:true,nextAfter:'30'}).mockResolvedValueOnce({...page([row({prescriptionItemId:'31'})]),patientId:'2'})
    await mount();expect(localStorage.getItem(cartStorageKey('1'))).toBeNull();expect(localStorage.getItem(cartStorageKey('2'))).toBeNull()
  })
  it('rechecks the response identity inside a queued protected cart update',async()=>{
    api.listPrescriptionSync.mockResolvedValue(page([]));await mount()
    const gate=deferred(),evaluation=page()
    const hold=navigator.locks.request('medreach-cart-1',()=>gate.promise)
    let update
    await act(async()=>{update=carts[0].synchronize([row()],evaluation);await Promise.resolve();evaluation.patientId='2';gate.resolve();await hold;await update})
    expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
  })
  it('rejects a response for a different shared-cookie Patient while React still displays the old account',async()=>{
    api.listPrescriptionSync.mockResolvedValue({...page(),patientId:'2'})
    await mount({id:'1'})
    expect(carts[0].items).toEqual([]);expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
  })
  it('recovers from StrictMode effect cleanup by replacing the aborted request without duplicate writes',async()=>{
    api.listPrescriptionSync.mockImplementation(({signal})=>new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true})
      queueMicrotask(()=>{if(!signal.aborted)resolve(page())})
    }))
    await mount({strict:true})
    expect(carts[0].items).toEqual([{medicineId:'40',quantity:5}]);expect(saved().processed).toEqual(['10:30'])
  })
  it('adds after completion on return-to-app, coalesces events and never orders, previews or cancels',async()=>{
    api.listPrescriptionSync.mockResolvedValueOnce(page([]))
    await mount();expect(carts[0].items).toEqual([])
    clock+=2000;elapsed+=2000;await act(async()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'))})
    expect(api.listPrescriptionSync).toHaveBeenCalledTimes(2)
    expect(carts[0].items).toEqual([{medicineId:'40',quantity:5}]);expect(saved().processed).toEqual(['10:30'])
    expect(hosts[0].textContent).toContain('purchase only if you choose')
    for(const name of ['placeMedicineOrder','previewMedicineCheckout','cancelMedicineOrder'])expect(api[name]).not.toHaveBeenCalled()
  })
  it.each(['doctor','admin',null])('does not read or synchronize for %s',async role=>{
    await mount({role});expect(api.listPrescriptionSync).not.toHaveBeenCalled();expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
  })
  it('does not duplicate or repeat the success banner after refresh or logout/login',async()=>{
    await mount();const first=saved();await focus();expect(saved()).toEqual(first)
    await mount({role:null});await mount();expect(saved()).toEqual(first)
    expect(hosts[0].textContent).not.toContain('have been added')
    await act(async()=>roots[0].unmount());roots[0]=null;await mount();expect(saved()).toEqual(first)
  })
  it('ignores an old account response after switching Patients',async()=>{
    const old=deferred();api.listPrescriptionSync.mockReturnValueOnce(old.promise).mockResolvedValueOnce(page([]))
    await mount();await mount({id:'2'});await act(async()=>old.resolve(page()))
    expect(carts[0].items).toEqual([]);expect(localStorage.getItem(cartStorageKey('1'))).toBeNull();expect(localStorage.getItem(cartStorageKey('2'))).toBeNull()
  })
  it('serializes two tabs and ordinary manual edits with the same atomic cart envelope',async()=>{
    const simultaneous=deferred();api.listPrescriptionSync.mockReturnValue(simultaneous.promise)
    await mount();await mount({index:1});await act(async()=>simultaneous.resolve(page()))
    expect(saved().items).toEqual([{medicineId:'40',quantity:5}]);expect(saved().processed).toEqual(['10:30'])
    await act(async()=>Promise.all([carts[1].add('99',2),carts[0].synchronize([row()],page())]))
    expect(saved().items).toEqual([{medicineId:'40',quantity:5},{medicineId:'99',quantity:2}]);expect(saved().processed).toEqual(['10:30'])
    expect(navigator.locks.request.mock.calls.some(call=>call[0]==='medreach-cart-1')).toBe(true)
    expect(navigator.locks.request.mock.calls.some(call=>call[0]==='medreach-checkout-1')).toBe(true)
  })
  it.each(['remove','clear','consume'])('preserves processed markers after %s so an old prescription does not refill the cart',async operation=>{
    await mount()
    await act(async()=>operation==='consume'?carts[0].consume([{medicineId:'40',quantity:5}]):operation==='clear'?carts[0].clear():carts[0].remove('40'))
    await focus();expect(carts[0].items).toEqual([]);expect(saved().processed).toEqual(['10:30']);expect(saved().automatic).toEqual({})
  })
  it('defers on the checkout page and while a pending/frozen attempt exists, then resumes on resolution',async()=>{
    await mount({path:'/checkout'});expect(api.listPrescriptionSync).not.toHaveBeenCalled()
    localStorage.setItem(pendingCheckoutKey('1'),'pending-attempt')
    await act(async()=>hosts[0].querySelector('a').click());expect(api.listPrescriptionSync).not.toHaveBeenCalled()
    await act(async()=>finishCheckout('1','pending-attempt'))
    expect(carts[0].items).toEqual([{medicineId:'40',quantity:5}])
  })
  it('does not commit a response when checkout begins while it is loading',async()=>{
    const pending=deferred();api.listPrescriptionSync.mockReturnValueOnce(pending.promise)
    await mount();localStorage.setItem(pendingCheckoutKey('1'),'frozen-attempt')
    await act(async()=>pending.resolve(page()))
    expect(carts[0].items).toEqual([]);expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
    await act(async()=>finishCheckout('1','frozen-attempt'))
    expect(carts[0].items).toHaveLength(1)
  })
  it('retries transient read failures safely without writing premature markers',async()=>{
    api.listPrescriptionSync.mockRejectedValueOnce(new Error('synthetic transient error'))
    await mount();expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
    const retry=[...hosts[0].querySelectorAll('button')].find(button=>button.textContent==='Try again')
    await act(async()=>retry.click());expect(carts[0].items).toHaveLength(1);expect(saved().processed).toHaveLength(1)
  })
  it('does not publish unpersisted automatic items when the atomic storage write fails',async()=>{
    const original=Storage.prototype.setItem
    const write=vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(key,value){if(key===cartStorageKey('1'))throw new Error('synthetic quota failure');return original.call(this,key,value)})
    await mount();expect(carts[0].items).toEqual([]);expect(localStorage.getItem(cartStorageKey('1'))).toBeNull()
    write.mockRestore();await act(async()=>[...hosts[0].querySelectorAll('button')].find(button=>button.textContent==='Try again').click())
    expect(carts[0].items[0].quantity).toBe(5)
  })
  it('keeps intentional manual additions available after automatic opt-out and reports unavailable products once',async()=>{
    await mount();await act(async()=>carts[0].remove('40'));await act(async()=>carts[0].add('40',2,5));await focus()
    expect(carts[0].items).toEqual([{medicineId:'40',quantity:2}]);expect(saved().automatic).toEqual({});expect(saved().processed).toEqual(['10:30'])
    api.listPrescriptionSync.mockResolvedValue(page([row({medicineId:'41',prescriptionItemId:'31',available:false,stockQuantity:0,remainingQuantity:'0',aggregateRemainingQuantity:'0'})]))
    await focus();expect(hosts[0].textContent).toContain('No additional medicines were added');expect(hosts[0].textContent).toContain('Some quantities were not added')
    await act(async()=>[...hosts[0].querySelectorAll('button')].find(button=>button.textContent==='Dismiss').click());await focus()
    expect(hosts[0].textContent).not.toContain('No additional medicines were added')
  })
  it('fails closed on corrupted sync history but retains manual cart operations',async()=>{
    localStorage.setItem(cartStorageKey('1'),JSON.stringify({version:2,items:[{medicineId:'99',quantity:2}],automatic:{},processed:['invalid']}))
    await mount();expect(carts[0].items).toEqual([{medicineId:'99',quantity:2}]);expect(hosts[0].textContent).toContain('history is invalid or full')
    await act(async()=>carts[0].add('98',1));expect(saved().autoBlocked).toBe(true);expect(saved().items).toHaveLength(2)
  })
  it('disables automatic writes without Web Locks while keeping manual shopping usable',async()=>{
    Reflect.deleteProperty(navigator,'locks');await mount()
    expect(api.listPrescriptionSync).toHaveBeenCalledOnce();expect(hosts[0].textContent).toContain('without Web Locks')
    await act(async()=>carts[0].add('99',2));expect(carts[0].items).toEqual([{medicineId:'99',quantity:2}])
  })
  it('combines bounded pages before merging while respecting the same aggregate ceiling',async()=>{
    api.listPrescriptionSync.mockResolvedValueOnce({...page(),hasMore:true,nextAfter:'30'}).mockResolvedValueOnce(page([row({consultationId:'11',prescriptionItemId:'31',aggregateRemainingQuantity:'10'})]))
    // Both per-page aggregate ceilings are the same authoritative aggregate, not additive.
    await mount();expect(api.listPrescriptionSync.mock.calls[1][0]).toMatchObject({after:'30'})
    expect(saved().items[0].quantity).toBe(5)
  })
  it('does not commit the first page if a later page fails or repeats its cursor',async()=>{
    api.listPrescriptionSync.mockResolvedValue({...page(),hasMore:true,nextAfter:'30'})
    await mount();expect(localStorage.getItem(cartStorageKey('1'))).toBeNull();expect(hosts[0].textContent).toContain('could not be checked')
  })
  it('renders localized source quantities and keeps a single focused checkout line after manual quantity edits',async()=>{
    localStorage.setItem('medreach.language','hi');await mount({cartPage:true})
    expect(hosts[0].textContent).toContain('आपके पर्चे से');expect(hosts[0].textContent).toContain('केवल अपनी इच्छा से खरीदें')
    await act(async()=>carts[0].add('40',2));expect(hosts[0].querySelectorAll('article.cart-row')).toHaveLength(1)
    expect(hosts[0].textContent).toContain('पर्चे से: 5 इकाइयाँ · आपके द्वारा: 2 इकाइयाँ')
    const field=hosts[0].querySelector('input[type=number]');field.focus()
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'6');field.dispatchEvent(new Event('input',{bubbles:true}))})
    expect(hosts[0].querySelector('input[type=number]')).toBe(field);expect(document.activeElement).toBe(field)
    expect(saved().items[0].quantity).toBe(6);expect(saved().automatic['40']).toBe(5)
  })
})
