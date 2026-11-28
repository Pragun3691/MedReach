import { afterEach, describe, expect, it, vi } from 'vitest'
import { listMedicines, getMedicine, getMedicineEligibility } from './api.js'
afterEach(()=>vi.unstubAllGlobals())
describe('marketplace API helpers',()=>{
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
