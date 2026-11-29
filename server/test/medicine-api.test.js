import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { AppError } from '../src/errors/app-error.js'

const csrfToken = 'a'.repeat(64)
const medicine = {
  id: '9223372036854775807', name: 'Calmoferol Paracetamol', nameHi: 'कैल्मोफेरोल',
  manufacturer: 'Aarogya Labs', strength: '500 mg', dosageForm: 'tablet', category: 'pain_fever',
  description: null, descriptionHi: null, prescriptionClassification: 'otc', sellingUnit: 'tablet',
  price: '2.50', stockQuantity: 12, imagePath: '/images/medicines/tablet-otc.svg', isActive: true,
  updatedAt: '2026-11-28T00:00:00.000000Z', isReferenced: false,
}

function appWith(user = null, token = csrfToken, updateError = null) {
  const calls = []
  const { isReferenced: _isReferenced, ...catalogMedicine } = medicine
  const medicines = {
    async listCatalog(filters) { calls.push(['listCatalog', filters]); return { items: [catalogMedicine], limit: filters.limit, offset: filters.offset, total: 1 } },
    async getCatalogItem(id) { calls.push(['getCatalogItem', id]); return catalogMedicine },
    async listAdmin(filters) { calls.push(['listAdmin', filters]); return { items: [medicine], limit: filters.limit, offset: filters.offset, total: 1 } },
    async create(input) { calls.push(['create', input]); return medicine },
    async update(id, input) { calls.push(['update', id, input]); if (updateError) throw updateError; return medicine },
  }
  const auth = { async getSessionUser() { return user } }
  const sessionMiddleware = (req, _res, next) => {
    req.session = { userId: user?.id, csrfToken: token, save: callback => callback(), destroy: callback => callback() }
    next()
  }
  return { app: createApp({ auth, medicines, sessionMiddleware }), calls }
}

const createPayload = {
  name: 'Calmoferol Paracetamol', nameHi: 'कैल्मोफेरोल', manufacturer: 'Aarogya Labs', strength: '500 mg',
  dosageForm: 'tablet', category: 'pain_fever', prescriptionClassification: 'otc', sellingUnit: 'tablet',
  price: '2.5', stockQuantity: 12, isActive: true,
}

