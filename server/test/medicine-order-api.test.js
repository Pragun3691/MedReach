import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { createMedicineOrderService } from '../src/services/medicine-order.service.js'
import { AppError } from '../src/errors/app-error.js'

const token = 'e'.repeat(64)
const body = { idempotencyKey: 'demo-checkout-key-0001', expectedTotalAmount: '2.50', items: [{ medicineId: '9007199254740993', quantity: 1, expectedUnitPrice: '2.50' }] }
function context(role = 'patient', replay = false, error, allowSimulatedOrders = true) {
  const calls = []
  const medicineOrders = createMedicineOrderService({ async place(...args) { calls.push(args); if (error) throw error; return { order: { id: '9007199254740994', status: 'placed', totalAmount: '2.50', items: [] }, idempotentReplay: replay } } }, { allowSimulatedOrders })
  const app = createApp({ medicineOrders, auth: { async getSessionUser() { return { id: 7, role, isEnabled: true } } },
    sessionMiddleware(req, _res, next) { req.session = role ? { userId: 7, csrfToken: token } : {}; next() } })
  return { app, calls }
}
describe('transactional order API', () => {
  it('blocks ordinary direct checkout without invoking the order writer', async () => {
    const { app, calls } = context('patient', false, undefined, false)
    const result = await request(app).post('/api/marketplace/orders').set('X-CSRF-Token', token).send(body)
    expect(result.status).toBe(409)
    expect(result.body.error.code).toBe('MEDICINE_PAYMENT_REQUIRED')
    expect(calls).toEqual([])
  })
  it.each([null,'doctor','admin','patient'])('protects reconciliation with authentication, Patient role and CSRF: %s',async role=>{
    const {app}=context(role)
    const response=await request(app).post('/api/marketplace/orders/reconcile').send({idempotencyKey:body.idempotencyKey})
    expect(response.status).toBe(role==='patient'?403:role?403:401)
  })
  it('uses the authenticated owner and requires a valid key and matching identity for reconciliation',async()=>{
    const calls=[]
    const medicineOrders=createMedicineOrderService({async reconcile(...args){calls.push(args);return {resolved:false}}})
    const app=createApp({medicineOrders,auth:{async getSessionUser(){return {id:'9007199254740993',role:'patient',isEnabled:true}}},sessionMiddleware(req,_res,next){req.session={userId:'9007199254740993',csrfToken:token};next()}})
    const send=(payload,expected='9007199254740993')=>request(app).post('/api/marketplace/orders/reconcile').set('X-CSRF-Token',token).set('X-Marketplace-Patient',expected).send(payload)
    expect((await send({idempotencyKey:body.idempotencyKey},'9007199254740992')).status).toBe(409)
    expect((await send({idempotencyKey:'short'})).status).toBe(400)
    expect(calls).toEqual([])
    const response=await send({idempotencyKey:body.idempotencyKey})
    expect(response.status).toBe(200);expect(response.body).toEqual({resolved:false})
    expect(calls).toEqual([['9007199254740993',body.idempotencyKey]])
  })
  it.each(['8','01'])('rejects shared-cookie account mismatch %s before creating an order',async expected=>{
    const {app,calls}=context();const response=await request(app).post('/api/marketplace/orders').set('X-Marketplace-Patient',expected).set('X-CSRF-Token',token).send(body)
    expect(response.status).toBe(409);expect(response.body.error.code).toBe('MARKETPLACE_ACCOUNT_CHANGED');expect(calls).toEqual([])
  })
  it('allows the matching Patient identity fence without changing canonical checkout',async()=>{
    const {app,calls}=context();const response=await request(app).post('/api/marketplace/orders').set('X-Marketplace-Patient','7').set('X-CSRF-Token',token).send(body)
    expect(response.status).toBe(201);expect(calls).toHaveLength(1);expect(calls[0][0]).toBe(7)
  })
  it.each([null, 'doctor', 'admin'])('requires Patient authentication: %s', async role => {
    const { app, calls } = context(role)
    const response = await request(app).post('/api/marketplace/orders').set('X-CSRF-Token', token).send(body)
    expect(response.status).toBe(role ? 403 : 401)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(calls).toEqual([])
  })
  it.each([undefined, 'forged', 'f'.repeat(64)])('rejects invalid CSRF %s', async csrf => {
    const { app, calls } = context()
    const req = request(app).post('/api/marketplace/orders')
    if (csrf) req.set('X-CSRF-Token', csrf)
    expect((await req.send(body)).body.error.code).toBe('CSRF_INVALID')
    expect(calls).toEqual([])
  })
  it.each([
    {}, { ...body, patientId: 9 }, { ...body, idempotencyKey: '' }, { ...body, idempotencyKey: 'a'.repeat(101) },
    { ...body, expectedTotalAmount: 2.5 }, { ...body, expectedTotalAmount: 'NaN' }, { ...body, items: [] },
    { ...body, items: Array(51).fill(body.items[0]) }, { ...body, items: [body.items[0], body.items[0]] },
    ...[0, 1001, 1.5, '1'].map(quantity => ({ ...body, items: [{ ...body.items[0], quantity }] })),
    ...['01', '9223372036854775808', 1].map(medicineId => ({ ...body, items: [{ ...body.items[0], medicineId }] })),
    { ...body, items: [{ ...body.items[0], expectedUnitPrice: '2.501' }] },
    { ...body, items: [{ ...body.items[0], stock: 100 }] },
  ])('rejects invalid checkout %j', async payload => {
    const { app, calls } = context()
    const response = await request(app).post('/api/marketplace/orders').set('X-CSRF-Token', token).send(payload)
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe('VALIDATION_ERROR')
    expect(calls).toEqual([])
  })
  it.each([false, true])('returns the correct creation/replay response: %s', async replay => {
    const { app, calls } = context('patient', replay)
    const response = await request(app).post('/api/marketplace/orders').set('X-CSRF-Token', token).send(body)
    expect(response.status).toBe(replay ? 200 : 201)
    expect(response.body.idempotentReplay).toBe(replay)
    expect(response.body.order.id).toBe('9007199254740994')
    expect(calls[0][0]).toBe(7)
    expect(response.headers['cache-control']).toBe('no-store')
  })
  it('hashes numeric ID order and normalized money deterministically, without including the key', async () => {
    const { app, calls } = context()
    const items = [{ medicineId: '10', quantity: 1, expectedUnitPrice: '1' }, { medicineId: '2', quantity: 1, expectedUnitPrice: '1.5' }]
    for (const payload of [{ ...body, items }, { ...body, idempotencyKey: 'demo-checkout-key-0002', expectedTotalAmount: '2.5', items: items.slice().reverse().map(item => ({ ...item, expectedUnitPrice: item.medicineId === '2' ? '1.50' : '1.00' })) }]) {
      expect((await request(app).post('/api/marketplace/orders').set('X-CSRF-Token', token).send(payload)).status).toBe(201)
    }
    expect(calls[0][2]).toBe(calls[1][2])
    expect(calls[0][3].items.map(item => item.medicineId)).toEqual(['2','10'])
  })
  it.each(['MEDICINE_UNAVAILABLE','INSUFFICIENT_STOCK','PRESCRIPTION_ELIGIBILITY_INSUFFICIENT','CHECKOUT_PRICE_CHANGED','IDEMPOTENCY_KEY_CONFLICT','MONETARY_OVERFLOW'])('preserves %s error contracts', async code => {
    const { app } = context('patient', false, new AppError(409, code, 'Checkout conflict.'))
    const response = await request(app).post('/api/marketplace/orders').set('X-CSRF-Token', token).send(body)
    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: { code, message: 'Checkout conflict.' } })
  })
})
