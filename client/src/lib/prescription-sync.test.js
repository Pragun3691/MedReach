import { describe, expect, it } from 'vitest'
import { mergePrescriptionSync, readCartEnvelope, serializeCartEnvelope, sourceAfterMutation, MAX_PROCESSED_PRESCRIPTIONS } from './prescription-sync.js'
import { changeCart, parseStoredCart } from './marketplace-cart.js'
const now=Date.parse('2030-02-01T00:00:00Z')
const candidate=(overrides={})=>({consultationId:'10',appointmentId:'20',prescriptionItemId:'30',medicineId:'40',authorizedQuantity:5,completedAt:'2030-01-20T00:00:00Z',expiresAt:'2030-02-19T00:00:00Z',available:true,stockQuantity:10,requiresPrescription:true,remainingQuantity:'5',aggregateRemainingQuantity:'5',...overrides})
const empty=()=>readCartEnvelope(null)
describe('versioned prescription cart metadata and conservative merge',()=>{
  it.each([undefined,NaN,Infinity])('rejects a missing or invalid evaluation instant %s',instant=>{
    expect(mergePrescriptionSync(empty(),[candidate()],instant)).toEqual({ok:false,code:'syncFailed'})
  })
  it('keeps the exclusive expiry boundary at the supplied server instant',()=>{
    const item=candidate({expiresAt:new Date(now).toISOString()})
    expect(mergePrescriptionSync(empty(),[item],now-1).addedUnits).toBe(5)
    expect(mergePrescriptionSync(empty(),[item],now).addedUnits).toBe(0)
  })
  it('defers future candidates without permanently recording their markers',()=>{
    const initial=mergePrescriptionSync(empty(),[candidate({completedAt:'2030-02-01T00:01:00Z'})],now)
    expect(initial.state.processed).toEqual([])
    expect(mergePrescriptionSync(initial.state,[candidate({completedAt:'2030-02-01T00:01:00Z'})],now+120000).addedUnits).toBe(5)
  })
  it('reads legacy carts and migrates atomically without storing clinical text, prices or expiry details',()=>{
    const legacy=readCartEnvelope('[{"medicineId":"40","quantity":2}]')
    const result=mergePrescriptionSync(legacy,[candidate({notes:'never store',dosage:'never store'})],now)
    expect(result.state.items).toEqual([{medicineId:'40',quantity:5}]);expect(result.state.automatic).toEqual({'40':3})
    const raw=serializeCartEnvelope(result.state)
    expect(readCartEnvelope(raw)).toEqual(result.state)
    expect(parseStoredCart(raw)).toEqual(result.state.items)
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['version','items','processed','automatic','autoBlocked'].sort())
    expect(raw).not.toMatch(/notes|dosage|price|expiry|expires|never store/)
  })
  it('deduplicates repeated item identifiers and sums independent consultations without adding aggregate entitlement twice',()=>{
    const a=candidate({authorizedQuantity:3,remainingQuantity:'3',aggregateRemainingQuantity:'7'}),b=candidate({consultationId:'11',prescriptionItemId:'31',authorizedQuantity:4,remainingQuantity:'4',aggregateRemainingQuantity:'7'})
    const result=mergePrescriptionSync(empty(),[a,a,b],now)
    expect(result.state.items).toEqual([{medicineId:'40',quantity:7}]);expect(result.state.processed).toEqual(['10:30','11:31'])
  })
  it('limits by both the exact item remainder and aggregate remainder',()=>{
    const result=mergePrescriptionSync(empty(),[candidate({remainingQuantity:'2',aggregateRemainingQuantity:'1'})],now)
    expect(result.addedUnits).toBe(1);expect(result.skipped).toBe(1)
  })
  it.each([
    {available:false},{stockQuantity:0},{remainingQuantity:'0'},{aggregateRemainingQuantity:'0'},
    {expiresAt:'2030-02-01T00:00:00Z'},
  ])('does not add unavailable, expired, future or exhausted items: %j',overrides=>{
    const result=mergePrescriptionSync(empty(),[candidate(overrides)],now)
    expect(result.addedProducts).toBe(0);expect(result.state.items).toEqual([])
    expect(result.state.processed).toEqual(['10:30'])
  })
  it('uses prescribed OTC quantity without requiring or consuming Rx entitlement',()=>{
    const result=mergePrescriptionSync(empty(),[candidate({requiresPrescription:false,remainingQuantity:'0',aggregateRemainingQuantity:null})],now)
    expect(result.addedUnits).toBe(5)
  })
  it('supports partial additions while preserving manual quantities and marking the whole prescription once',()=>{
    const state=readCartEnvelope('[{"medicineId":"40","quantity":1},{"medicineId":"99","quantity":2}]')
    const result=mergePrescriptionSync(state,[candidate({stockQuantity:3})],now)
    expect(result.state.items).toEqual([{medicineId:'40',quantity:3},{medicineId:'99',quantity:2}])
    expect(result.state.automatic).toEqual({'40':2})
    expect(mergePrescriptionSync(result.state,[candidate({stockQuantity:10})],now).state).toEqual(result.state)
  })
  it('adds only a new prescription to an existing automatic item, rather than refilling processed units',()=>{
    const first=mergePrescriptionSync(empty(),[candidate()],now).state
    const next=mergePrescriptionSync(first,[candidate({consultationId:'11',prescriptionItemId:'31',authorizedQuantity:3,remainingQuantity:'3',aggregateRemainingQuantity:'8'})],now)
    expect(next.state.items).toEqual([{medicineId:'40',quantity:8}]);expect(next.state.automatic['40']).toBe(8)
  })
  it.each(['remove','clear','purchase'])('never refills a processed prescription after %s and refresh',operation=>{
    const first=mergePrescriptionSync(empty(),[candidate()],now).state
    const items=operation==='purchase'?first.items.map(item=>({...item,quantity:item.quantity-5})).filter(item=>item.quantity>0):changeCart(first.items,operation==='clear'?'clear':'remove','40').items
    const changed={...first,items,automatic:sourceAfterMutation(first,items,operation==='purchase'?'consume':operation)}
    const restored=readCartEnvelope(serializeCartEnvelope(changed))
    expect(mergePrescriptionSync(restored,[candidate()],now)).toMatchObject({addedProducts:0,newPrescriptions:0,state:{items:[]}})
  })
  it('keeps source quantities within the logical cart line after manual edits and purchases',()=>{
    const state={...empty(),version:2,items:[{medicineId:'40',quantity:7}],automatic:{'40':5}}
    expect(sourceAfterMutation(state,[{medicineId:'40',quantity:10}],'add')).toEqual({'40':5})
    expect(sourceAfterMutation(state,[{medicineId:'40',quantity:4}],'update')).toEqual({'40':4})
    expect(sourceAfterMutation(state,[{medicineId:'40',quantity:2}],'consume')).toEqual({})
    expect(sourceAfterMutation(state,[],'clear')).toEqual({})
  })
  it('respects fifty-product and thousand-unit limits without replacing manual products',()=>{
    const full={...empty(),items:Array.from({length:50},(_,i)=>({medicineId:String(i+1),quantity:1}))}
    const result=mergePrescriptionSync(full,[candidate({medicineId:'99'})],now)
    expect(result.addedProducts).toBe(0);expect(result.state.items).toEqual(full.items)
    const large=mergePrescriptionSync(empty(),[candidate({authorizedQuantity:1000,remainingQuantity:'1000',aggregateRemainingQuantity:'2000',stockQuantity:2000}),candidate({prescriptionItemId:'31',authorizedQuantity:1000,remainingQuantity:'1000',aggregateRemainingQuantity:'2000',stockQuantity:2000})],now)
    expect(large.state.items[0].quantity).toBe(1000)
  })
  it.each([
    {processed:['bad']},{processed:['10:30','10:30']},{automatic:{'40':6}},{version:99},
    {automatic:JSON.parse('{"__proto__":5}')},{processed:null},
  ])('fails closed on corrupted metadata while preserving valid cart contents: %j',corruption=>{
    const good=mergePrescriptionSync(empty(),[candidate()],now).state
    const restored=readCartEnvelope(JSON.stringify({...good,...corruption}))
    expect(restored.items).toEqual(good.items)
    expect(restored.autoBlocked).toBe(true)
    expect(mergePrescriptionSync(restored,[candidate()],now)).toEqual({ok:false,code:'syncMetadataBlocked'})
    expect(readCartEnvelope(serializeCartEnvelope(restored)).autoBlocked).toBe(true)
  })
  it('does not discard old deduplication markers when metadata capacity is reached',()=>{
    const state={...empty(),version:2,processed:Array.from({length:MAX_PROCESSED_PRESCRIPTIONS},(_,i)=>`1:${i+1}`)}
    expect(mergePrescriptionSync(state,[candidate({consultationId:'2'})],now)).toEqual({ok:false,code:'syncMetadataBlocked'})
    expect(state.processed).toHaveLength(MAX_PROCESSED_PRESCRIPTIONS)
  })
  it('refuses malformed/manual candidates rather than matching by medicine name',()=>{
    expect(mergePrescriptionSync(empty(),[candidate({medicineId:null,medicineName:'matching name'})],now)).toEqual({ok:false,code:'syncFailed'})
  })
})
