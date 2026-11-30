// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from './auth-context.js'
import { MarketplaceCartProvider } from './MarketplaceCartProvider.jsx'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { cartStorageKey, changeCart, isMarketplaceId, parseStoredCart } from '../lib/marketplace-cart.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host, cart
function Probe() { const value = useMarketplaceCart(); useEffect(() => { cart = value }, [value]); return <output>{value.count}</output> }
async function render(id = '1', role = 'patient') {
  if (!root) { host = document.createElement('div'); document.body.append(host); root = createRoot(host) }
  await act(async () => root.render(<AuthContext.Provider value={{ status: id ? 'authenticated' : 'anonymous', currentUser: id ? { id, role } : null }}><MarketplaceCartProvider><Probe /></MarketplaceCartProvider></AuthContext.Provider>))
}
beforeEach(() => { window.localStorage.clear(); cart = null })
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; document.body.replaceChildren(); vi.restoreAllMocks() })

describe('marketplace cart storage', () => {
  it('records checkout cleanup atomically and does not consume newly added quantities on a repeated recovery',async()=>{
    await render();await act(async()=>cart.add('1',5))
    await act(async()=>cart.consume([{medicineId:'1',quantity:2}],'synthetic-checkout-key-1'))
    expect(cart.count).toBe(3)
    await act(async()=>cart.add('1',4))
    await act(async()=>cart.consume([{medicineId:'1',quantity:2}],'synthetic-checkout-key-1'))
    expect(cart.count).toBe(7)
    await act(async()=>root.unmount());root=null;await render()
    await act(async()=>cart.consume([{medicineId:'1',quantity:2}],'synthetic-checkout-key-1'))
    expect(cart.count).toBe(7)
  })
  it.each(['bad json','null','{}','[{"medicineId":"01","quantity":1}]','[{"medicineId":"1","quantity":0}]','[{"medicineId":"1","quantity":1001}]','[{"medicineId":"1","quantity":1,"price":"1.00"}]','[{"medicineId":"1","quantity":1},{"medicineId":"1","quantity":2}]'])('rejects corrupted storage %s', raw => {
    expect(parseStoredCart(raw)).toEqual([])
  })
  it('accepts bigint IDs exactly and rejects noncanonical, overflow and numeric IDs', () => {
    expect(isMarketplaceId('9223372036854775807')).toBe(true)
    for (const id of ['9223372036854775808','01',' 1',1,null]) expect(isMarketplaceId(id)).toBe(false)
    expect(parseStoredCart('[{"medicineId":"9007199254740993","quantity":1}]')).toEqual([{medicineId:'9007199254740993',quantity:1}])
  })
  it('supports add, update, remove and clear with strict quantity/capacity limits', () => {
    const items = Array.from({length:50}, (_,index) => ({medicineId:String(index+1),quantity:1}))
    expect(changeCart(items,'add','51',1)).toMatchObject({ok:false,code:'capacity'})
    expect(parseStoredCart(JSON.stringify([...items,{medicineId:'51',quantity:1}]))).toEqual([])
    expect(changeCart(items,'update','1',1000).items[0].quantity).toBe(1000)
    for(const quantity of [0,1001,1.5,'1']) expect(changeCart([],'add','1',quantity).ok).toBe(false)
    expect(changeCart([{medicineId:'1',quantity:1000}],'add','1',1).ok).toBe(false)
    expect(changeCart(items,'remove','1').items).toHaveLength(49)
    expect(changeCart(items,'clear').items).toEqual([])
  })
  it('persists only IDs and quantities and restores them on remount', async () => {
    await render()
    await act(async () => { cart.add('9007199254740993',2); cart.add('9007199254740993',3) })
    expect(cart.count).toBe(5)
    expect(JSON.parse(localStorage.getItem(cartStorageKey('1')))).toEqual([{medicineId:'9007199254740993',quantity:5}])
    await act(async () => root.unmount()); root = null
    await render()
    expect(cart.count).toBe(5)
    await act(async () => cart.update('9007199254740993',1))
    expect(cart.count).toBe(1)
    await act(async () => cart.remove('9007199254740993'))
    expect(cart.count).toBe(0)
    await act(async () => {cart.add('1',2);cart.clear()})
    expect(cart.items).toEqual([])
  })
  it('isolates accounts, logout, other roles and stale callbacks', async () => {
    await render('1')
    await act(async () => cart.add('1',2))
    const oldAdd = cart.add
    await render('2')
    expect(cart.items).toEqual([])
    expect(oldAdd('2',3).ok).toBe(false)
    await act(async () => cart.add('2',3))
    await render(null)
    expect(cart.count).toBe(0)
    expect(cart.add('1',1).ok).toBe(false)
    await render('1','doctor')
    expect(cart.count).toBe(0)
    await render('1')
    expect(cart.items).toEqual([{medicineId:'1',quantity:2}])
    await render('2')
    expect(cart.items).toEqual([{medicineId:'2',quantity:3}])
  })
  it('syncs matching cross-tab changes, ignores other accounts and handles storage clear', async () => {
    await render('1')
    const key = cartStorageKey('1')
    const value = JSON.stringify([{medicineId:'12',quantity:4}])
    await act(async () => {localStorage.setItem(key,value);window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))})
    expect(cart.count).toBe(4)
    await act(async () => window.dispatchEvent(new StorageEvent('storage',{key:cartStorageKey('2'),newValue:'[]'})))
    expect(cart.count).toBe(4)
    await act(async () => {localStorage.clear();window.dispatchEvent(new StorageEvent('storage',{key:null}))})
    expect(cart.count).toBe(0)
  })
  it('checks fresh cross-tab quantities against current availability before adding', async () => {
    await render()
    localStorage.setItem(cartStorageKey('1'),JSON.stringify([{medicineId:'1',quantity:5}]))
    expect(cart.add('1',1,5)).toMatchObject({ok:false,code:'invalidQuantity'})
    expect(parseStoredCart(localStorage.getItem(cartStorageKey('1')))[0].quantity).toBe(5)
  })
  it('consumes only purchased quantities while preserving fresh cross-tab additions',async()=>{
    await render()
    await act(async()=>cart.add('1',2))
    localStorage.setItem(cartStorageKey('1'),JSON.stringify([{medicineId:'1',quantity:5},{medicineId:'2',quantity:3}]))
    await act(async()=>cart.consume([{medicineId:'1',quantity:2}]))
    expect(cart.items).toEqual([{medicineId:'1',quantity:3},{medicineId:'2',quantity:3}])
  })
  it.each(['read','write','readOnly'])('continues in memory when storage %s fails', async failure => {
    if (failure === 'read' || failure === 'readOnly') vi.spyOn(Storage.prototype,'getItem').mockImplementation(() => {throw new Error('blocked')})
    if (failure !== 'readOnly') vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => {throw new Error('blocked')})
    await render()
    await act(async () => {cart.add('1',2);cart.add('1',3)})
    expect(cart.count).toBe(5)
    expect(cart.storageAvailable).toBe(false)
  })
})
