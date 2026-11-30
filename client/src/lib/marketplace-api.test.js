import { afterEach, describe, expect, it, vi } from 'vitest'
import { listMedicines, getMedicine, getMedicineEligibility } from './api.js'
import { previewMedicineCheckout, placeMedicineOrder, listMedicineOrders, getMedicineOrder, cancelMedicineOrder } from './api.js'
import { saveAppointmentConsultation } from './api.js'
afterEach(()=>vi.unstubAllGlobals())
describe('marketplace API helpers',()=>{
  it.each(['preview','place'])('binds %s to the original Patient independently of shared cookies',async action=>{
    const fetch=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({csrfToken:'new-session-token'}),{status:200})).mockResolvedValueOnce(new Response(JSON.stringify({order:{id:'77'}}),{status:200}))
    vi.stubGlobal('fetch',fetch)
    await (action==='preview'?previewMedicineCheckout([],undefined,'9007199254740993'):placeMedicineOrder({},undefined,'9007199254740993'))
    expect(fetch.mock.calls[1][1].headers['X-Marketplace-Patient']).toBe('9007199254740993')
    expect(fetch.mock.calls[1][1].headers['X-CSRF-Token']).toBe('new-session-token')
  })
  it('saves mixed manual and linked clinical items with exact IDs and a fresh session CSRF token', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: 'clinical-session-token' }), { status: 200 })).mockResolvedValueOnce(new Response(JSON.stringify({ consultation: {} }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    const manual = { medicineName: 'Manual Fictional', dosage: 'Demo', frequency: 'Daily', duration: 'Demo', instructions: '' }
    const draft = { notes: '', followUp: null, prescriptionItems: [manual, { ...manual, medicineId: '9007199254740993', authorizedQuantity: 7 }] }
    await saveAppointmentConsultation('7', draft)
    expect(fetch.mock.calls[0][0]).toBe('/api/auth/csrf')
    expect(fetch.mock.calls[1][0]).toBe('/api/appointments/7/consultation')
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'PATCH', credentials: 'include', headers: { 'X-CSRF-Token': 'clinical-session-token' } })
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual(draft)
  })
  it.each(['preview','place','cancel'])('fetches fresh CSRF and uses the implemented %s contract',async action=>{
    const fetch=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({csrfToken:'current-session-token'}),{status:200})).mockResolvedValueOnce(new Response(JSON.stringify({order:{id:'9007199254740993'}}),{status:200}))
    vi.stubGlobal('fetch',fetch)
    const controller=new AbortController(),items=[{medicineId:'9007199254740993',quantity:2}]
    const payload={idempotencyKey:'checkout-demo-000001',expectedTotalAmount:'2.50',items:[{...items[0],expectedUnitPrice:'1.25'}]}
    await (action==='preview'?previewMedicineCheckout(items,controller.signal):action==='place'?placeMedicineOrder(payload,controller.signal):cancelMedicineOrder('9007199254740993',' Demo reason ',controller.signal))
    expect(fetch.mock.calls[0][0]).toBe('/api/auth/csrf')
    expect(fetch.mock.calls[1][0]).toBe(action==='preview'?'/api/marketplace/checkout/preview':action==='place'?'/api/marketplace/payments/orders':'/api/marketplace/orders/9007199254740993/cancel')
    expect(fetch.mock.calls[1][1]).toMatchObject({method:'POST',credentials:'include',signal:controller.signal,headers:{'X-CSRF-Token':'current-session-token','Content-Type':'application/json'}})
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual(action==='preview'?{items}:action==='place'?payload:{reason:'Demo reason'})
  })
  it('does not send a mutation if token acquisition fails or the account-bound signal aborts',async()=>{
    const fetch=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'CSRF_INVALID'}}),{status:403}))
    vi.stubGlobal('fetch',fetch)
    await expect(placeMedicineOrder({})).rejects.toMatchObject({status:403})
    expect(fetch).toHaveBeenCalledTimes(1)
    const controller=new AbortController()
    fetch.mockReset().mockImplementation(async()=>{controller.abort();return new Response(JSON.stringify({csrfToken:'token'}),{status:200})})
    await expect(placeMedicineOrder({},controller.signal)).rejects.toMatchObject({name:'AbortError'})
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('requests owned order lists and exact string IDs without catalog substitution',async()=>{
    const fetch=vi.fn().mockImplementation(()=>Promise.resolve(new Response(JSON.stringify({}),{status:200})));vi.stubGlobal('fetch',fetch)
    await listMedicineOrders({status:'shipped',offset:10,limit:10})
    expect(fetch.mock.calls[0][0]).toBe('/api/marketplace/orders?offset=10&limit=10&status=shipped')
    await getMedicineOrder('9007199254740993')
    expect(fetch.mock.calls[1][0]).toBe('/api/marketplace/orders/9007199254740993')
    await expect(getMedicineOrder('01')).rejects.toMatchObject({status:404})
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('encodes real catalog filters and preserves credentials and exact money strings',async()=>{
    const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({items:[{id:'9007199254740993',price:'19.99'}]}),{status:200}))
    vi.stubGlobal('fetch',fetch)
    const controller=new AbortController()
    const data=await listMedicines({q:'काल्पनिक',inStock:false,category:'other',limit:12,offset:0},controller.signal)
    const url=new URL(fetch.mock.calls[0][0],'https://example.test')
    expect(url.searchParams.get('q')).toBe('काल्पनिक')
    expect(url.searchParams.get('inStock')).toBe('false')
    expect(fetch.mock.calls[0][1]).toMatchObject({credentials:'include',signal:controller.signal})
    expect(data.items[0]).toEqual({id:'9007199254740993',price:'19.99'})
  })
  it('uses canonical detail and eligibility contracts with optional appointment filter',async()=>{
    const fetch=vi.fn().mockImplementation(()=>Promise.resolve(new Response(JSON.stringify({}),{status:200})))
    vi.stubGlobal('fetch',fetch)
    await getMedicine('9007199254740993')
    expect(fetch.mock.calls[0][0]).toBe('/api/medicines/9007199254740993')
    await getMedicineEligibility(['9007199254740993','2'],{appointmentId:'7'})
    expect(fetch.mock.calls[1][0]).toBe('/api/marketplace/eligibility?medicineIds=9007199254740993%2C2&appointmentId=7')
  })
  it('rejects invalid IDs before fetching',async()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch)
    for(const id of ['01','9223372036854775808',1]) await expect(getMedicine(id)).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    await expect(getMedicineEligibility([])).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    await expect(getMedicineEligibility(['1'],{appointmentId:'01'})).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    expect(fetch).not.toHaveBeenCalled()
  })
  it('preserves existing API error contracts',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({error:{code:'MEDICINE_NOT_FOUND',message:'Not found'}}),{status:404})))
    await expect(getMedicine('1')).rejects.toMatchObject({code:'MEDICINE_NOT_FOUND',status:404})
  })
})
