import request from 'supertest'
import { describe,expect,it,vi } from 'vitest'
import { createApp } from '../src/app.js'
import { createDocumentService } from '../src/services/document.service.js'
import { createDoctorCredentialService } from '../src/services/doctor-credential.service.js'
import { pdfBytes,pngBytes,syntheticPdf } from './helpers/document-fixtures.js'

const token='a'.repeat(64)
function context(role) {
  const store=vi.fn(async data=>({id:1,filename:data.filename,mime_type:data.mimeType,byte_size:data.byteSize,created_at:new Date()}))
  const app=createApp({documents:createDocumentService({createForPatient:store}),doctorCredentials:createDoctorCredentialService({upload:store}),
    auth:{async getSessionUser(){return {id:'1',role,isEnabled:true}}},sessionMiddleware(req,_res,next){req.session=role?{userId:'1',csrfToken:token}:{};next()}})
  return {app,store}
}
const paths={patient:'/api/documents',doctor:'/api/doctors/me/verification/documents'}
function send(app,role,bytes=pdfBytes,mime='application/pdf',csrf=token){
  const call=request(app).post(paths[role]).set('Content-Type',mime).set('X-Document-Filename',mime==='image/png'?'fixture.png':'fixture.pdf').set('X-Credential-Type','registration_certificate')
  if(csrf)call.set('X-CSRF-Token',csrf)
  return call.send(bytes)
}
describe.each(['patient','doctor'])('%s upload boundary',role=>{
  it('rejects suspicious/malformed/spoofed/oversized documents before storage and still accepts a valid upload',async()=>{
    const {app,store}=context(role)
    for(const [bytes,mime,status]of [[syntheticPdf('',{catalogEntries:'/OpenAction 5 0 R'}),'application/pdf',400],[Buffer.from('%PDF-1.4\ntruncated'),'application/pdf',400],[pngBytes.subarray(0,12),'image/png',400],[pdfBytes,'image/png',role==='patient'?400:415],[Buffer.alloc(2*1024*1024+1),'application/pdf',413]]){
      expect((await send(app,role,bytes,mime)).status).toBe(status)
    }
    expect(store).not.toHaveBeenCalled()
    expect((await send(app,role)).status).toBe(201);expect(store).toHaveBeenCalledTimes(1)
  })
  it('rejects unauthenticated, wrong-role and CSRF-invalid uploads before storage',async()=>{
    for(const actor of [null,'admin',role==='patient'?'doctor':'patient']){
      const {app,store}=context(actor);expect((await send(app,role)).status).toBe(actor?403:401);expect(store).not.toHaveBeenCalled()
    }
    const {app,store}=context(role);expect((await send(app,role,pdfBytes,'application/pdf',null)).status).toBe(403);expect(store).not.toHaveBeenCalled()
  })
  it('limits repeated invalid uploads before buffering more files',async()=>{
    const {app,store}=context(role)
    for(let index=0;index<30;index+=1)expect((await send(app,role,Buffer.from('invalid'))).status).toBe(role==='patient'?400:415)
    const rejected=await send(app,role);expect(rejected.status).toBe(429);expect(rejected.headers['retry-after']).toBeDefined();expect(store).not.toHaveBeenCalled()
  })
})
