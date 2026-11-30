import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAdminMedicine, findAdminMedicine, listAdminMedicines, updateAdminMedicine } from './api.js'

afterEach(() => vi.unstubAllGlobals())
const json = value => new Response(JSON.stringify(value), { status: 200 })
describe('Admin medicine API contracts', () => {
  it('preserves false filters and requests the Admin catalog with credentials', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ items: [], total: 0 })); vi.stubGlobal('fetch', fetch)
    await listAdminMedicines({ q: 'काल्पनिक', isActive: false, inStock: false, category: 'other', prescriptionClassification: 'otc', limit: 12, offset: 24 })
    const url = new URL(fetch.mock.calls[0][0], 'http://example.test')
    expect(url.pathname).toBe('/api/admin/medicines')
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'काल्पनिक', isActive: 'false', inStock: 'false', category: 'other', prescriptionClassification: 'otc', limit: '12', offset: '24' })
    expect(fetch.mock.calls[0][1].credentials).toBe('include')
  })
  it.each(['create', 'update'])('uses fresh session CSRF for %s without rounding money, IDs or timestamp tokens', async action => {
    const fetch = vi.fn().mockImplementation(url => Promise.resolve(url === '/api/auth/csrf' ? json({ csrfToken: 'admin-token' }) : json({ medicine: {} })))
    vi.stubGlobal('fetch', fetch)
    const payload = { price: '99999999.99', stockQuantity: 2147483647, expectedUpdatedAt: '2030-01-01T00:00:00.123456Z' }
    const signal = new AbortController().signal
    await (action === 'create' ? createAdminMedicine(payload, signal) : updateAdminMedicine('9007199254740993', payload, signal))
    expect(fetch.mock.calls[0][0]).toBe('/api/auth/csrf')
    expect(fetch.mock.calls[1][0]).toBe(action === 'create' ? '/api/admin/medicines' : '/api/admin/medicines/9007199254740993')
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: action === 'create' ? 'POST' : 'PATCH', signal, credentials: 'include', headers: { 'X-CSRF-Token': 'admin-token' } })
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual(payload)
  })
  it('does not submit after CSRF acquisition fails', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: 'CSRF_INVALID' } }), { status: 403 })); vi.stubGlobal('fetch', fetch)
    await expect(createAdminMedicine({})).rejects.toMatchObject({ status: 403, code: 'CSRF_INVALID' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('locates a renamed inactive product by exact ID through unfiltered Admin pages', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ items: [{ id: '1' }], total: 51 })).mockResolvedValueOnce(json({ items: [{ id: '9007199254740993', name: 'Renamed Fictional', isActive: false, updatedAt: '2030-01-01T00:00:00.123456Z' }], total: 51 }))
    vi.stubGlobal('fetch', fetch)
    expect(await findAdminMedicine('9007199254740993')).toMatchObject({ name: 'Renamed Fictional', isActive: false })
    expect(fetch.mock.calls.map(call => call[0])).toEqual(['/api/admin/medicines?limit=50&offset=0', '/api/admin/medicines?limit=50&offset=50'])
  })
  it('stops missing-product and aborted lookups, and rejects invalid IDs before fetching', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ items: [], total: 0 })); vi.stubGlobal('fetch', fetch)
    await expect(findAdminMedicine('7')).rejects.toMatchObject({ code: 'MEDICINE_NOT_FOUND' })
    const controller = new AbortController(); controller.abort()
    await expect(findAdminMedicine('7', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(findAdminMedicine('01')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(updateAdminMedicine('9223372036854775808', {})).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
