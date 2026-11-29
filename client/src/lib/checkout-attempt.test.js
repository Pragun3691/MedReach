// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { beginCheckout, pendingCheckout, pendingCheckoutKey, finishCheckout, withCheckoutLock, newCheckoutKey, cartFingerprint } from './checkout-attempt.js'
import { decimalPaise, formatPaise } from './marketplace-money.js'
beforeEach(()=>localStorage.clear())
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
describe('checkout attempt safety and exact estimates',()=>{
  it('creates durable account-specific markers and refuses replacing an unresolved attempt',()=>{
    const key=newCheckoutKey();expect(key.length).toBeGreaterThanOrEqual(16)
    beginCheckout('1',key);expect(pendingCheckout('1').marker).toBe(key);expect(pendingCheckout('2').marker).toBeNull()
    expect(()=>beginCheckout('1',newCheckoutKey())).toThrow();expect(finishCheckout('1','different-key')).toBe(false)
    expect(finishCheckout('1',key)).toBe(true);expect(pendingCheckout('1').marker).toBeNull()
  })
  it('does not bypass blocked storage',()=>{
    vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw new Error('blocked')})
    expect(pendingCheckout('1').available).toBe(false)
    expect(()=>beginCheckout('1','demo-checkout-key-0001')).toThrow()
  })
  it('does not remove a replacement marker belonging to another attempt',()=>{
    beginCheckout('1','demo-checkout-key-0001');localStorage.setItem(pendingCheckoutKey('1'),'demo-checkout-key-0002')
    expect(finishCheckout('1','demo-checkout-key-0001')).toBe(false)
    expect(pendingCheckout('1').marker).toBe('demo-checkout-key-0002')
  })
  it('uses Web Locks to reject a simultaneous tab and runs only after receiving a lock',async()=>{
    const work=vi.fn().mockResolvedValue('done')
    vi.stubGlobal('navigator',{locks:{request:vi.fn((_name,_options,callback)=>callback(null))}})
    await expect(withCheckoutLock('1',work)).rejects.toMatchObject({code:'reviewHistory'})
    expect(work).not.toHaveBeenCalled()
    navigator.locks.request.mockImplementation((_name,_options,callback)=>callback({name:'lock'}))
    expect(await withCheckoutLock('1',work)).toBe('done')
  })
  it('compares carts by exact numeric IDs and quantities',()=>{
    expect(cartFingerprint([{medicineId:'10',quantity:1},{medicineId:'2',quantity:1}])).toBe(cartFingerprint([{medicineId:'2',quantity:1},{medicineId:'10',quantity:1}]))
    expect(cartFingerprint([{medicineId:'9007199254740993',quantity:2}])).not.toBe(cartFingerprint([{medicineId:'9007199254740993',quantity:3}]))
  })
  it('calculates estimates exactly without floating-point money',()=>{
    expect(formatPaise(decimalPaise('0.10')+decimalPaise('0.20'))).toBe('0.30')
    expect(formatPaise(decimalPaise('19.99')*3n)).toBe('59.97')
    expect(()=>formatPaise(10000000000n)).toThrow(RangeError)
    for(const money of [19.99,'NaN','1.001','-1.00'])expect(()=>decimalPaise(money)).toThrow(RangeError)
  })
})