describe('medicine catalog API', () => {
  it.each(['/images/medicines/../private.svg','/images/medicines/%2e%2e/private.svg','/unrelated/image.svg'])('rejects unsupported API image paths %s',async imagePath=>{
    const {app,calls}=appWith({id:2,role:'admin',isEnabled:true},csrfToken)
    const response=await request(app).post('/api/admin/medicines').set('X-CSRF-Token',csrfToken).send({...createPayload,imagePath})
    expect(response.status).toBe(400);expect(calls).toEqual([])
  })
  it('rejects cross-session CSRF tokens for POST and PATCH and accepts only the owning token', async () => {
    const admin = { id: 2, role: 'admin', isEnabled: true }
    const firstToken = 'c'.repeat(64)
    const secondToken = 'd'.repeat(64)
    const first = appWith(admin, firstToken)
    const second = appWith(admin, secondToken)
    expect((await request(first.app).post('/api/admin/medicines').set('X-CSRF-Token', firstToken).send(createPayload)).status).toBe(201)
    for (const method of ['post', 'patch']) {
      const path = method === 'post' ? '/api/admin/medicines' : '/api/admin/medicines/1'
      const response = await request(second.app)[method](path).set('X-CSRF-Token', firstToken).send(createPayload)
      expect(response.status).toBe(403)
      expect(response.body.error.code).toBe('CSRF_INVALID')
      expect(response.headers['cache-control']).toBe('no-store')
    }
    expect(second.calls).toEqual([])
  })

  it('preserves the stale-update error contract and no-store header', async () => {
    const { app } = appWith({ id: 2, role: 'admin', isEnabled: true }, csrfToken,
      new AppError(409, 'MEDICINE_UPDATE_CONFLICT', 'Reload this medicine.'))
    const response = await request(app).patch('/api/admin/medicines/1').set('X-CSRF-Token', csrfToken)
      .send({ expectedUpdatedAt: medicine.updatedAt, stockQuantity: 1 })
    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: { code: 'MEDICINE_UPDATE_CONFLICT', message: 'Reload this medicine.' } })
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it.each(['patient', 'doctor'])('rejects %s from every Admin operation', async role => {
    const { app, calls } = appWith({ id: 1, role, isEnabled: true })
    for (const [method, path] of [['get', '/api/admin/medicines'], ['post', '/api/admin/medicines'], ['patch', '/api/admin/medicines/1']]) {
      expect((await request(app)[method](path).set('X-CSRF-Token', csrfToken).send(createPayload)).status).toBe(403)
    }
    expect(calls).toEqual([])
  })

  it.each([{ price: '-1.00' }, { price: 'NaN' }, { price: 1.5 }, { price: '1.001' }, { stockQuantity: 1.5 }, { stockQuantity: 2147483648 }])('rejects invalid product values %j', async invalid => {
    const { app, calls } = appWith({ id: 2, role: 'admin', isEnabled: true })
    const response = await request(app).post('/api/admin/medicines').set('X-CSRF-Token', csrfToken).send({ ...createPayload, ...invalid })
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe('VALIDATION_ERROR')
    expect(calls).toEqual([])
  })

  it.each(['inStock=yes', 'inStockOnly=true', 'limit=0', 'offset=-1', 'category=invalid', 'prescriptionClassification=invalid'])('rejects invalid filter %s', async query => {
    const { app, calls } = appWith({ id: 1, role: 'patient', isEnabled: true })
    expect((await request(app).get(`/api/medicines?${query}`)).status).toBe(400)
    expect(calls).toEqual([])
  })

  it('rejects empty PATCH including token-only bodies', async () => {
    const { app, calls } = appWith({ id: 2, role: 'admin', isEnabled: true })
    for (const body of [{}, { expectedUpdatedAt: medicine.updatedAt }]) {
      expect((await request(app).patch('/api/admin/medicines/1').set('X-CSRF-Token', csrfToken).send(body)).status).toBe(400)
    }
    expect(calls).toEqual([])
  })
  it('requires authentication and allows each signed-in role to browse active medicines', async () => {
    const guest = await request(appWith().app).get('/api/medicines')
    expect(guest.status).toBe(401)
    expect(guest.headers['cache-control']).toBe('no-store')
    expect(guest.body.error.code).toBe('AUTHENTICATION_REQUIRED')
    for (const role of ['patient', 'doctor', 'admin']) {
      const { app, calls } = appWith({ id: 1, role, isEnabled: true })
      const response = await request(app).get('/api/medicines?q=कैल्मो&inStock=true&limit=5')
      expect(response.status).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(response.body.items[0]).not.toHaveProperty('isReferenced')
      expect(calls[0][1]).toMatchObject({ q: 'कैल्मो', inStock: true, limit: 5, offset: 0 })
    }
  })

  it('validates canonical bigint IDs and strict catalog filters before calling services', async () => {
    const { app, calls } = appWith({ id: 1, role: 'patient', isEnabled: true })
    expect((await request(app).get('/api/medicines/01')).status).toBe(400)
    expect((await request(app).get('/api/medicines?unknown=true')).status).toBe(400)
    expect(calls).toEqual([])
  })

  it('limits catalog management to Admin and requires CSRF for mutations', async () => {
    const patient = appWith({ id: 1, role: 'patient', isEnabled: true })
    expect((await request(patient.app).get('/api/admin/medicines')).status).toBe(403)
    const { app, calls } = appWith({ id: 2, role: 'admin', isEnabled: true })
    expect((await request(app).post('/api/admin/medicines').send(createPayload)).status).toBe(403)
    expect((await request(app).post('/api/admin/medicines').set('X-CSRF-Token', 'b'.repeat(64)).send(createPayload)).status).toBe(403)
    const created = await request(app).post('/api/admin/medicines').set('X-CSRF-Token', csrfToken).send(createPayload)
    expect(created.status).toBe(201)
    expect(calls[0][1].price).toBe('2.50')
  })

  it('rejects invalid or unknown Admin mutation fields and requires optimistic update tokens', async () => {
    const { app, calls } = appWith({ id: 2, role: 'admin', isEnabled: true })
    expect((await request(app).post('/api/admin/medicines').set('X-CSRF-Token', csrfToken).send({ ...createPayload, stockQuantity: -1 })).status).toBe(400)
    expect((await request(app).post('/api/admin/medicines').set('X-CSRF-Token', csrfToken).send({ ...createPayload, unexpected: true })).status).toBe(400)
    expect((await request(app).patch('/api/admin/medicines/1').set('X-CSRF-Token', csrfToken).send({ stockQuantity: 3 })).status).toBe(400)
    const updated = await request(app).patch('/api/admin/medicines/1').set('X-CSRF-Token', csrfToken).send({ expectedUpdatedAt: medicine.updatedAt, stockQuantity: 3 })
    expect(updated.status).toBe(200)
    expect(calls).toHaveLength(1)
  })
})
