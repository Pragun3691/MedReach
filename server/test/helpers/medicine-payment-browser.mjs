// Optional local acceptance harness. Never loads .env; never calls an external provider.
// Start only with explicit TEST_DATABASE_URL, after building client/dist.
import { randomUUID,createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { runner } from 'node-pg-migrate'
import { assertSafeTestDatabaseUrl,assertConnectedTestDatabase,stripRealProviderCredentialsFromEnv } from '../../src/config/test-database.js'

const target=assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL)
stripRealProviderCredentialsFromEnv(process.env)
const schema=`mr_medicine_browser_${randomUUID().replaceAll('-','')}`
Object.assign(process.env,{DATABASE_URL:target.connectionString,DATABASE_SSL:'false',NODE_ENV:'development',
  PGOPTIONS:`-c search_path=${schema}`,SESSION_SECRET:'synthetic-browser-session-secret-00000000',
  PAYMENT_ENFORCEMENT:'required',MEDICAL_NEWS_SYNC_ENABLED:'false',EMAIL_PROVIDER:'disabled'})
globalThis.fetch=async()=>{throw new Error('External network is prohibited in the medicine browser harness')}
const { getPool,closePool }=await import('../../src/db/pool.js')
const pool=getPool()
await assertConnectedTestDatabase(pool)
const role=(await pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0]
if(!role||role.rolsuper||role.rolcreatedb||role.rolcreaterole)throw new Error('Restricted test role required')
await pool.query(`CREATE SCHEMA "${schema}"`)
try { await runner({databaseUrl:target.connectionString,dir:fileURLToPath(new URL('../../migrations',import.meta.url)),schema,
  migrationsSchema:schema,migrationsTable:'pgmigrations',checkOrder:true,singleTransaction:true,useGlob:false,direction:'up',logger:{info(){},warn(){},error(){},debug(){}}}) }
catch(error){await pool.query(`DROP SCHEMA "${schema}" CASCADE`);await closePool();throw error}
const {hashPassword}=await import('../../src/security/password.js')
const password=await hashPassword('Marketplace-Only-Synthetic-7vP9!')
const patient=(await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES('Synthetic Marketplace Patient','payment-browser@example.test',$1,'patient') RETURNING id",[password])).rows[0].id
await pool.query('INSERT INTO patient_profiles(user_id) VALUES($1)',[patient])
await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES('Synthetic Marketplace Admin','payment-admin@example.test',$1,'admin')",[password])
for(let n=1;n<=13;n++)await pool.query(`INSERT INTO medicines(name,name_hi,manufacturer,strength,dosage_form,category,
  prescription_classification,selling_unit,price,stock_quantity,image_path) VALUES($1,$2,'Synthetic Labs','Demo','tablet','other','otc','tablet',2.50,20,$3)`,
[`Synthetic Medicine ${String(n).padStart(2,'0')}`,`काल्पनिक दवा ${n}`,`/images/medicines/demo-${String(n).padStart(2,'0')}.svg`])
const { createApp }=await import('../../src/app.js')
const { createRazorpayProvider }=await import('../../src/services/razorpay.service.js')
const { createMedicinePaymentService }=await import('../../src/services/medicine-payment.service.js')
const { createPaymentService }=await import('../../src/services/payment.service.js')
const orders=new Map(),captures=new Map()
const provider=createRazorpayProvider({PAYMENT_ENFORCEMENT:'required',RAZORPAY_KEY_ID:'rzp_test_browser_fixture',RAZORPAY_KEY_SECRET:'synthetic-browser-key'},async(url,options={})=>{
  let data
  if(url.endsWith('/orders')){const body=JSON.parse(options.body);data={...body,id:`order_browser_${orders.size+1}`};orders.set(data.id,data)}
  else if(url.includes('/orders?'))data={items:[...orders.values()]}
  else if(url.endsWith('/payments')&&url.includes('/orders/'))data={items:[...captures.values()].filter(p=>url.includes(`/${p.order_id}/`))}
  else if(url.endsWith('/refund')){const body=JSON.parse(options.body);data={id:'rfnd_browser_'+url.split('/').at(-2),payment_id:url.split('/').at(-2),amount:body.amount,currency:'INR',status:'processed'}}
  else data=captures.get(url.split('/').at(-1))
  if(!data)throw new Error('Unexpected mock-provider request')
  return {ok:true,json:async()=>data}
})
const medicinePayments=createMedicinePaymentService({provider})
const api=createApp({medicinePayments,payments:createPaymentService({provider,medicinePayments})})
const outer=express(),dist=fileURLToPath(new URL('../../../client/dist/',import.meta.url))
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
`))
outer.use((req,res,next)=>req.path.startsWith('/api/')?api(req,res,next):next())
outer.use(express.static(dist,{index:false}))
outer.get('/{*path}',async(_req,res)=>res.type('html').send((await readFile(`${dist}/index.html`,'utf8')).replace('<head>','<head><script src="/__mock-checkout.js"></script>')))
const server=outer.listen(3001,'127.0.0.1',()=>console.log(JSON.stringify({ready:true,url:'http://127.0.0.1:3001',schema,database:target.databaseName,externalProviders:'mocked'})))
async function shutdown(){server.close();await assertConnectedTestDatabase(pool);await pool.query(`DROP SCHEMA "${schema}" CASCADE`);await closePool()}
process.on('SIGINT',()=>shutdown().then(()=>process.exit(0)))
process.on('SIGTERM',()=>shutdown().then(()=>process.exit(0)))
