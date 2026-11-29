// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { MarketplaceCartProvider } from '../context/MarketplaceCartProvider.jsx'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { ClinicalWorkspace } from './ClinicalWorkspace.jsx'
import { PatientConsultationRecord } from './PatientConsultationRecord.jsx'
import { PrescriptionShopping } from './PrescriptionShopping.jsx'

const api = vi.hoisted(() => ({ listMedicines: vi.fn(), getMedicine: vi.fn(), getMedicineEligibility: vi.fn() }))
vi.mock('../lib/api.js', async original => ({ ...await original(), ...api }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const product = { id: '9007199254740993', name: 'Fictional Zora', nameHi: 'काल्पनिक ज़ोरा', strength: 'Demo strength', manufacturer: 'Fictional Labs', dosageForm: 'tablet', sellingUnit: 'tablet', prescriptionClassification: 'prescription_only', isActive: true, stockQuantity: 20 }
const prescribed = { id: '11', medicineId: product.id, authorizedQuantity: 8, medicineName: product.name, dosage: 'Demo dose', frequency: 'Once daily', duration: 'Five days', instructions: 'Fictional instructions' }
const active = { consultationId: 1, editable: true, finishedAt: null, notes: 'Existing note', prescriptionItems: [], followUp: null }
const completed = { ...active, editable: false, finishedAt: '2030-01-01T00:00:00Z', prescriptionItems: [prescribed] }
const entitlement = (id = '11', remainingQuantity = '8', expiresAt = '2030-01-31T00:00:00Z') => ({ prescriptionItemId: id, remainingQuantity, expiresAt })
const eligibility = (prescriptions = [entitlement()], remainingQuantity = '8') => ({ medicineId: product.id, available: true, stockQuantity: 20, requiresPrescription: true, remainingQuantity, prescriptions })
let host, root, view, identity, cart
function Probe() { const value = useMarketplaceCart(); useEffect(() => { cart = value }, [value]); return null }
async function render(nextView = view, role = identity?.role ?? 'patient', id = identity?.id ?? '1') {
  view = nextView; identity = { role, id }
  if (!root) { host = document.createElement('div'); document.body.append(host); root = createRoot(host) }
  await act(async () => root.render(<LanguageProvider><AuthContext.Provider value={{ status: role === 'guest' ? 'anonymous' : 'authenticated', currentUser: role === 'guest' ? null : { id, role } }}><MemoryRouter><MarketplaceCartProvider><Probe />{view}</MarketplaceCartProvider></MemoryRouter></AuthContext.Provider></LanguageProvider>))
}
const button = text => [...host.querySelectorAll('button')].find(node => node.textContent === text)
async function click(text) { await act(async () => button(text).click()) }
async function change(node, value) {
  await act(async () => {
    const prototype = node.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value)
    node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
function field(name) { return [...host.querySelectorAll('.prescription-item label')].find(label => label.textContent.startsWith(name) && label.querySelector('input'))?.querySelector('input') }
function deferred() { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
async function editor(consultation = active, options = {}) {
  const save = vi.fn().mockResolvedValue(undefined), finish = vi.fn().mockResolvedValue(undefined)
  await render(<ClinicalWorkspace consultation={consultation} pending="" onSave={save} onFinish={finish} {...options} />, 'doctor')
  return { save, finish }
}
async function shopping(consultation = completed) {
  await render(<PatientConsultationRecord consultation={consultation} doctor={{ id: 2, fullName: 'Fictional Doctor' }} appointmentId="7" />)
}
beforeEach(() => {
  localStorage.clear(); identity = null
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2030-01-02T00:00:00Z'))
  for (const mock of Object.values(api)) mock.mockReset()
  api.listMedicines.mockResolvedValue({ items: [product], total: 1 })
  api.getMedicine.mockImplementation(id => Promise.resolve({ medicine: { ...product, id } }))
  api.getMedicineEligibility.mockResolvedValue({ items: [eligibility()], evaluatedAt: '2030-01-02T00:00:00Z' })
})
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; document.body.replaceChildren(); vi.restoreAllMocks() })

describe('Doctor catalog prescription editor', () => {
  it('searches and selects active products, preserves clinical instructions, and sends only backend fields', async () => {
    const { save } = await editor({ ...active, prescriptionItems: [{ ...prescribed, medicineId: null, authorizedQuantity: null }] })
    await change(host.querySelector('.prescription-item select'), 'catalog')
    expect(host.textContent).toContain('Fictional Labs'); expect(host.textContent).toContain('Prescription required')
    await change(host.querySelector('input[type=search]'), 'काल्पनिक')
    await click('Search')
    expect(api.listMedicines.mock.lastCall[0]).toEqual({ q: 'काल्पनिक', offset: 0, limit: 10 })
    await click(`Select ${product.name}`)
    await change(host.querySelector('input[type=number]'), '7')
    await click('Save changes')
    expect(save).toHaveBeenCalledWith({ notes: active.notes, followUp: null, prescriptionItems: [{ medicineName: product.name, medicineId: product.id, authorizedQuantity: 7, dosage: prescribed.dosage, frequency: prescribed.frequency, duration: prescribed.duration, instructions: prescribed.instructions }] })
    expect(field('Medicine').disabled).toBe(true)
  })
  it('keeps legacy manual entry and does not infer a catalog link by name', async () => {
    const { save } = await editor({ ...active, prescriptionItems: [{ ...prescribed, medicineId: null, authorizedQuantity: null }] })
    await change(field('Medicine'), 'Another fictional manual name')
    await click('Save changes')
    expect(save.mock.calls[0][0].prescriptionItems[0]).toEqual({ medicineName: 'Another fictional manual name', dosage: prescribed.dosage, frequency: prescribed.frequency, duration: prescribed.duration, instructions: prescribed.instructions })
    expect(api.listMedicines).not.toHaveBeenCalled()
  })
  it('hydrates linked drafts with exact IDs and quantities instead of silently converting them to manual', async () => {
    const { save } = await editor({ ...active, prescriptionItems: [prescribed] })
    expect(host.querySelector('.prescription-item select').value).toBe('catalog')
    expect(host.querySelector('input[type=number]').value).toBe('8')
    expect(host.textContent).toContain(product.id)
    await change(field('Instructions'), 'Edited clinical instruction')
    await click('Save changes')
    expect(save.mock.calls[0][0].prescriptionItems[0]).toMatchObject({ medicineId: product.id, authorizedQuantity: 8, instructions: 'Edited clinical instruction' })
  })
  it.each(['', '0', '-1', '1.5', '1001'])('rejects invalid authorized quantity %s and prevents Finish', async quantity => {
    const { save, finish } = await editor({ ...active, prescriptionItems: [prescribed] })
    await change(host.querySelector('input[type=number]'), quantity)
    await click('Save changes')
    expect(save).not.toHaveBeenCalled(); expect(host.textContent).toContain('whole authorized quantity')
    await click('Finish consultation')
    await act(async () => [...host.querySelectorAll('button')].filter(node => node.textContent === 'Finish consultation').at(-1).click())
    expect(finish).not.toHaveBeenCalled()
  })
  it('requires selecting a product after entering catalog mode', async () => {
    const { save } = await editor({ ...active, prescriptionItems: [{ ...prescribed, medicineId: null }] })
    await change(host.querySelector('.prescription-item select'), 'catalog')
    await click('Save changes')
    expect(save).not.toHaveBeenCalled(); expect(host.textContent).toContain('Select a catalog medicine')
  })
  it('switches explicitly to manual without losing dosage and instructions or sending authorization', async () => {
    const { save } = await editor({ ...active, prescriptionItems: [prescribed] })
    await change(host.querySelector('.prescription-item select'), 'manual')
    await click('Save changes')
    expect(save.mock.calls[0][0].prescriptionItems[0]).toMatchObject({ medicineName: prescribed.medicineName, dosage: prescribed.dosage, instructions: prescribed.instructions })
    expect(save.mock.calls[0][0].prescriptionItems[0]).not.toHaveProperty('medicineId')
    expect(host.querySelector('input[type=number]')).toBeNull()
  })
  it('preserves unavailable linked data and gives explicit replacement/manual guidance', async () => {
    api.getMedicine.mockRejectedValue({ status: 404 })
    await editor({ ...active, prescriptionItems: [prescribed] })
    expect(host.textContent).toContain('existing prescription data is preserved')
    expect(field('Medicine').value).toBe(product.name)
    expect(host.querySelector('input[type=number]').value).toBe('8')
  })
  it('handles loading, empty catalog and generic errors with retry', async () => {
    const pending = deferred(); api.listMedicines.mockReturnValueOnce(pending.promise)
    await editor({ ...active, prescriptionItems: [prescribed] })
    expect(host.textContent).toContain('Loading medicines')
    await act(async () => pending.resolve({ items: [], total: 0 }))
    expect(host.textContent).toContain('No medicines match')
    api.listMedicines.mockRejectedValueOnce(new Error('private internal detail'))
    await click('Search'); expect(host.textContent).toContain('We could not load'); expect(host.textContent).not.toContain('private internal detail')
    await click('Try again'); expect(host.textContent).toContain(product.name)
  })
  it('does not fetch a picker or expose editing controls for a completed linked record', async () => {
    const { save, finish } = await editor(completed)
    expect(host.querySelector('button')).toBeNull()
    expect(host.querySelector('input[type=number]').disabled).toBe(true)
    expect(api.listMedicines).not.toHaveBeenCalled(); expect(api.getMedicine).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled(); expect(finish).not.toHaveBeenCalled()
  })
  it('localizes new Doctor controls in Hindi without translating clinical instructions', async () => {
    localStorage.setItem('medreach.language', 'hi')
    await editor({ ...active, prescriptionItems: [prescribed] })
    expect(host.textContent).toContain('अधिकृत बिक्री इकाइयाँ')
    expect(host.textContent).toContain('काल्पनिक ज़ोरा चुनें')
    expect(field('निर्देश').value).toBe(prescribed.instructions)
  })
  it.each(['1', '1000'])('accepts the authorized quantity boundary %s', async quantity => {
    const { save } = await editor({ ...active, prescriptionItems: [prescribed] })
    await change(host.querySelector('input[type=number]'), quantity)
    await change(field('Instructions'), 'Explicit quantity boundary')
    await click('Save changes')
    expect(save.mock.calls[0][0].prescriptionItems[0].authorizedQuantity).toBe(Number(quantity))
  })
  it('ignores late search responses and supports deterministic catalog pagination', async () => {
    const old = deferred()
    api.listMedicines.mockResolvedValueOnce({ items: [product], total: 21 }).mockReturnValueOnce(old.promise).mockResolvedValueOnce({ items: [{ ...product, name: 'Latest Fictional' }], total: 21 })
    await editor({ ...active, prescriptionItems: [prescribed] })
    await click('Next'); expect(api.listMedicines.mock.lastCall[0].offset).toBe(10)
    await change(host.querySelector('input[type=search]'), 'Latest')
    await click('Search'); expect(api.listMedicines.mock.lastCall[0]).toMatchObject({ offset: 0, q: 'Latest' })
    await act(async () => old.resolve({ items: [{ ...product, name: 'Stale Fictional' }], total: 21 }))
    expect(host.textContent).toContain('Latest Fictional'); expect(host.textContent).not.toContain('Stale Fictional')
  })
  it('excludes inactive products returned by an outdated search response', async () => {
    api.listMedicines.mockResolvedValue({ items: [{ ...product, isActive: false }], total: 1 })
    await editor({ ...active, prescriptionItems: [prescribed] })
    expect(button(`Select ${product.name}`)).toBeUndefined()
  })
  it('retains linked data when the backend rejects a save after product deactivation', async () => {
    const save = vi.fn().mockRejectedValue(new Error('Medicine is no longer available'))
    await editor({ ...active, prescriptionItems: [prescribed] }, { onSave: save })
    await change(field('Instructions'), 'Retain this clinical instruction')
    await click('Save changes')
    expect(host.textContent).toContain('Medicine is no longer available')
    expect(field('Instructions').value).toBe('Retain this clinical instruction')
    expect(host.querySelector('input[type=number]').value).toBe('8')
    expect(save.mock.calls[0][0].prescriptionItems[0].medicineId).toBe(product.id)
  })
})

describe('Patient prescription shopping', () => {
  it.each(['1900-01-01T00:00:00Z','2100-01-01T00:00:00Z'])('uses the eligibility server clock instead of skewed browser time %s',async date=>{
    Date.now.mockReturnValue(Date.parse(date));await shopping();await click('Add all eligible medicines')
    expect(cart.count).toBe(8)
  })
  it('preserves the cart when eligibility has no valid server evaluation time',async()=>{
    api.getMedicineEligibility.mockResolvedValue({items:[eligibility()],evaluatedAt:'invalid'})
    await shopping();expect(button('Add to cart')).toBeUndefined();expect(cart.count).toBe(0)
    expect(host.textContent).toContain('Eligibility could not be checked')
  })
  it('loads scoped and aggregate eligibility and current product details for the completed record', async () => {
    await shopping()
    expect(api.getMedicineEligibility.mock.calls.map(call => call[1].appointmentId)).toEqual(['7', undefined])
    expect(api.getMedicine.mock.calls[0][0]).toBe(product.id)
    expect(host.textContent).toContain('Authorized units: 8')
    expect(host.textContent).toContain('Remaining units from this prescription: 8')
    expect(host.textContent).toContain('Prescription expires:')
    expect(host.textContent).toContain('Fictional Labs')
  })
  it('adds individual quantities while respecting quantities already in the shared cart', async () => {
    localStorage.setItem('medreach.marketplace.cart.1', JSON.stringify([{ medicineId: product.id, quantity: 6 }]))
    await shopping()
    await change(host.querySelector('input[type=number]'), '2')
    await click('Add to cart'); expect(cart.items).toEqual([{ medicineId: product.id, quantity: 8 }])
    expect(button('Add to cart').disabled).toBe(true)
    expect(host.textContent).toContain('Added 2 units')
  })
  it('groups duplicate medicines and caps bulk additions by stock and existing cart quantities', async () => {
    const rows = [entitlement(), entitlement('12', '4')]
    api.getMedicineEligibility.mockResolvedValue({ evaluatedAt:'2030-01-02T00:00:00Z', items: [{ ...eligibility(rows, '12'), stockQuantity: 9 }] })
    localStorage.setItem('medreach.marketplace.cart.1', JSON.stringify([{ medicineId: product.id, quantity: 2 }]))
    await shopping({ ...completed, prescriptionItems: [prescribed, { ...prescribed, id: '12', authorizedQuantity: 4 }] })
    expect(host.querySelectorAll('input[type=number]')).toHaveLength(1)
    await click('Add all eligible medicines')
    expect(cart.items).toEqual([{ medicineId: product.id, quantity: 9 }])
    expect(host.textContent).toContain('Added 7 units')
    await click('Add all eligible medicines'); expect(cart.count).toBe(9)
    expect(host.textContent).toContain('already contains')
  })
  it('does not double-count repeated entitlement rows or the aggregate response', async () => {
    api.getMedicineEligibility.mockResolvedValue({ evaluatedAt:'2030-01-02T00:00:00Z', items: [eligibility([entitlement(), entitlement()], '16')] })
    await shopping({ ...completed, prescriptionItems: [prescribed, { ...prescribed, id: '12' }] })
    await click('Add all eligible medicines')
    expect(cart.count).toBe(8)
  })
  it('reports each skipped product while adding the remaining eligible products', async () => {
    const other = { ...product, id: '2', name: 'Fictional Bela', prescriptionClassification: 'otc' }
    api.getMedicine.mockImplementation(id => id === '2' ? Promise.resolve({ medicine: other }) : Promise.reject({ status: 404 }))
    api.getMedicineEligibility.mockResolvedValue({ evaluatedAt:'2030-01-02T00:00:00Z', items: [{ ...eligibility(), available: false }, { medicineId: '2', available: true, stockQuantity: 4, requiresPrescription: false, remainingQuantity: null, prescriptions: [] }] })
    await shopping({ ...completed, prescriptionItems: [prescribed, { ...prescribed, id: '12', medicineId: '2', authorizedQuantity: 3 }] })
    await click('Add all eligible medicines')
    expect(cart.items).toEqual([{ medicineId: '2', quantity: 3 }])
    expect(host.textContent).toContain('Fictional Zora: Medicine unavailable')
    expect(host.textContent).toContain('Added 3 units')
  })
  it('does not authorize expired prescription-only entries even if a stale response contains rows', async () => {
    api.getMedicineEligibility.mockResolvedValue({ evaluatedAt:'2030-01-02T00:00:00Z', items: [eligibility([entitlement('11', '8', '2000-01-01T00:00:00Z')])] })
    await shopping({ ...completed, finishedAt: '2000-01-01T00:00:00Z' })
    expect(host.textContent).toContain('This prescription has expired')
    expect(button('Add to cart').disabled).toBe(true)
    await click('Add all eligible medicines'); expect(cart.count).toBe(0)
  })
  it('allows OTC shopping without prescription entitlement', async () => {
    api.getMedicine.mockResolvedValue({ medicine: { ...product, prescriptionClassification: 'otc' } })
    api.getMedicineEligibility.mockResolvedValue({ evaluatedAt:'2030-01-02T00:00:00Z', items: [{ ...eligibility([], null), requiresPrescription: false }] })
    await shopping(); await click('Add all eligible medicines'); expect(cart.count).toBe(8)
  })
  it('never searches or authorizes manual entries by matching their names', async () => {
    await shopping({ ...completed, prescriptionItems: [{ ...prescribed, medicineId: null }] })
    expect(host.textContent).toContain('Manual entry: does not authorize')
    expect(api.getMedicineEligibility).not.toHaveBeenCalled(); expect(api.getMedicine).not.toHaveBeenCalled()
    expect(button('Add all eligible medicines')).toBeUndefined()
  })
  it('reads fresh cross-tab cart quantities immediately before adding', async () => {
    await shopping()
    localStorage.setItem('medreach.marketplace.cart.1', JSON.stringify([{ medicineId: product.id, quantity: 7 }]))
    await click('Add all eligible medicines'); expect(cart.items[0].quantity).toBe(8)
  })
  it('reports cart capacity without discarding any existing cart items', async () => {
    localStorage.setItem('medreach.marketplace.cart.1', JSON.stringify(Array.from({ length: 50 }, (_, index) => ({ medicineId: String(index + 1), quantity: 1 }))))
    await shopping(); await click('Add all eligible medicines')
    expect(cart.items).toHaveLength(50); expect(host.textContent).toContain('at most 50 medicines')
  })
  it('handles loading and API failure safely, then retries', async () => {
    const pending = deferred(); api.getMedicineEligibility.mockReturnValueOnce(pending.promise)
    await shopping(); expect(host.textContent).toContain('Checking prescription eligibility')
    await act(async () => pending.resolve({ evaluatedAt:'2030-01-02T00:00:00Z', items: [eligibility()] }))
    expect(button('Add to cart').disabled).toBe(false)
    api.getMedicineEligibility.mockRejectedValueOnce(new Error('private clinical detail'))
    await render(view, 'patient', '2')
    expect(host.textContent).toContain('Eligibility could not be checked')
    expect(host.textContent).not.toContain('private clinical detail')
    expect(button('Add to cart')).toBeUndefined()
    await click('Try again'); expect(button('Add to cart')).toBeDefined()
  })
  it('isolates cart and eligibility state when the Patient account changes', async () => {
    await shopping(); await click('Add to cart')
    await render(view, 'patient', '2'); expect(cart.count).toBe(0)
    await click('Add to cart')
    expect(JSON.parse(localStorage.getItem('medreach.marketplace.cart.1'))).toEqual([{ medicineId: product.id, quantity: 1 }])
    expect(JSON.parse(localStorage.getItem('medreach.marketplace.cart.2'))).toEqual([{ medicineId: product.id, quantity: 1 }])
  })
  it.each(['guest', 'doctor', 'admin'])('does not load shopping eligibility or show controls to %s', async role => {
    await render(<PrescriptionShopping consultation={completed} appointmentId="7" />, role)
    expect(api.getMedicineEligibility).not.toHaveBeenCalled(); expect(host.textContent).toBe('')
  })
  it('does not expose shopping for an editable consultation', async () => {
    await render(<PrescriptionShopping consultation={{ ...completed, editable: true }} appointmentId="7" />)
    expect(api.getMedicineEligibility).not.toHaveBeenCalled(); expect(host.textContent).toBe('')
  })
  it('localizes Patient shopping feedback in Hindi', async () => {
    localStorage.setItem('medreach.language', 'hi')
    await shopping(); expect(host.textContent).toContain('काल्पनिक ज़ोरा')
    await click('सभी पात्र दवाइयाँ जोड़ें')
    expect(host.textContent).toContain('8 इकाइयाँ जोड़ी गईं'); expect(cart.count).toBe(8)
  })
  it.each(['0', '1.5', '1001'])('prevents invalid individual addition %s', async quantity => {
    await shopping(); await change(host.querySelector('input[type=number]'), quantity)
    expect(button('Add to cart').disabled).toBe(true); expect(cart.count).toBe(0)
  })
  it('limits addition by aggregate consumption when the scoped snapshot has more units', async () => {
    api.getMedicineEligibility.mockImplementation((_ids, options) => Promise.resolve({ evaluatedAt:'2030-01-02T00:00:00Z', items: [options.appointmentId ? eligibility() : eligibility([entitlement('11', '2')], '2')] }))
    await shopping(); await click('Add all eligible medicines'); expect(cart.count).toBe(2)
  })
  it('does not publish a previous Patient’s late eligibility response after account change', async () => {
    const old = deferred()
    api.getMedicineEligibility.mockReturnValueOnce(old.promise)
    await shopping(); await render(view, 'patient', '2')
    await click('Add to cart'); expect(cart.count).toBe(1)
    await act(async () => old.resolve({ evaluatedAt:'2030-01-02T00:00:00Z', items: [eligibility([], '0')] }))
    expect(button('Add to cart').disabled).toBe(false)
    expect(localStorage.getItem('medreach.marketplace.cart.1')).toBeNull()
  })
  it('reports out-of-stock products without changing the cart', async () => {
    api.getMedicine.mockResolvedValue({ medicine: { ...product, stockQuantity: 0 } })
    await shopping(); expect(button('Add to cart').disabled).toBe(true)
    await click('Add all eligible medicines'); expect(cart.count).toBe(0)
    expect(host.textContent).toContain('Out of stock')
  })
  it('rechecks expiry at click time even before the displayed eligibility refreshes', async () => {
    const elapsed=vi.spyOn(performance,'now').mockReturnValue(0)
    await shopping()
    expect(button('Add to cart').disabled).toBe(false)
    elapsed.mockReturnValue(29*86400000)
    await click('Add to cart')
    expect(cart.count).toBe(0)
    expect(host.textContent).toContain('No additional eligible units')
  })
})
