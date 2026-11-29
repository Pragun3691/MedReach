import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { createCheckoutService } from '../src/services/checkout.service.js'

const token = 'a'.repeat(64)
const product = (id, overrides = {}) => ({ id, name: 'Zora Fictional', price: '0.10', is_active: true, stock_quantity: 1000, prescription_classification: 'otc', ...overrides })
function context(role = 'patient', medicines = [product('9007199254740993')], prescriptions = []) {
  const calls = []
  const checkout = createCheckoutService({ async snapshot(...args) { calls.push(args); return { medicines, prescriptions } } }, () => new Date('2030-02-01T00:00:00Z'))
  const app = createApp({ checkout,
    auth: { async getSessionUser() { return { id: 7, role, isEnabled: true } } },
    sessionMiddleware(req, _res, next) { req.session = role ? { userId: 7, csrfToken: token } : {}; next() },
  })
  return { app, calls }
}
const cart = { items: [{ medicineId: '9007199254740993', quantity: 3 }] }
describe('checkout preview and eligibility API', () => {
  it.each([null, 'doctor', 'admin'])('rejects guest/non-Patient %s', async role => {
    const { app, calls } = context(role)
    for (const response of [await request(app).get('/api/marketplace/eligibility?medicineIds=1'), await request(app).post('/api/marketplace/checkout/preview').set('X-CSRF-Token', token).send(cart)]) {
      expect(response.status).toBe(role ? 403 : 401)
      expect(response.headers['cache-control']).toBe('no-store')
    }
    expect(calls).toEqual([])
  })
  it.each([undefined, 'forged', 'b'.repeat(64)])('rejects missing/forged/other-session CSRF %s', async csrf => {
    const { app, calls } = context()
    const req = request(app).post('/api/marketplace/checkout/preview')
    if (csrf) req.set('X-CSRF-Token', csrf)
    const response = await req.send(cart)
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe('CSRF_INVALID')
    expect(calls).toEqual([])
  })
  it.each([
    {}, { items: [] }, { items: Array(51).fill(cart.items[0]) },
    { items: [cart.items[0], cart.items[0]] }, { ...cart, price: '0.01' },
    ...[0, 1001, 1.5, '2'].map(quantity => ({ items: [{ medicineId: '1', quantity }] })),
    ...['01', '0', '9223372036854775808', 1].map(medicineId => ({ items: [{ medicineId, quantity: 1 }] })),
    { items: [{ medicineId: '1', quantity: 1, price: '0.01' }] },
  ])('rejects invalid carts %j', async body => {
    const { app, calls } = context()
    const response = await request(app).post('/api/marketplace/checkout/preview').set('X-CSRF-Token', token).send(body)
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe('VALIDATION_ERROR')
    expect(calls).toEqual([])
  })
  it('uses current server prices and exact totals with string IDs', async () => {
    const { app, calls } = context()
    const response = await request(app).post('/api/marketplace/checkout/preview').set('X-CSRF-Token', token).send(cart)
    expect(response.status).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toMatchObject({ canPlaceOrder: true, advisory: true, total: '0.30', items: [{ ...cart.items[0], unitPrice: '0.10', lineTotal: '0.30', issues: [] }] })
    expect(calls[0][0]).toBe(7)
  })
  it('returns mixed item issues for unavailable, out-of-stock and Rx-insufficient items', async () => {
    const { app } = context('patient', [product('1'), product('2', { stock_quantity: 0 }), product('3', { prescription_classification: 'prescription_only' }), product('4', { is_active: false })])
    const response = await request(app).post('/api/marketplace/checkout/preview').set('X-CSRF-Token', token).send({ items: ['1','2','3','4','5'].map(medicineId => ({ medicineId, quantity: 1 })) })
    expect(response.body.canPlaceOrder).toBe(false)
    expect(response.body.items.map(item => item.issues)).toEqual([[], ['INSUFFICIENT_STOCK'], ['PRESCRIPTION_ELIGIBILITY_INSUFFICIENT'], ['MEDICINE_UNAVAILABLE'], ['MEDICINE_UNAVAILABLE']])
    expect(response.body.total).toBeNull()
  })
  it.each([1, 2])('reports monetary overflow consistently (line/cart case %s)', async kind => {
    const { app } = context('patient', [product('1', { price: '99999999.99' }), product('2', { price: '1.00' })])
    const response = await request(app).post('/api/marketplace/checkout/preview').set('X-CSRF-Token', token)
      .send({ items: kind === 1 ? [{ medicineId: '1', quantity: 2 }] : [{ medicineId: '1', quantity: 1 }, { medicineId: '2', quantity: 1 }] })
    expect(response.status).toBe(200)
    expect(response.body.canPlaceOrder).toBe(false)
    expect(response.body.total).toBeNull()
    expect(kind === 1 ? response.body.items[0].issues : response.body.issues).toContain('MONETARY_OVERFLOW')
  })
  it('validates eligibility filters and forwards only authenticated ownership', async () => {
    const { app, calls } = context()
    for (const query of ['medicineIds=01', 'medicineIds=1,1', 'medicineIds=1&appointmentId=0', 'medicineIds=1&patientId=9']) {
      expect((await request(app).get(`/api/marketplace/eligibility?${query}`)).status).toBe(400)
    }
    const response = await request(app).get('/api/marketplace/eligibility?medicineIds=9007199254740993&appointmentId=12')
    expect(response.status).toBe(200)
    expect(response.body.items[0]).toMatchObject({ remainingQuantity: null, prescriptions: [], requiresPrescription: false })
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(0,3)).toEqual([7, ['9007199254740993'], '12'])
  })
})
