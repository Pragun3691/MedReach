// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { MarketplaceCartProvider } from '../context/MarketplaceCartProvider.jsx'
import { MarketplaceNavigation } from './MarketplaceNavigation.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT=true
let host,root
async function mount(path,role='patient') {
  host=document.createElement('div');document.body.append(host);root=createRoot(host)
  await act(async()=>root.render(<LanguageProvider><AuthContext.Provider value={{status:role?'authenticated':'anonymous',currentUser:role?{id:1,role}:null}}><MemoryRouter initialEntries={[path]}><MarketplaceCartProvider><MarketplaceNavigation workspace/></MarketplaceCartProvider></MemoryRouter></AuthContext.Provider></LanguageProvider>))
}
afterEach(async()=>{if(root)await act(async()=>root.unmount());root=null;document.body.replaceChildren();localStorage.clear()})
describe('shared marketplace workspace navigation',()=>{
  it.each([['/medicines','/medicines'],['/medicines/1','/medicines'],['/cart','/cart'],['/checkout','/cart'],['/orders','/orders'],['/orders/77','/orders']])('keeps Patient sections available and highlights %s',async(path,active)=>{
    await mount(path)
    expect(host.querySelector('nav').getAttribute('aria-label')).toBe('Medicine marketplace')
    expect([...host.querySelectorAll('a')].map(link=>link.getAttribute('href'))).toEqual(['/medicines','/cart','/orders'])
    expect(host.querySelector('a[aria-current=page]').getAttribute('href')).toBe(active)
  })
  it('updates the live cart badge from cross-tab storage without adding global navigation entries',async()=>{
    localStorage.setItem('medreach.marketplace.cart.1',JSON.stringify([{medicineId:'1',quantity:2}]))
    await mount('/cart');expect(host.querySelector('[aria-label="Cart: 2 units"]')).not.toBeNull()
    await act(async()=>{localStorage.setItem('medreach.marketplace.cart.1',JSON.stringify([{medicineId:'1',quantity:4}]));window.dispatchEvent(new StorageEvent('storage',{key:'medreach.marketplace.cart.1'}))})
    expect(host.querySelector('[aria-label="Cart: 4 units"]')).not.toBeNull()
  })
  it('keeps Doctors in browsing without Patient purchasing or Admin management links',async()=>{
    await mount('/medicines','doctor');expect(host.querySelectorAll('a')).toHaveLength(1)
    expect(host.querySelector('a').getAttribute('href')).toBe('/medicines')
  })
  it('groups Admin catalog, inventory, order management and verification with the current section highlighted',async()=>{
    await mount('/admin/medicine-orders/77','admin')
    expect(host.querySelector('a[href="/admin/medicines"]')).not.toBeNull()
    expect(host.querySelector('a[href="/admin/doctor-verifications"]')).not.toBeNull()
    expect(host.querySelector('a[aria-current=page]').getAttribute('href')).toBe('/admin/medicine-orders')
    expect(host.querySelector('a[href="/cart"],a[href="/orders"]')).toBeNull()
  })
})
