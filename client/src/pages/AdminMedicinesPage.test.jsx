// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'

const api = vi.hoisted(() => ({ listAdminMedicines: vi.fn(), createAdminMedicine: vi.fn(), updateAdminMedicine: vi.fn(), findAdminMedicine: vi.fn() }))
vi.mock('../lib/api.js', async original => ({ ...await original(), ...api }))
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const product = { id: '9007199254740993', name: 'Fictional Zora', nameHi: 'काल्पनिक ज़ोरा', manufacturer: 'Fictional Labs', strength: 'Demo strength', dosageForm: 'tablet', category: 'other', description: null, descriptionHi: null, sellingUnit: 'tablet', prescriptionClassification: 'otc', price: '1.50', stockQuantity: 10, imagePath: '/images/medicines/zora.svg', isActive: true, isReferenced: false, updatedAt: '2030-01-01T00:00:00.123456Z' }
let host, root, path
async function mount(entry = '/admin/medicines', role = 'admin', id = '1') {
  path = entry
  if (!root) { host = document.createElement('div'); document.body.append(host); root = createRoot(host) }
  await act(async () => root.render(<LanguageProvider><AuthContext.Provider value={{ status: role === 'guest' ? 'anonymous' : 'authenticated', currentUser: role === 'guest' ? null : { id, role, fullName: 'Fictional Admin' }, login: vi.fn() }}><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></AuthContext.Provider></LanguageProvider>))
}
const button = text => [...host.querySelectorAll('button')].find(node => node.textContent === text)
const editForm = () => [...host.querySelectorAll('form')].find(node => ['Add medicine', 'Edit medicine', 'दवा जोड़ें', 'दवा बदलें'].includes(node.getAttribute('aria-label')))
const field = name => editForm().elements.namedItem(name)
async function click(text) { await act(async () => button(text).click()) }
async function input(node, value) {
  await act(async () => {
    const prototype = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : node.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value)
    node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
async function acknowledge() { await act(async () => editForm().querySelector('section input[type=checkbox]').click()) }
async function startEdit() { await mount(); await click(`Edit ${product.name}`) }
async function requiredFields() {
  await input(field('name'), 'Fictional Bela'); await input(field('manufacturer'), 'Demo Labs')
  await input(field('strength'), 'Demo only'); await input(field('price'), '1.5')
}
function deferred() { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
beforeEach(() => {
  localStorage.clear()
  for (const mock of Object.values(api)) mock.mockReset()
  api.listAdminMedicines.mockResolvedValue({ items: [product], total: 25, limit: 12, offset: 0 })
  api.createAdminMedicine.mockResolvedValue({ medicine: { ...product, name: 'Fictional Bela' } })
  api.updateAdminMedicine.mockResolvedValue({ medicine: { ...product, price: '2.00' } })
  api.findAdminMedicine.mockResolvedValue({ ...product, stockQuantity: 8, updatedAt: '2030-01-01T00:00:00.123457Z' })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; document.body.replaceChildren(); vi.restoreAllMocks() })

describe('Admin inventory route and listing', () => {
  it.each(['guest', 'patient', 'doctor'])('protects the actual App inventory route from %s', async role => {
    await mount('/admin/medicines', role)
    expect(host.textContent).toContain(role === 'guest' ? 'Sign in' : 'Role-protected area')
    expect(api.listAdminMedicines).not.toHaveBeenCalled(); expect(api.createAdminMedicine).not.toHaveBeenCalled()
  })
  it('displays all identity, price, stock, activation and reference data including inactive products', async () => {
    api.listAdminMedicines.mockResolvedValue({ items: [product, { ...product, id: '2', name: 'Inactive Fictional', isActive: false, isReferenced: true }], total: 2 })
    await mount()
    expect(host.querySelectorAll('.inventory-card')).toHaveLength(2)
    for (const text of ['Fictional Labs', 'Demo strength', 'Tablet', 'Other', '₹1.50', '10', 'Active', 'Inactive', 'Referenced', 'OTC']) expect(host.textContent).toContain(text)
    expect(api.listAdminMedicines.mock.calls[0][0]).toEqual({ limit: 12, offset: 0 })
    expect(host.querySelector('a[href="/admin/doctor-verifications"]')).not.toBeNull()
    expect(host.querySelector('a[href="/admin/medicine-orders"]')).not.toBeNull()
    expect(host.querySelector('a[href="/admin/orders"]')).toBeNull()
  })
  it('shows loading and empty states', async () => {
    const pending = deferred(); api.listAdminMedicines.mockReturnValueOnce(pending.promise)
    await mount(); expect(host.textContent).toContain('Loading medicines')
    await act(async () => pending.resolve({ items: [], total: 0 }))
    expect(host.textContent).toContain('No medicines match')
  })
  it('uses localized generic list errors and supports retry', async () => {
    api.listAdminMedicines.mockRejectedValueOnce(new Error('private server detail'))
    await mount(); expect(host.textContent).toContain('We could not load'); expect(host.textContent).not.toContain('private server detail')
    await click('Try again'); expect(host.textContent).toContain(product.name)
  })
  it('uses supported filters, preserves false booleans and resets pagination on search', async () => {
    await mount('/admin/medicines?q=demo&category=other&prescriptionClassification=otc&isActive=false&inStock=false&offset=24')
    expect(api.listAdminMedicines.mock.calls[0][0]).toEqual({ q: 'demo', category: 'other', prescriptionClassification: 'otc', isActive: 'false', inStock: 'false', offset: 24, limit: 12 })
    const form = host.querySelector('form[aria-label="Admin medicine catalog"]')
    await input(form.elements.namedItem('q'), 'काल्पनिक')
    await click('Search')
    expect(api.listAdminMedicines.mock.lastCall[0]).toMatchObject({ q: 'काल्पनिक', offset: 0, isActive: 'false', inStock: 'false' })
    await click('Next'); expect(api.listAdminMedicines.mock.lastCall[0].offset).toBe(12)
    await click('Previous'); expect(api.listAdminMedicines.mock.lastCall[0].offset).toBe(0)
  })
  it('ignores stale list responses after pagination changes', async () => {
    const old = deferred()
    api.listAdminMedicines.mockResolvedValueOnce({ items: [product], total: 25 }).mockReturnValueOnce(old.promise).mockResolvedValueOnce({ items: [{ ...product, name: 'Latest Fictional' }], total: 25 })
    await mount(); await click('Next'); await click('Search')
    await act(async () => old.resolve({ items: [{ ...product, name: 'Stale Fictional' }], total: 25 }))
    expect(host.textContent).toContain('Latest Fictional'); expect(host.textContent).not.toContain('Stale Fictional')
  })
})

describe('Admin medicine creation and updates', () => {
  it('creates a fictional product with exact price, maximum stock, localized content and explicit activation', async () => {
    await mount(); await click('Add medicine'); await requiredFields()
    await input(field('price'), '99999999.99'); await input(field('stockQuantity'), '2147483647')
    await input(field('nameHi'), 'काल्पनिक बेला'); await input(field('description'), 'Fictional simulation'); await input(field('descriptionHi'), 'काल्पनिक विवरण')
    await input(field('imagePath'), '/images/medicines/demo.svg')
    await act(async () => field('isActive').click())
    await click('Save medicine')
    expect(api.createAdminMedicine.mock.calls[0][0]).toEqual({ name: 'Fictional Bela', nameHi: 'काल्पनिक बेला', manufacturer: 'Demo Labs', strength: 'Demo only', description: 'Fictional simulation', descriptionHi: 'काल्पनिक विवरण', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'otc', sellingUnit: 'tablet', price: '99999999.99', stockQuantity: 2147483647, imagePath: '/images/medicines/demo.svg', isActive: false })
    expect(host.textContent).toContain('Medicine saved: Fictional Bela'); expect(editForm()).toBeUndefined()
  })
  it('validates required fields and focuses the first error without submitting', async () => {
    await mount(); await click('Add medicine'); await click('Save medicine')
    expect(api.createAdminMedicine).not.toHaveBeenCalled()
    expect(field('name').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field('name'))
    expect(host.textContent).toContain('Enter the required text')
  })
  it.each([['price', '-1'], ['price', '1.001'], ['stockQuantity', '-1'], ['stockQuantity', '1.5'], ['stockQuantity', '2147483648'], ['imagePath', 'https://example.test/image.svg']])('rejects invalid %s = %s before calling the API', async (key, value) => {
    await mount(); await click('Add medicine'); await requiredFields(); await input(field(key), value); await click('Save medicine')
    expect(api.createAdminMedicine).not.toHaveBeenCalled(); expect(field(key).getAttribute('aria-invalid')).toBe('true')
  })
  it('submits only edited fields and preserves the exact microsecond token and bigint ID', async () => {
    await startEdit(); await input(field('price'), '2.00'); await click('Save medicine')
    expect(api.updateAdminMedicine.mock.calls[0].slice(0, 2)).toEqual([product.id, { price: '2.00', expectedUpdatedAt: product.updatedAt }])
    expect(host.textContent).toContain('Medicine saved: Fictional Zora')
  })
  it('requires at least one actual change rather than sending a token-only PATCH', async () => {
    await startEdit(); await click('Save medicine')
    expect(api.updateAdminMedicine).not.toHaveBeenCalled(); expect(host.textContent).toContain('Change at least one field')
  })
  it('locks referenced identity while allowing localized content, category, price, stock and deactivation', async () => {
    api.listAdminMedicines.mockResolvedValue({ items: [{ ...product, isReferenced: true }], total: 1 })
    await startEdit()
    for (const key of ['name', 'manufacturer', 'strength', 'dosageForm', 'sellingUnit', 'prescriptionClassification']) expect(field(key).disabled).toBe(true)
    for (const key of ['nameHi', 'description', 'descriptionHi', 'category', 'price', 'stockQuantity', 'isActive']) expect(field(key).disabled).toBe(false)
    expect(host.textContent).toContain('referenced by a prescription or order')
    await input(field('nameHi'), 'नई काल्पनिक'); await input(field('price'), '2.00'); await act(async () => field('isActive').click()); await click('Save medicine')
    expect(api.updateAdminMedicine.mock.calls[0][1]).toEqual({ nameHi: 'नई काल्पनिक', price: '2.00', isActive: false, expectedUpdatedAt: product.updatedAt })
  })
  it('can reactivate an inactive product and preserves the draft on duplicate active identity errors', async () => {
    api.listAdminMedicines.mockResolvedValue({ items: [{ ...product, isActive: false }], total: 1 })
    api.updateAdminMedicine.mockRejectedValueOnce({ code: 'MEDICINE_IDENTITY_CONFLICT', status: 409 })
    await startEdit(); await act(async () => field('isActive').click()); await click('Save medicine')
    expect(api.updateAdminMedicine.mock.calls[0][1]).toEqual({ isActive: true, expectedUpdatedAt: product.updatedAt })
    expect(host.textContent).toContain('active medicine with this identity already exists'); expect(field('isActive').checked).toBe(true)
    expect(api.findAdminMedicine).not.toHaveBeenCalled()
  })
  it('prevents duplicate submission while the mutation is pending', async () => {
    const pending = deferred(); api.updateAdminMedicine.mockReturnValueOnce(pending.promise)
    await startEdit(); await input(field('stockQuantity'), '12')
    const save = button('Save medicine')
    await act(async () => { save.click(); save.click() })
    expect(api.updateAdminMedicine).toHaveBeenCalledTimes(1); expect(field('stockQuantity').disabled).toBe(true)
    await act(async () => pending.resolve({ medicine: { ...product, stockQuantity: 12 } }))
    expect(editForm()).toBeUndefined()
  })
  it('preserves unsaved edits when closing is declined or filters change', async () => {
    await startEdit(); await input(field('price'), '2.00'); window.confirm.mockReturnValueOnce(false)
    await click('Close editor'); expect(field('price').value).toBe('2.00')
    await click('Search'); expect(field('price').value).toBe('2.00')
    await click('Close editor'); expect(editForm()).toBeUndefined()
  })
  it('maps mutation errors without revealing raw server details', async () => {
    api.updateAdminMedicine.mockRejectedValue({ code: 'CSRF_INVALID', status: 403, message: 'private server detail' })
    await startEdit(); await input(field('price'), '2.00'); await click('Save medicine')
    expect(host.textContent).toContain('session token expired'); expect(host.textContent).not.toContain('private server detail'); expect(field('price').value).toBe('2.00')
  })
  it('blocks blind creation retry after an ambiguous failure and refreshes the catalog on close', async () => {
    api.createAdminMedicine.mockRejectedValue(new TypeError('network'))
    await mount(); await click('Add medicine'); await requiredFields(); await click('Save medicine')
    expect(host.textContent).toContain('Creation may have succeeded'); expect(button('Save medicine').disabled).toBe(true)
    await click('Close editor'); expect(api.listAdminMedicines).toHaveBeenCalledTimes(2)
    expect(api.createAdminMedicine).toHaveBeenCalledTimes(1)
  })
})

describe('Admin inventory optimistic concurrency', () => {
  it('preserves unsaved values and never overwrites untouched checkout stock during reviewed retry', async () => {
    api.updateAdminMedicine.mockRejectedValueOnce({ code: 'MEDICINE_UPDATE_CONFLICT', status: 409 }).mockResolvedValue({ medicine: { ...product, stockQuantity: 8, price: '2.00' } })
    await startEdit(); await input(field('price'), '2.00'); await click('Save medicine')
    expect(api.findAdminMedicine.mock.calls[0][0]).toBe(product.id)
    expect(field('price').value).toBe('2.00'); expect(field('stockQuantity').value).toBe('10')
    expect(host.textContent).toContain('Latest server value'); expect(button('Save medicine').disabled).toBe(true)
    const stockRow = [...editForm().querySelectorAll('tbody tr')].find(row => row.querySelector('th').textContent === 'Available stock')
    expect(stockRow.lastElementChild.textContent).toBe('Keep latest server value')
    expect(button('Retry reviewed changes').disabled).toBe(true)
    await acknowledge(); await click('Retry reviewed changes')
    expect(api.updateAdminMedicine.mock.calls[1][1]).toEqual({ price: '2.00', expectedUpdatedAt: '2030-01-01T00:00:00.123457Z' })
    expect(api.updateAdminMedicine.mock.calls[1][1]).not.toHaveProperty('stockQuantity')
  })
  it('requires a new review when a competing Admin changes inventory again during retry', async () => {
    api.updateAdminMedicine.mockRejectedValue({ code: 'MEDICINE_UPDATE_CONFLICT', status: 409 })
    api.findAdminMedicine.mockResolvedValueOnce({ ...product, stockQuantity: 8, updatedAt: '2030-01-01T00:00:00.123457Z' }).mockResolvedValueOnce({ ...product, stockQuantity: 7, updatedAt: '2030-01-01T00:00:00.123458Z' })
    await startEdit(); await input(field('stockQuantity'), '12'); await click('Save medicine')
    expect(api.updateAdminMedicine).toHaveBeenCalledTimes(1)
    await acknowledge(); await click('Retry reviewed changes')
    expect(api.updateAdminMedicine.mock.calls[1][1]).toEqual({ stockQuantity: 12, expectedUpdatedAt: '2030-01-01T00:00:00.123457Z' })
    expect(field('stockQuantity').value).toBe('12'); expect(button('Retry reviewed changes').disabled).toBe(true)
    expect(api.findAdminMedicine).toHaveBeenCalledTimes(2)
    expect(api.updateAdminMedicine).toHaveBeenCalledTimes(2)
  })
  it('keeps the draft and blocks mutation when latest values cannot be fetched', async () => {
    api.updateAdminMedicine.mockRejectedValueOnce({ code: 'MEDICINE_UPDATE_CONFLICT', status: 409 })
    api.findAdminMedicine.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ...product, updatedAt: '2030-01-01T00:00:00.123457Z' })
    await startEdit(); await input(field('price'), '2.00'); await click('Save medicine')
    expect(host.textContent).toContain('Latest medicine values could not be fetched'); expect(field('price').value).toBe('2.00')
    expect(button('Retry reviewed changes')).toBeUndefined()
    await click('Fetch latest medicine'); expect(button('Retry reviewed changes').disabled).toBe(true)
    expect(api.updateAdminMedicine).toHaveBeenCalledTimes(1)
  })
  it('handles newly referenced identity without losing editable content', async () => {
    api.updateAdminMedicine.mockRejectedValueOnce({ code: 'MEDICINE_IN_USE', status: 409 }).mockResolvedValue({ medicine: { ...product, price: '2.00', isReferenced: true } })
    api.findAdminMedicine.mockResolvedValue({ ...product, isReferenced: true, updatedAt: '2030-01-01T00:00:00.123457Z' })
    await startEdit(); await input(field('name'), 'Renamed Fictional'); await input(field('price'), '2.00'); await click('Save medicine')
    expect(field('name').disabled).toBe(true); expect(field('name').value).toBe('Renamed Fictional')
    await acknowledge(); await click('Retry reviewed changes'); expect(api.updateAdminMedicine).toHaveBeenCalledTimes(1)
    await click('Use latest protected identity'); expect(field('name').value).toBe(product.name); expect(field('price').value).toBe('2.00')
    await acknowledge(); await click('Retry reviewed changes')
    expect(api.updateAdminMedicine.mock.calls[1][1]).toEqual({ price: '2.00', expectedUpdatedAt: '2030-01-01T00:00:00.123457Z' })
  })
  it('only replaces the draft with latest values after explicit confirmation', async () => {
    api.updateAdminMedicine.mockRejectedValueOnce({ code: 'MEDICINE_UPDATE_CONFLICT', status: 409 })
    await startEdit(); await input(field('price'), '2.00'); await click('Save medicine')
    window.confirm.mockReturnValueOnce(false); await click('Replace draft with latest values'); expect(field('price').value).toBe('2.00')
    await click('Replace draft with latest values'); expect(field('price').value).toBe('1.50'); expect(field('stockQuantity').value).toBe('8')
    expect(button('Retry reviewed changes')).toBeUndefined()
  })
  it('discards old account-bound forms and ignores late mutation responses after account switching', async () => {
    const pending = deferred(); api.updateAdminMedicine.mockReturnValueOnce(pending.promise)
    await startEdit(); await input(field('price'), '2.00'); await click('Save medicine')
    await mount(path, 'admin', '2'); expect(editForm()).toBeUndefined()
    await act(async () => pending.resolve({ medicine: { ...product, price: '2.00' } }))
    expect(host.textContent).not.toContain('Medicine saved:')
  })
  it('renders listing, forms, validation and conflict review in Hindi', async () => {
    localStorage.setItem('medreach.language', 'hi')
    api.updateAdminMedicine.mockRejectedValueOnce({ code: 'MEDICINE_UPDATE_CONFLICT', status: 409 })
    await mount(); expect(host.textContent).toContain('काल्पनिक दवाइयाँ प्रबंधित करें')
    await click('काल्पनिक ज़ोरा बदलें'); await input(field('price'), '2.00'); await click('दवा सहेजें')
    expect(host.textContent).toContain('आपका मसौदा सुरक्षित है'); expect(host.textContent).toContain('सर्वर का नया मान')
    expect(button('समीक्षा किए बदलाव फिर भेजें').disabled).toBe(true)
  })
})
