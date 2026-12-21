// Optional local acceptance harness. Never loads .env; never calls an external provider.
// Start only with explicit TEST_DATABASE_URL, after building client/dist.
import { randomUUID,createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { runner } from 'node-pg-migrate'
import { cleanupBrowserDatabase, configureAcceptanceDatabase, guardTestPool } from './guard-test-pool.js'
import { assertConnectedTestDatabase } from '../../src/config/test-database.js'

const target=configureAcceptanceDatabase(process.env)
const schema=`mr_provision_browser_${randomUUID().replaceAll('-','')}`
Object.assign(process.env,{NODE_ENV:'development',
  SESSION_SECRET:randomUUID()+randomUUID(),
  PAYMENT_ENFORCEMENT:'required'})
globalThis.fetch=async()=>{throw new Error('External network is prohibited in the medicine browser harness')}
const { getPool,closePool }=await import('../../src/db/pool.js')
const pool=guardTestPool(getPool())
pool.options.options=`-c search_path=${schema}`
let schemaCreated = false
try {
  await assertConnectedTestDatabase(pool)
  await pool.query(`CREATE SCHEMA "${schema}"`)
  schemaCreated = true
  const dbClient = await pool.connect()
  try {
    await runner({dbClient,dir:fileURLToPath(new URL('../../migrations',import.meta.url)),schema,
      migrationsSchema:schema,migrationsTable:'pgmigrations',checkOrder:true,singleTransaction:true,useGlob:false,direction:'up',logger:{info(){},warn(){},error(){},debug(){}}})
  } finally {
    dbClient.release(true)
  }
} catch(error) {
  await cleanupBrowserDatabase(pool, closePool, schemaCreated ? schema : undefined)
  throw error
}
const {provisionDemo}=await import('../../src/seed/coordinated-demo.js')
const {provisionEvaluationAccounts}=await import('../../src/seed/evaluation-accounts.js')
const targetUrl=new URL(target.connectionString)
const manifest={version:1,mode:'test',host:targetUrl.hostname,port:Number(targetUrl.port||5432),database:target.databaseName,role:decodeURIComponent(targetUrl.username),schema}
const testEnvironment={NODE_ENV:'test',TEST_DATABASE_URL:target.connectionString,DATABASE_SSL:'false'}
try {
await provisionDemo(pool,manifest,testEnvironment,{dryRun:false})
await provisionEvaluationAccounts(pool,manifest,testEnvironment,Object.fromEntries(['patient','doctor','admin'].map(role=>[role,randomUUID()])))
} catch (error) {
  await cleanupBrowserDatabase(pool, closePool, schema)
  throw error
}
const { createApp }=await import('../../src/app.js')
const { createAppointmentService }=await import('../../src/services/appointment.service.js')
const { createRazorpayProvider }=await import('../../src/services/razorpay.service.js')
const { createMedicinePaymentService }=await import('../../src/services/medicine-payment.service.js')
const { createPaymentService }=await import('../../src/services/payment.service.js')
const orders=new Map(),captures=new Map()
const provider=createRazorpayProvider({PAYMENT_ENFORCEMENT:'required',RAZORPAY_KEY_ID:'rzp_test_browser_fixture',RAZORPAY_KEY_SECRET:'synthetic-browser-key'},async(url,options={})=>{
  const parsed=new URL(url)
  const path=parsed.pathname
  let data
  if(path.endsWith('/orders')&&options.method==='POST'){
    const body=JSON.parse(options.body)
    data={...body,id:`order_browser_${orders.size+1}`,status:'created',attempts:0,amount_paid:0,amount_due:body.amount}
    orders.set(data.id,data)
  }
  else if(path.endsWith('/orders')){
    const receipt=parsed.searchParams.get('receipt')
    data={items:[...orders.values()].filter(o=>!receipt||o.receipt===receipt)}
  }
  else if(/^\/v1\/orders\/[^/]+\/payments$/.test(path)){
    const orderId=decodeURIComponent(path.split('/').at(-2))
    data={items:[...captures.values()].filter(p=>p.order_id===orderId)}
  }
  else if(/^\/v1\/orders\/[^/]+$/.test(path)){
    const orderId=decodeURIComponent(path.split('/').at(-1))
    data=orders.get(orderId)
  }
  else if(path.endsWith('/refund')){const body=JSON.parse(options.body);data={id:'rfnd_browser_'+path.split('/').at(-2),payment_id:path.split('/').at(-2),amount:body.amount,currency:'INR',status:'processed'}}
  else data=captures.get(path.split('/').at(-1))
  if(!data)throw new Error(`Unexpected mock-provider request: ${options.method||'GET'} ${path}`)
  return {ok:true,json:async()=>data}
})
const mockTokenService={
  async createVideoSession({appointmentId,user}){
    return {domain:'8x8.vc',roomName:`vpaas-magic-cookie-mock/medreach-appointment-${appointmentId}`,jwt:'synthetic-mock-jwt',expiresAt:new Date(Date.now()+3600_000).toISOString(),role:user.role}
  },
}
// Insert one synthetic appointment eligible to open & begin consultation immediately under real timing rules.
const liveDoc=(await pool.query('SELECT id FROM users WHERE email=$1',['evaluation.doctor@medreach.example.test'])).rows[0]
const livePat=(await pool.query('SELECT id FROM users WHERE email=$1',['evaluation.patient@medreach.example.test'])).rows[0]
const liveBlock=(await pool.query(`INSERT INTO availability_blocks(doctor_id,start_at,end_at,effective_fee) VALUES ($1,date_trunc('minute',now())+interval '1 minute',date_trunc('minute',now())+interval '31 minutes',0) RETURNING id`,[liveDoc.id])).rows[0]
const liveSlot=(await pool.query(`INSERT INTO slots(availability_block_id,start_at,end_at,is_active) VALUES ($1,date_trunc('minute',now())+interval '1 minute',date_trunc('minute',now())+interval '31 minutes',true) RETURNING id`,[liveBlock.id])).rows[0]
const liveAppt=(await pool.query(`INSERT INTO appointments(patient_id,slot_id,status,fee_snapshot) VALUES ($1,$2,'booked',0) RETURNING id`,[livePat.id,liveSlot.id])).rows[0]
const liveAppointmentId=Number(liveAppt.id)
const medicinePayments=createMedicinePaymentService({provider})
const api=createApp({
  appointments:createAppointmentService(undefined,undefined,mockTokenService,provider),
  medicinePayments,
  payments:createPaymentService({provider,medicinePayments}),
  sessionMiddleware:(_req,_res,next)=>next(),
})
const outer=express(),dist=fileURLToPath(new URL('../../../client/dist/',import.meta.url))
// Fixture-only role entry: no working passwords are published or printed.
const {createSessionMiddleware}=await import('../../src/session/session.js')
outer.use(createSessionMiddleware())
outer.get('/__acceptance',async(req,res)=>{
 req.session.fixtureToken=randomUUID();await new Promise((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()));
 res.type('html').send('<h1>Isolated synthetic acceptance</h1><p>medreach_test only. All external providers disabled or mocked. This role entry does not verify the login form.</p>'+['patient','doctor','admin'].map(role=>'<form method="POST" action="/__acceptance/'+role+'"><input type="hidden" name="token" value="'+req.session.fixtureToken+'"><button>Enter synthetic '+role+'</button></form>').join(''))
})
outer.post('/__acceptance/:role',express.urlencoded({extended:false,limit:'2kb'}),async(req,res)=>{
 if(req.get('origin')!=='http://127.0.0.1:3002'||req.body.token!==req.session.fixtureToken||!['patient','doctor','admin'].includes(req.params.role))return res.sendStatus(403)
 const user=(await pool.query('SELECT id FROM users WHERE email=$1',['evaluation.'+req.params.role+'@medreach.example.test'])).rows[0]
 await new Promise((resolve,reject)=>req.session.regenerate(e=>e?reject(e):resolve()));req.session.userId=String(user.id)
 await new Promise((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()))
 res.redirect(req.params.role==='doctor'?'/doctor/appointments':req.params.role==='admin'?'/admin/doctor-verifications':'/medicines')
})
outer.post('/__mock/capture',express.json(),(req,res)=>{
  const order=orders.get(req.body.orderId)
  if(!order)return res.status(404).json({error:'Unknown mock order'})
  const id=`pay_browser_${order.id}`,capture={id,order_id:order.id,amount:order.amount,currency:'INR',status:'captured'}
  captures.set(id,capture)
  res.json({razorpay_order_id:order.id,razorpay_payment_id:id,razorpay_signature:createHmac('sha256','synthetic-browser-key').update(`${order.id}|${id}`).digest('hex')})
})
outer.get('/__mock-checkout.js',(_req,res)=>res.type('js').send(`
  window.Razorpay=class {
    constructor(options){this.options=options;this.events={}}
    on(event,callback){this.events[event]=callback}
    close(){this.dialog?.remove()}
    open(){
      const dialog=document.createElement('dialog');this.dialog=dialog;
      const title=document.createElement('h2');title.textContent='Local fake Razorpay · No external payments';dialog.append(title);
      for(const [label,action] of [['Mock captured payment',async()=>{const response=await fetch('/__mock/capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({orderId:this.options.order_id})});const data=await response.json();this.close();this.options.handler(data)}],['Mock payment failure',()=>{this.close();this.events['payment.failed']?.({})}],['Close mock checkout',()=>{this.close();this.options.modal.ondismiss()}]]){
        const button=document.createElement('button');button.textContent=label;button.style.cssText='display:block;padding:16px;margin:12px;border:1px solid';button.onclick=action;dialog.append(button)
      }
      document.body.append(dialog);dialog.showModal()
    }
  }
  window.JitsiMeetExternalAPI=class {
    constructor(_domain,options){
      this.listeners=new Map()
      this.root=document.createElement('div')
      this.root.dataset.testid='mock-video-room'
      this.root.style.cssText='display:grid;place-items:center;height:100%;min-height:220px;background:#0f2747;color:#fff;padding:16px;text-align:center;border-radius:12px;'
      this.root.textContent='Local fake video room · No external JaaS connection · '+(options.roomName||'')
      options.parentNode?.append(this.root)
    }
    addEventListener(event,cb){this.listeners.set(event,cb)}
    removeEventListener(event){this.listeners.delete(event)}
    dispose(){this.root?.remove();this.listeners.clear()}
  }
`))
outer.use((req,res,next)=>req.path.startsWith('/api/')?api(req,res,next):next())
outer.use(express.static(dist,{index:false}))
outer.get('/{*path}',async(_req,res)=>res.type('html').send((await readFile(`${dist}/index.html`,'utf8')).replace('<head>','<head><script src="/__mock-checkout.js"></script>')))
const server=outer.listen(3002,'127.0.0.1',()=>console.log(JSON.stringify({ready:true,url:'http://127.0.0.1:3002',schema,database:target.databaseName,liveAppointmentId,externalProviders:'mocked'})))
let shuttingDown = false
async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  try {
    try {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    } finally {
      await cleanupBrowserDatabase(pool, closePool, schema)
    }
  } catch {
    console.error('Browser acceptance cleanup failed. Verify the disposable schema before any manual cleanup.')
    process.exitCode = 1
  }
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
