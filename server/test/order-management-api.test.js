import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { AppError } from '../src/errors/app-error.js'

const token = 'a'.repeat(64)
function context(role = 'patient', error) {
  const calls = []
  const service = Object.fromEntries(['list','get','transition','cancel'].map(method => [method, async (...args) => {
    calls.push([method, ...args]); if (error) throw error
    return method === 'list' ? { items: [], limit: 20, offset: 0, total: 0 } : { id: '9007199254740993', simulated: true }
  }]))
  return { calls, app: createApp({ orderManagement: service,
    auth: { async getSessionUser() { return { id: 7, role, isEnabled: true } } },
    sessionMiddleware(req, _res, next) { req.session = role ? { userId: 7, csrfToken: token } : {}; next() },
  }) }
}
const patientPath = '/api/marketplace/orders'
const adminPath = '/api/admin/medicine-orders'
describe('order management API security and contracts', () => {
  it.each([null,'doctor','admin'])('protects Patient order endpoints from %s', async role => {
    const { app, calls } = context(role)
    for (const [method,path] of [['get',patientPath],['get',patientPath+'/1'],['post',patientPath+'/1/cancel']]) {
      const response = await request(app)[method](path).set('X-CSRF-Token', token).send({})
      expect(response.status).toBe(role ? 403 : 401)
      expect(response.headers['cache-control']).toBe('no-store')
    }
    expect(calls).toEqual([])
  })
  it.each([null,'patient','doctor'])('protects Admin endpoints from %s', async role => {
    const { app, calls } = context(role)
    for (const [method,path] of [['get',adminPath],['get',adminPath+'/1'],['post',adminPath+'/1/cancel'],['patch',adminPath+'/1/status']]) {
      expect((await request(app)[method](path).set('X-CSRF-Token', token).send({ reason:'Demo',status:'confirmed' })).status).toBe(role ? 403 : 401)
    }
    expect(calls).toEqual([])
  })
  it.each([undefined,'forged','b'.repeat(64)])('requires current session CSRF: %s', async csrf => {
    for (const [role,method,path,body] of [['patient','post',patientPath+'/1/cancel',{}],['admin','post',adminPath+'/1/cancel',{reason:'Demo'}],['admin','patch',adminPath+'/1/status',{status:'confirmed'}]]) {
      const { app, calls } = context(role)
      const req = request(app)[method](path)
      if (csrf) req.set('X-CSRF-Token', csrf)
      const response = await req.send(body)
      expect(response.status).toBe(403)
      expect(response.body.error.code).toBe('CSRF_INVALID')
      expect(calls).toEqual([])
    }
  })
  it.each(['limit=0','limit=51','offset=-1','status=unknown','patientId=9'])('rejects malformed list filters %s', async query => {
    const { app, calls } = context()
    expect((await request(app).get(patientPath+'?'+query)).status).toBe(400)
    expect(calls).toEqual([])
  })
  it('passes authenticated identity and validated list filters and canonical IDs', async () => {
    const { app, calls } = context()
    expect((await request(app).get(patientPath+'?status=placed&limit=5&offset=2')).status).toBe(200)
    expect(calls[0]).toEqual(['list', { id:7,role:'patient',isEnabled:true }, { status:'placed',limit:5,offset:2 }])
    const response = await request(app).get(patientPath+'/9007199254740993')
    expect(response.body.order.id).toBe('9007199254740993')
    expect(calls[1][2]).toBe('9007199254740993')
    expect((await request(app).get(patientPath+'/01')).status).toBe(400)
  })
  it('requires an Admin reason, accepts optional Patient reason and rejects unknown fields', async () => {
    const admin = context('admin')
    for (const body of [{},{reason:''},{reason:'x',patientId:1}]) expect((await request(admin.app).post(adminPath+'/1/cancel').set('X-CSRF-Token',token).send(body)).status).toBe(400)
    expect((await request(admin.app).post(adminPath+'/1/cancel').set('X-CSRF-Token',token).send({reason:' Demo reason '})).status).toBe(200)
    expect(admin.calls[0][3]).toBe('Demo reason')
    const patient = context()
    expect((await request(patient.app).post(patientPath+'/1/cancel').set('X-CSRF-Token',token).send({})).status).toBe(200)
  })
  it('validates status requests strictly', async () => {
    const { app } = context('admin')
    for (const body of [{},{status:'invented'},{status:'confirmed',reason:'extra'}]) expect((await request(app).patch(adminPath+'/1/status').set('X-CSRF-Token',token).send(body)).status).toBe(400)
    expect((await request(app).patch(adminPath+'/1/status').set('X-CSRF-Token',token).send({status:'confirmed'})).status).toBe(200)
  })
  it.each([[404,'MEDICINE_ORDER_NOT_FOUND'],[409,'MEDICINE_ORDER_STATE_CONFLICT'],[409,'INVENTORY_OVERFLOW']])('preserves error %s %s without caching', async (status,code) => {
    const { app } = context('patient', new AppError(status,code,'Order unavailable.'))
    const response = await request(app).post(patientPath+'/1/cancel').set('X-CSRF-Token',token).send({})
    expect(response.status).toBe(status)
    expect(response.body).toEqual({error:{code,message:'Order unavailable.'}})
    expect(response.headers['cache-control']).toBe('no-store')
  })
})
