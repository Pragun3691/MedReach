// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { MarketplaceCartProvider } from '../context/MarketplaceCartProvider.jsx'
import { ProtectedRoute } from '../components/ProtectedRoute.jsx'
import { MedicinesPage } from './MedicinesPage.jsx'
import { MedicineDetailPage } from './MedicineDetailPage.jsx'
import { marketplaceMessages } from '../i18n/marketplace-messages.js'

const api = vi.hoisted(() => ({listMedicines:vi.fn(),getMedicine:vi.fn(),getMedicineEligibility:vi.fn()}))
vi.mock('../lib/api.js', () => api)
vi.mock('../components/PublicHeader.jsx', () => ({PublicHeader:()=>null}))
vi.mock('../components/PublicFooter.jsx', () => ({PublicFooter:()=>null}))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const product = {id:'9007199254740993',name:'Zora Fictional',nameHi:'ज़ोरा काल्पनिक',manufacturer:'Demo Labs',strength:'5 demo units',dosageForm:'tablet',category:'other',prescriptionClassification:'otc',sellingUnit:'tablet',price:'19.99',stockQuantity:5,isActive:true,imagePath:'/images/medicines/demo.svg',description:'Fictional demo description',descriptionHi:'काल्पनिक विवरण'}
let root, host
async function render(entry = '/medicines', role = 'patient') {
  host=document.createElement('div');document.body.append(host);root=createRoot(host)
  await act(async()=>root.render(<LanguageProvider><AuthContext.Provider value={{status:role?'authenticated':'anonymous',currentUser:role?{id:1,role,fullName:'Demo User'}:null}}><MemoryRouter initialEntries={[entry]}><MarketplaceCartProvider>
    <Link to="/medicines/2">Other product</Link><Routes>
      <Route path="/medicines" element={<ProtectedRoute allowedRoles={['patient','doctor','admin']}><MedicinesPage /></ProtectedRoute>}/>
      <Route path="/medicines/:medicineId" element={<ProtectedRoute allowedRoles={['patient','doctor','admin']}><MedicineDetailPage /></ProtectedRoute>}/>
      <Route path="/login" element={<p>Sign in</p>}/>
    </Routes></MarketplaceCartProvider></MemoryRouter></AuthContext.Provider></LanguageProvider>))
}
const buttons = text => [...host.querySelectorAll('button')].filter(button=>button.textContent===text)
async function click(text) { await act(async()=>buttons(text)[0].click()) }
async function input(element,value) {
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}))})
}
function deferred() {let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}}
beforeEach(()=>{localStorage.clear();api.listMedicines.mockReset().mockResolvedValue({items:[product],total:25,limit:12,offset:0});api.getMedicine.mockReset().mockResolvedValue({medicine:product});api.getMedicineEligibility.mockReset().mockResolvedValue({items:[]})})
afterEach(async()=>{if(root)await act(async()=>root.unmount());root=null;document.body.replaceChildren();vi.restoreAllMocks()})

