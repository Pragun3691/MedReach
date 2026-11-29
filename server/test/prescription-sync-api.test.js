import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { createCheckoutService } from '../src/services/checkout.service.js'

const row=(id='9007199254740993',overrides={})=>({prescription_item_id:id,consultation_id:'21',appointment_id:'31',medicine_id:'41',authorized_quantity:6,completed_at:'2030-01-20T00:00:00Z',expires_at:'2030-02-19T00:00:00Z',...overrides})
function context(role='patient',rows=[row()],options={}){
  const calls=[]
  const checkout=createCheckoutService({
    async syncCandidates(...args){calls.push(['candidates',...args]);return rows},
    async snapshot(...args){calls.push(['snapshot',...args]);return {medicines:[{id:'41',is_active:options.active??true,stock_quantity:options.stock??10,prescription_classification:options.otc?'otc':'prescription_only',price:'1.25'}],prescriptions:options.exhausted?[]:[{prescription_item_id:'9007199254740993',medicine_id:'41',remaining_quantity:'4',completed_at:'2030-01-20T00:00:00Z',expires_at:'2030-02-19T00:00:00Z'}]}}
  },()=>new Date('2030-02-01T00:00:00Z'))
  const app=createApp({checkout,auth:{async getSessionUser(){return {id:7,role,isEnabled:true}}},sessionMiddleware(req,_res,next){req.session=role?{userId:7}:{};next()}})
  return {app,calls}
}
describe('Patient-owned prescription synchronization read API',()=>{
  it.each(['8','01','9007199254740993'])('rejects a stale/malformed marketplace Patient header %s before any read',async owner=>{
    const {app,calls}=context();const response=await request(app).get('/api/marketplace/prescription-sync').set('X-Marketplace-Patient',owner)
    expect(response.status).toBe(409);expect(response.body.error.code).toBe('MARKETPLACE_ACCOUNT_CHANGED');expect(calls).toEqual([])
  })
  it.each([null,'doctor','admin'])('denies guest/non-Patient %s without reading prescriptions',async role=>{
    const {app,calls}=context(role);const response=await request(app).get('/api/marketplace/prescription-sync')
    expect(response.status).toBe(role?403:401);expect(response.headers['cache-control']).toBe('no-store');expect(calls).toEqual([])
  })
  it.each(['limit=0','limit=51','limit=1.2','after=01','after=0','after=9223372036854775808','patientId=9','notes=true'])('rejects invalid or foreign ownership fields: %s',async query=>{
    const {app,calls}=context();const response=await request(app).get('/api/marketplace/prescription-sync?'+query)
    expect(response.status).toBe(400);expect(response.body.error.code).toBe('VALIDATION_ERROR');expect(calls).toEqual([])
  })
  it('returns exact IDs, bounded keyset pages, immutable-item scoped and aggregate entitlement, without clinical content',async()=>{
    const {app,calls}=context('patient',[row(),row('9007199254740994')])
    const response=await request(app).get('/api/marketplace/prescription-sync?limit=1')
    expect(response.status).toBe(200);expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toMatchObject({patientId:'7',evaluatedAt:'2030-02-01T00:00:00.000Z',advisory:true,hasMore:true,nextAfter:'9007199254740993',items:[{prescriptionItemId:'9007199254740993',consultationId:'21',appointmentId:'31',medicineId:'41',authorizedQuantity:6,remainingQuantity:'4',aggregateRemainingQuantity:'4'}]})
    expect(Object.keys(response.body.items[0]).sort()).toEqual(['consultationId','appointmentId','prescriptionItemId','medicineId','authorizedQuantity','completedAt','expiresAt','available','stockQuantity','requiresPrescription','remainingQuantity','aggregateRemainingQuantity'].sort())
    expect(calls[0]).toEqual(['candidates',7,{limit:1},'2030-02-01T00:00:00.000Z'])
    expect(calls[1]).toEqual(['snapshot',7,['41'],undefined,'2030-02-01T00:00:00.000Z'])
  })
  it.each([{active:false},{stock:0},{exhausted:true},{otc:true}])('projects advisory availability without mutating orders or entitlement: %j',async options=>{
    const {app,calls}=context('patient',[row()],options)
    const response=await request(app).get('/api/marketplace/prescription-sync?after=12&limit=50')
    expect(response.status).toBe(200)
    expect(response.body.items[0]).toMatchObject({available:options.active!==false,stockQuantity:options.active===false?0:options.stock??10,remainingQuantity:options.otc?'6':options.active===false||options.exhausted?'0':'4',aggregateRemainingQuantity:options.otc?null:options.active===false||options.exhausted?'0':'4'})
    expect(calls.map(call=>call[0])).toEqual(['candidates','snapshot'])
  })
  it('returns an empty page without querying product or entitlement data unnecessarily',async()=>{
    const {app,calls}=context('patient',[]);const response=await request(app).get('/api/marketplace/prescription-sync')
    expect(response.body).toMatchObject({items:[],hasMore:false,nextAfter:null});expect(calls).toHaveLength(1)
  })
})