describe('marketplace catalog and details',()=>{
  it('redirects guests without fetching catalog data',async()=>{await render('/medicines',null);expect(host.textContent).toContain('Sign in');expect(api.listMedicines).not.toHaveBeenCalled()})
  it('rejects unsupported authenticated roles before fetching catalog data',async()=>{await render('/medicines','unsupported');expect(host.textContent).toContain('Role-protected area');expect(api.listMedicines).not.toHaveBeenCalled()})
  it.each(['patient','doctor','admin'])('allows %s catalog browsing with Patient-only purchase controls',async role=>{await render('/medicines',role);expect(host.textContent).toContain(product.name);expect(buttons('Add to cart')).toHaveLength(role==='patient'?1:0)})
  it('shows loading, then empty state',async()=>{const pending=deferred();api.listMedicines.mockReturnValue(pending.promise);await render();expect(host.textContent).toContain('Loading medicines');await act(async()=>pending.resolve({items:[],total:0}));expect(host.textContent).toContain('No medicines match')})
  it('shows localized errors and retries without leaking raw server errors',async()=>{api.listMedicines.mockRejectedValueOnce(new Error('internal secret error'));await render();expect(host.textContent).toContain('We could not load');expect(host.textContent).not.toContain('internal secret');await click('Try again');expect(host.textContent).toContain(product.name)})
  it('uses actual filter names, submits search and resets pagination',async()=>{
    await render('/medicines?q=demo&category=allergy&prescriptionClassification=otc&inStock=false&offset=12')
    expect(api.listMedicines.mock.calls[0][0]).toEqual({q:'demo',category:'allergy',prescriptionClassification:'otc',inStock:'false',limit:'12',offset:'12'})
    const field=host.querySelector('input[type=search]');await input(field,'बेला')
    await act(async()=>host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
    expect(api.listMedicines.mock.lastCall[0]).toMatchObject({q:'बेला',offset:'0'})
    await click('Next');expect(api.listMedicines.mock.lastCall[0].offset).toBe('12')
    await click('Previous');expect(api.listMedicines.mock.lastCall[0].offset).toBe('0')
  })
  it('ignores stale catalog responses after pagination changes',async()=>{
    const old=deferred();api.listMedicines.mockResolvedValueOnce({items:[product],total:25}).mockReturnValueOnce(old.promise).mockResolvedValueOnce({items:[{...product,name:'Latest Demo'}],total:25})
    await render();await click('Next');await act(async()=>host.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
    expect(host.textContent).toContain('Latest Demo');await act(async()=>old.resolve({items:[{...product,name:'Old Response'}],total:25}));expect(host.textContent).not.toContain('Old Response')
  })
  it('renders exact details and Hindi content with English fallback',async()=>{localStorage.setItem('medreach.language','hi');api.getMedicine.mockResolvedValue({medicine:{...product,descriptionHi:null}});await render('/medicines/'+product.id,'doctor');expect(host.textContent).toContain('ज़ोरा काल्पनिक');expect(host.textContent).toContain('Fictional demo description');expect(host.textContent).toContain('₹19.99');expect(host.textContent).toContain('निर्माता');expect(api.getMedicineEligibility).not.toHaveBeenCalled()})
  it('provides an image fallback on failure and refuses external image URLs',async()=>{await render('/medicines/'+product.id);await act(async()=>host.querySelector('img').dispatchEvent(new Event('error')));expect(host.querySelector('[role=img]')).not.toBeNull()})
  it('rejects external product image sources',async()=>{api.getMedicine.mockResolvedValue({medicine:{...product,imagePath:'https://external.test/image.png'}});await render('/medicines/'+product.id);expect(host.querySelector('img')).toBeNull()})
  it.each([400,404])('handles missing/invalid details safely: %s',async status=>{api.getMedicine.mockRejectedValue({status});await render('/medicines/2');expect(host.textContent).toContain('Medicine unavailable');expect(buttons('Add to cart')).toHaveLength(0)})
  it('adds OTC quantities and disables exceeding remaining stock including cart contents',async()=>{await render('/medicines/'+product.id);await click('Add to cart');expect(JSON.parse(localStorage.getItem('medreach.marketplace.cart.1'))).toEqual([{medicineId:product.id,quantity:1}]);const field=host.querySelector('input[type=number]');await input(field,'5');expect(buttons('Add to cart')[0].disabled).toBe(true);await input(field,'4');await click('Add to cart');expect(buttons('Add to cart')[0].disabled).toBe(true);expect(host.textContent).toContain('already contains')})
  it.each(['missing','exhausted','inactive'])('blocks Rx without usable entitlement: %s',async kind=>{
    api.getMedicine.mockResolvedValue({medicine:{...product,prescriptionClassification:'prescription_only'}})
    api.getMedicineEligibility.mockResolvedValue({items:kind==='missing'?[]:[{medicineId:product.id,available:kind!=='inactive',remainingQuantity:kind==='exhausted'?'0':'2',prescriptions:[]}]})
    await render('/medicines/'+product.id);expect(buttons('Add to cart')[0].disabled).toBe(kind==='inactive'||kind==='exhausted'||kind==='missing')
  })
  it('bounds Rx quantity by authorization, displays expiry and handles eligibility errors',async()=>{
    api.getMedicine.mockResolvedValue({medicine:{...product,prescriptionClassification:'prescription_only'}})
    api.getMedicineEligibility.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({items:[{medicineId:product.id,available:true,remainingQuantity:'2',prescriptions:[{prescriptionItemId:'12',expiresAt:'2030-01-01T00:00:00.000000Z'}]}]})
    await render('/medicines/'+product.id);expect(buttons('Add to cart')[0].disabled).toBe(true);expect(host.textContent).toContain('Eligibility could not');await click('Try again');expect(host.textContent).toContain('Remaining authorized units: 2');expect(host.textContent).toContain('Prescription expires:');expect(host.querySelector('input[type=number]').max).toBe('2');await click('Add to cart');expect(host.textContent).toContain('Added to your cart')
  })
  it('disables out-of-stock OTC products',async()=>{api.getMedicine.mockResolvedValue({medicine:{...product,stockQuantity:0}});await render('/medicines/'+product.id);expect(buttons('Add to cart')[0].disabled).toBe(true)})
  it('does not render stale detail data after navigating to another medicine',async()=>{
    const old=deferred();api.getMedicine.mockReturnValueOnce(old.promise).mockResolvedValueOnce({medicine:{...product,id:'2',name:'New Product'}})
    await render('/medicines/'+product.id);await act(async()=>host.querySelector('a[href="/medicines/2"]').click());expect(host.textContent).toContain('New Product');await act(async()=>old.resolve({medicine:product}));expect(host.textContent).not.toContain(product.name)
  })
  it('has a Hindi translation for every marketplace key',()=>{expect(Object.keys(marketplaceMessages.hi).sort()).toEqual(Object.keys(marketplaceMessages.en).sort())})
  it('removes individual applied filters and clears all filters without retaining pagination',async()=>{
    await render('/medicines?q=demo&category=allergy&inStock=true&offset=12')
    const remove=host.querySelector('[aria-label="Remove filter: Allergy"]')
    expect(remove).not.toBeNull()
    await act(async()=>remove.click())
    expect(api.listMedicines.mock.lastCall[0]).toMatchObject({q:'demo',inStock:'true',offset:'0'})
    expect(api.listMedicines.mock.lastCall[0].category).toBeUndefined()
    await click('Clear filters')
    expect(api.listMedicines.mock.lastCall[0]).toEqual({limit:'12',offset:'0'})
  })
  it('shows Rx purchase restrictions on catalog cards and never allows missing entitlement',async()=>{
    api.listMedicines.mockResolvedValue({items:[{...product,prescriptionClassification:'prescription_only'}],total:1})
    await render()
    expect(api.getMedicineEligibility).toHaveBeenCalled()
    expect(buttons('Add to cart')[0].disabled).toBe(true)
    expect(host.textContent).toContain('prescription')
  })
  it('category shortcuts preserve other filters and reset pagination',async()=>{
    await render('/medicines?q=demo&inStock=false&offset=12')
    const category=[...host.querySelectorAll('nav[aria-label="Browse by category"] button')].find(button=>button.textContent==='Vitamins')
    await act(async()=>category.click())
    expect(api.listMedicines.mock.lastCall[0]).toMatchObject({q:'demo',inStock:'false',category:'vitamins',offset:'0'})
  })
})
