import request from 'supertest'
import { vi } from 'vitest'
import { createHmac } from 'node:crypto'
import { createApp } from '../src/app.js'
import { createMedicinePaymentRepository } from '../src/data-access/medicine-payment.repository.js'
import { createMedicinePaymentService } from '../src/services/medicine-payment.service.js'
import { createRazorpayProvider } from '../src/services/razorpay.service.js'
import { createOrderManagementRepository } from '../src/data-access/order-management.repository.js'
import { createPaymentService } from '../src/services/payment.service.js'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { createDatabaseConfig } from '../src/config/database.js'
import { createCheckoutRepository } from '../src/data-access/checkout.repository.js'
import { createMedicineOrderRepository } from '../src/data-access/medicine-order.repository.js'
import { createMedicineOrderService } from '../src/services/medicine-order.service.js'
import { createCheckoutService } from '../src/services/checkout.service.js'
import { createMedicineRepository } from '../src/data-access/medicine.repository.js'
import { createMedicineService } from '../src/services/medicine.service.js'

const testDatabaseUrl = process.env.TEST_DATABASE_URL

describe.skipIf(!testDatabaseUrl)('medicine payment reservations and captured fulfillment', () => {
  let payments, paymentRepo, provider, providerFetch, providerOrders, providerPayments, adminId, admin, fetchFailure
  let pool, schema, repository, catalog, doctorId, patientId, appointmentId, consultationId, medicine
  beforeAll(async () => {
    assertSafeTestDatabaseUrl(testDatabaseUrl)
    schema = `medicine_orders_${randomUUID().replaceAll('-', '')}`
    pool = new pg.Pool({ ...createDatabaseConfig({ ...process.env, DATABASE_URL: testDatabaseUrl }), options: `-c search_path=${schema}`, max: 5, statement_timeout: 10000 })
    await assertConnectedTestDatabase(pool)
    await pool.query(`CREATE SCHEMA "${schema}"`)
    const directory = new URL('../migrations/', import.meta.url)
    for (const name of (await readdir(directory)).filter(name => /^\d+_.+\.js$/.test(name)).sort()) {
      const { up } = await import(new URL(name, directory).href)
      const pgm = new MigrationBuilder({ query() { throw new Error('Unexpected query') } }, undefined, false, console)
      up(pgm)
      await pool.query(pgm.getSql())
    }
    paymentRepo=createMedicinePaymentRepository(()=>pool)
    admin=createOrderManagementRepository(()=>pool)
    adminId=(await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES('Synthetic Admin','payment-admin@example.test','synthetic','admin') RETURNING id")).rows[0].id
    repository = createCheckoutService(createCheckoutRepository(() => pool))
    catalog = createMedicineService(createMedicineRepository(() => pool))
    doctorId = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Demo Doctor','clinical-doctor@example.test','synthetic','doctor') RETURNING id")).rows[0].id
    await pool.query("INSERT INTO doctor_profiles(user_id,qualification) VALUES ($1,'Demo')", [doctorId])
    patientId = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Demo Patient','clinical-patient@example.test','synthetic','patient') RETURNING id")).rows[0].id
    await pool.query('INSERT INTO patient_profiles(user_id) VALUES ($1)', [patientId])
    const block = (await pool.query("INSERT INTO availability_blocks(doctor_id,start_at,end_at) VALUES ($1,'2030-01-01T09:00Z','2030-01-01T10:00Z') RETURNING id", [doctorId])).rows[0].id
    const slot = (await pool.query("INSERT INTO slots(availability_block_id,start_at,end_at) VALUES ($1,'2030-01-01T09:00Z','2030-01-01T09:30Z') RETURNING id", [block])).rows[0].id
    appointmentId = (await pool.query('INSERT INTO appointments(patient_id,slot_id) VALUES ($1,$2) RETURNING id', [patientId, slot])).rows[0].id
    consultationId = (await pool.query('INSERT INTO consultations(appointment_id,started_at) VALUES ($1,now()) RETURNING id', [appointmentId])).rows[0].id
  }, 30000)
  afterAll(async () => {
    if (!pool) return
    try { await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`) } finally { await pool.end() }
  })
  beforeEach(async () => {
    await pool.query('DELETE FROM medicine_payment_webhook_events; DELETE FROM medicine_entitlement_reservations; DELETE FROM medicine_inventory_reservations; DELETE FROM medicine_payments')
    providerOrders=new Map();providerPayments=new Map();fetchFailure=null
    providerFetch=vi.fn(async(url,options={})=>{
      if(fetchFailure)throw new Error('Synthetic provider timeout')
      const body=options.body?JSON.parse(options.body):null
      let data
      if(url.endsWith('/orders')){data={id:'order_med_'+(providerOrders.size+1),...body};providerOrders.set(data.id,data)}
      else if(url.endsWith('/payments')&&url.includes('/orders/')) data={items:[...providerPayments.values()].filter(p=>url.includes('/'+p.order_id+'/'))}
      else if(url.includes('/orders?'))data={items:[...providerOrders.values()]}
      else if(url.endsWith('/refund'))data={id:'rfnd_med_1',payment_id:url.split('/').at(-2),amount:body.amount,currency:'INR',status:'processed'}
      else data=providerPayments.get(url.split('/').at(-1))
      if(!data)throw new Error('Unmocked provider request')
      return {ok:true,json:async()=>data}
    })
    provider=createRazorpayProvider({PAYMENT_PROVIDER:'razorpay',PAYMENT_ENFORCEMENT:'required',RAZORPAY_KEY_ID:'rzp_test_synthetic_medicine',RAZORPAY_KEY_SECRET:'synthetic-secret',RAZORPAY_WEBHOOK_SECRET:'synthetic-webhook'},providerFetch)
    payments=createMedicinePaymentService({repository:paymentRepo,provider})
    await pool.query('DELETE FROM medicine_prescription_allocations; DELETE FROM medicine_order_items; DELETE FROM medicine_orders; DELETE FROM consultation_prescription_items')
    await pool.query("UPDATE appointments SET status='booked' WHERE id=$1", [appointmentId])
    await pool.query("UPDATE consultations SET finished_at=NULL,notes='' WHERE id=$1", [consultationId])
    await pool.query('DELETE FROM medicines')
    await pool.query("SELECT setval(pg_get_serial_sequence('medicines','id'),9007199254740993,false)")
    medicine = await catalog.create({ name: 'Zora Fictional', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'prescription_only', sellingUnit: 'tablet', price: '1.00', stockQuantity: 10, isActive: true })
  })

  const eligibility = (ids = [medicine.id], appointment) => repository.eligibility(patientId, { medicineIds: ids, appointmentId: appointment })
  async function complete(at = new Date(Date.now() - 3600000).toISOString()) {
    await pool.query("UPDATE appointments SET status='completed' WHERE id=$1", [appointmentId])
    await pool.query("UPDATE consultations SET started_at=$2::timestamptz-interval '1 hour', finished_at=$2 WHERE id=$1", [consultationId, at])
  }
  async function rx({ id = medicine.id, quantity = 10, position = 0, consultation = consultationId } = {}) {
    return (await pool.query("INSERT INTO consultation_prescription_items(consultation_id,position,medicine_name,dosage,frequency,duration,medicine_id,authorized_quantity) VALUES ($1,$2,'Synthetic Rx','demo','daily','3 days',$3,$4) RETURNING id", [consultation, position, id, id == null ? null : quantity])).rows[0].id
  }
  function checkout(items = [{ medicineId: medicine.id, quantity: 2, expectedUnitPrice: '1.00' }], total = '2.00', key = randomUUID()) {
    return { idempotencyKey: key, expectedTotalAmount: total, items }
  }
  async function otc() {
    return catalog.create({ name: 'Bela Fictional', nameHi: 'बेला', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'otc', sellingUnit: 'tablet', price: '0.10', stockQuantity: 10, isActive: true })
  }
  async function stock(id = medicine.id) { return (await pool.query('SELECT stock_quantity FROM medicines WHERE id=$1', [id])).rows[0].stock_quantity }

  async function otherPatient(){
    const id=(await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES('Synthetic Other Patient',$1,'synthetic','patient') RETURNING id",[randomUUID()+'@example.test'])).rows[0].id
    await pool.query('INSERT INTO patient_profiles(user_id) VALUES($1)',[id]);return id
  }
  async function start(payload=checkout()) {await rx();await complete();return payments.create(patientId,payload)}
  function captured(result,overrides={}) {
    const data={id:'pay_med_'+result.payment.id,order_id:result.checkout.orderId,amount:result.checkout.amountPaise,currency:'INR',status:'captured',...overrides}
    providerPayments.set(data.id,data)
    return {razorpayOrderId:result.checkout.orderId,razorpayPaymentId:data.id,razorpaySignature:createHmac('sha256','synthetic-secret').update(result.checkout.orderId+'|'+data.id).digest('hex')}
  }
  async function verify(result,overrides={}){return payments.verify(patientId,captured(result,overrides))}
  async function count(table){return (await pool.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n}
  async function webhook(result,event='payment.captured',overrides={},eventId=randomUUID()){
    const data=captured(result,overrides)
    const entity=providerPayments.get(data.razorpayPaymentId)
    const payload={event,payload:{payment:{entity}}}
    const raw=Buffer.from(JSON.stringify(payload)),signature=createHmac('sha256','synthetic-webhook').update(raw).digest('hex')
    const service=createPaymentService({repository:{},provider,medicinePayments:payments})
    return service.handleWebhook({rawBodyBuffer:raw,signature,eventIdHeader:eventId})
  }
  it('reserves without consuming stock or Rx, then captures exactly once across concurrent verification and recovery',async()=>{
    const payload=checkout(),a=await start(payload)
    expect(a.checkout.amountPaise).toBe(200);expect(a.order).toBeNull();expect(await stock()).toBe(10)
    expect(await count('medicine_orders')).toBe(0);expect(await count('medicine_prescription_allocations')).toBe(0)
    expect((await eligibility()).items[0].remainingQuantity).toBe('8')
    const signed=captured(a),results=await Promise.all([payments.verify(patientId,signed),payments.verify(patientId,signed)])
    expect(results[0].order.id).toBe(results[1].order.id);expect(results[0].order.payment.status).toBe('captured')
    expect(await count('medicine_orders')).toBe(1);expect(await stock()).toBe(8)
    expect((await payments.reconcile(patientId,payload.idempotencyKey)).order.id).toBe(results[0].order.id)
    expect((await payments.create(patientId,payload)).order.id).toBe(results[0].order.id)
    expect(providerFetch.mock.calls.filter(([url,opts])=>url.endsWith('/orders')&&opts.method==='POST')).toHaveLength(1)
  })
  it('rejects zero-total online checkout explicitly without a provider call or unpaid order',async()=>{
    const product=await otc();await pool.query('UPDATE medicines SET price=0 WHERE id=$1',[product.id])
    await expect(payments.create(patientId,checkout([{medicineId:product.id,quantity:1,expectedUnitPrice:'0.00'}],'0.00'))).rejects.toMatchObject({code:'MEDICINE_PAYMENT_AMOUNT_UNSUPPORTED'})
    expect(providerFetch).not.toHaveBeenCalled();expect(await count('medicine_orders')).toBe(0)
  })
  it('rejects tampered price and total before any provider call',async()=>{
    await rx();await complete()
    await expect(payments.create(patientId,checkout(undefined,'0.01'))).rejects.toMatchObject({code:'CHECKOUT_PRICE_CHANGED'})
    await expect(payments.create(patientId,checkout([{medicineId:medicine.id,quantity:2,expectedUnitPrice:'0.01'}],'0.02'))).rejects.toMatchObject({code:'CHECKOUT_PRICE_CHANGED'})
    expect(providerFetch).not.toHaveBeenCalled();expect(await count('medicine_payments')).toBe(0)
  })
  it('serializes competing stock reservations and releases cancelled holds',async()=>{
    await rx({quantity:20});await complete()
    const payload=()=>checkout([{medicineId:medicine.id,quantity:6,expectedUnitPrice:'1.00'}],'6.00')
    const results=await Promise.allSettled([payments.create(patientId,payload()),payments.create(patientId,payload())])
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    expect(results.find(r=>r.status==='rejected').reason.code).toBe('INSUFFICIENT_STOCK')
    await payments.cancel(patientId,results.find(r=>r.status==='fulfilled').value.payment.id)
    expect((await payments.create(patientId,payload())).checkout).toBeTruthy();expect(await stock()).toBe(10)
  })
  it('serializes stock across two Patients',async()=>{
    const product=await otc();await pool.query('UPDATE medicines SET stock_quantity=1 WHERE id=$1',[product.id])
    const other=await otherPatient(),payload=()=>checkout([{medicineId:product.id,quantity:1,expectedUnitPrice:'0.10'}],'0.10')
    const results=await Promise.allSettled([payments.create(patientId,payload()),payments.create(other,payload())])
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    expect(results.find(r=>r.status==='rejected').reason.code).toBe('INSUFFICIENT_STOCK')
  })
  it('reserves prescription entitlement independently of stock',async()=>{
    await rx({quantity:3});await complete()
    await payments.create(patientId,checkout())
    await expect(payments.create(patientId,checkout())).rejects.toMatchObject({code:'PRESCRIPTION_ELIGIBILITY_INSUFFICIENT'})
    expect(await count('medicine_prescription_allocations')).toBe(0)
  })
  it('releases expiry logically and records late capture as refund required',async()=>{
    const a=await start();await pool.query("UPDATE medicine_payments SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[a.payment.id])
    expect((await eligibility()).items[0].remainingQuantity).toBe('10')
    const b=await payments.create(patientId,checkout());expect(b.checkout).toBeTruthy()
    const late=await verify(a);expect(late.payment).toMatchObject({status:'reconciliation_required',refundStatus:'refund_required'});expect(late.order).toBeNull();expect(await stock()).toBe(10)
  })
  it.each(['cancelled','failed'])('retains late captures following %s',async state=>{
    const a=await start()
    if(state==='cancelled')await payments.cancel(patientId,a.payment.id)
    else await webhook(a,'payment.failed')
    const result=await verify(a);expect(result.payment.refundStatus).toBe('refund_required');expect(result.order).toBeNull()
  })
  it.each([{amount:201},{currency:'USD'}])('persists captured mismatched money for reconciliation %j',async overrides=>{
    const a=await start(),result=await verify(a,overrides)
    expect(result.payment.status).toBe('reconciliation_required');expect(result.payment.refundStatus).toBe('refund_required');expect(await stock()).toBe(10)
    providerFetch.mockClear()
    await expect(payments.refund(adminId,a.payment.id)).rejects.toMatchObject({
      code: overrides.currency ? 'REFUND_CURRENCY_REVIEW_REQUIRED' : 'REFUND_REVIEW_REQUIRED',
    })
    expect(providerFetch).not.toHaveBeenCalled()
  })
  it.each(['price','stock','prescription','disabled'])('records captured but unfulfillable %s without partial stock consumption',async change=>{
    const a=await start()
    if(change==='price')await pool.query("UPDATE medicines SET price=2 WHERE id=$1",[medicine.id])
    if(change==='stock')await pool.query('UPDATE medicines SET stock_quantity=0 WHERE id=$1',[medicine.id])
    if(change==='prescription')await pool.query("UPDATE consultations SET finished_at=now()-interval '721 hours',started_at=now()-interval '722 hours' WHERE id=$1",[consultationId])
    if(change==='disabled')await pool.query('UPDATE users SET is_enabled=false WHERE id=$1',[patientId])
    try{expect((await verify(a)).payment.refundStatus).toBe('refund_required');expect(await count('medicine_orders')).toBe(0);expect(await count('medicine_prescription_allocations')).toBe(0)}
    finally{await pool.query('UPDATE users SET is_enabled=true WHERE id=$1',[patientId])}
  })
  it('rejects signature, unrelated order, uncaptured status and cross-account verification',async()=>{
    const a=await start(),signed=captured(a)
    await expect(payments.verify(patientId,{...signed,razorpaySignature:'a'.repeat(64)})).rejects.toMatchObject({code:'PAYMENT_SIGNATURE_INVALID'})
    await expect(payments.verify(await otherPatient(),signed)).rejects.toMatchObject({status:404})
    await expect(verify(a,{order_id:'order_unrelated'})).rejects.toMatchObject({code:'PAYMENT_ORDER_MISMATCH'})
    await expect(verify(a,{status:'authorized'})).rejects.toMatchObject({code:'PAYMENT_NOT_CAPTURED'})
    expect(await count('medicine_orders')).toBe(0)
  })
  it('keeps idempotency bound to the original payload and refuses cross-account cancellation/recovery',async()=>{
    const payload=checkout(),a=await start(payload),other=await otherPatient()
    await expect(payments.create(patientId,{...payload,expectedTotalAmount:'3.00'})).rejects.toMatchObject({code:'IDEMPOTENCY_KEY_CONFLICT'})
    await expect(payments.cancel(other,a.payment.id)).rejects.toMatchObject({status:404})
    expect(await payments.reconcile(other,payload.idempotencyKey)).toEqual({resolved:false})
  })
  it('reconciles lost provider creation responses without creating another order',async()=>{
    const payload=checkout();await rx();await complete()
    const create=provider.createOrder.bind(provider);provider.createOrder=async input=>{await create(input);throw Object.assign(new Error('Lost response'),{status:503})}
    await expect(payments.create(patientId,payload)).rejects.toMatchObject({status:503})
    const recovered=await payments.create(patientId,payload);expect(recovered.checkout.orderId).toBe('order_med_1')
    expect(providerOrders.size).toBe(1)
  })
  it('never retries uncertain creation blindly when no provider order can be found',async()=>{
    const payload=checkout();await rx();await complete();fetchFailure=true
    await expect(payments.create(patientId,payload)).rejects.toMatchObject({status:503})
    fetchFailure=false
    await expect(payments.create(patientId,payload)).rejects.toMatchObject({code:'PAYMENT_ORDER_UNCERTAIN'})
    expect(providerOrders.size).toBe(0);expect(await count('medicine_orders')).toBe(0)
  })
  it('fails closed before reservation when the provider is unavailable or live',async()=>{
    for(const key of ['', 'rzp_live_synthetic']){
      const service=createMedicinePaymentService({repository:paymentRepo,provider:createRazorpayProvider({PAYMENT_ENFORCEMENT:'required',RAZORPAY_KEY_ID:key,RAZORPAY_KEY_SECRET:'synthetic'},providerFetch)})
      await expect(service.create(patientId,checkout())).rejects.toMatchObject({code:'PAYMENT_PROVIDER_UNAVAILABLE'})
    }
    expect(await count('medicine_payments')).toBe(0);expect(providerFetch).not.toHaveBeenCalled()
  })
  it('blocks legacy placement even without a configured payment provider',async()=>{
    const service=createMedicineOrderService(createMedicineOrderRepository(()=>pool))
    await expect(service.place(patientId,checkout())).rejects.toMatchObject({code:'MEDICINE_PAYMENT_REQUIRED'})
    expect(await count('medicine_orders')).toBe(0)
    expect(await count('medicine_payments')).toBe(0)
  })
  it('deduplicates signed raw capture webhooks and ignores a later failure',async()=>{
    const a=await start(),id=randomUUID()
    await webhook(a,'payment.captured',{},id);await webhook(a,'payment.captured',{},id);await webhook(a,'payment.failed')
    expect(await count('medicine_orders')).toBe(1);expect(await stock()).toBe(8)
    expect((await paymentRepo.find({id:a.payment.id})).status).toBe('captured')
    expect(await count('medicine_payment_webhook_events')).toBe(2)
  })
  it('requires raw webhook signatures before routing medicine events',async()=>{
    const service=createPaymentService({repository:{},provider,medicinePayments:payments})
    await expect(service.handleWebhook({rawBodyBuffer:Buffer.from('{}'),signature:'a'.repeat(64)})).rejects.toMatchObject({code:'WEBHOOK_SIGNATURE_INVALID'})
    expect(await count('medicine_payment_webhook_events')).toBe(0)
  })
  it('restores cancelled paid inventory and Rx once, requires Admin for refunds and records authoritative completion',async()=>{
    const a=await start(),done=await verify(a)
    await admin.cancel({id:patientId,role:'patient'},done.order.id,'Synthetic cancellation')
    await expect(admin.cancel({id:patientId,role:'patient'},done.order.id,'Again')).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
    expect(await stock()).toBe(10);expect((await eligibility()).items[0].remainingQuantity).toBe('10')
    expect((await paymentRepo.find({id:a.payment.id})).refund_status).toBe('refund_required')
    await expect(payments.refund(patientId,a.payment.id)).rejects.toMatchObject({status:403})
    expect((await payments.refund(adminId,a.payment.id)).payment.refundStatus).toBe('refunded')
    await expect(payments.refund(adminId,a.payment.id)).rejects.toMatchObject({code:'REFUND_NOT_ELIGIBLE'})
  })
  it('keeps uncertain refunds pending and prevents unsafe retries',async()=>{
    const a=await start();await payments.cancel(patientId,a.payment.id);await verify(a);fetchFailure=true
    await expect(payments.refund(adminId,a.payment.id)).rejects.toMatchObject({status:503})
    expect((await paymentRepo.find({id:a.payment.id})).refund_status).toBe('refund_pending')
    await expect(payments.refund(adminId,a.payment.id)).rejects.toMatchObject({code:'REFUND_NOT_ELIGIBLE'})
  })
  it('records provider-rejected refund as failed without claiming success',async()=>{
    const a=await start();await payments.cancel(patientId,a.payment.id);await verify(a)
    providerFetch.mockResolvedValueOnce(Response.json({
      error: { code: 'BAD_REQUEST_ERROR', reason: 'insufficient_balance' },
    }, { status: 400 }))
    await expect(payments.refund(adminId,a.payment.id)).rejects.toMatchObject({status:502})
    expect((await paymentRepo.find({id:a.payment.id})).refund_status).toBe('refund_failed')
  })
  it('accepts only matching signed full refund.processed events',async()=>{
    const a=await start();await payments.cancel(patientId,a.payment.id);const done=await verify(a)
    const payload={event:'refund.processed',payload:{refund:{entity:{id:'rfnd_manual',payment_id:'pay_med_'+a.payment.id,amount:200,currency:'INR',status:'processed'}}}}
    await payments.routeWebhook(payload,'synthetic-refund-event');await payments.routeWebhook(payload,'synthetic-refund-event')
    expect((await paymentRepo.find({id:done.payment.id})).refund_status).toBe('refunded')
  })
  it.each([null,'doctor','admin'])('enforces Patient authorization for %s',async role=>{
    const token='a'.repeat(64),app=createApp({medicinePayments:payments,auth:{async getSessionUser(){return {id:patientId,role,isEnabled:true}}},sessionMiddleware(req,_res,next){req.session=role?{userId:patientId,csrfToken:token}:{};next()}})
    const response=await request(app).post('/api/marketplace/payments/orders').set('X-CSRF-Token',token).send(checkout())
    expect(response.status).toBe(role?403:401);expect(providerFetch).not.toHaveBeenCalled()
  })
  it('enforces CSRF and the cross-tab Patient identity fence before reservation',async()=>{
    const token='a'.repeat(64),app=createApp({medicinePayments:payments,auth:{async getSessionUser(){return {id:patientId,role:'patient',isEnabled:true}}},sessionMiddleware(req,_res,next){req.session={userId:patientId,csrfToken:token};next()}})
    expect((await request(app).post('/api/marketplace/payments/orders').send(checkout())).status).toBe(403)
    expect((await request(app).post('/api/marketplace/payments/orders').set('X-CSRF-Token',token).set('X-Marketplace-Patient','99999').send(checkout())).body.error.code).toBe('MARKETPLACE_ACCOUNT_CHANGED')
    expect(await count('medicine_payments')).toBe(0)
  })
  it('recovers authoritative capture after a completely lost checkout callback',async()=>{
    const payload=checkout(),a=await start(payload);captured(a)
    const recovered=await payments.reconcile(patientId,payload.idempotencyKey)
    expect(recovered.order.id).toBeTruthy();expect(recovered.payment.status).toBe('captured');expect(await stock()).toBe(8)
  })
  it('does not consume another Patients prescription and preserves unavailable capture for refund',async()=>{
    const a=await start();await pool.query('UPDATE consultation_prescription_items SET authorized_quantity=1 WHERE medicine_id=$1',[medicine.id])
    expect((await verify(a)).payment.refundStatus).toBe('refund_required');expect(await count('medicine_orders')).toBe(0)
  })
  it('rolls back webhook deduplication on transient fulfillment failure so delivery can retry',async()=>{
    const a=await start(),signed=captured(a),entity=providerPayments.get(signed.razorpayPaymentId)
    const info={id:'synthetic-atomic-event',type:'payment.captured'}
    // Invalid provider data triggers a transaction rollback, including its event marker.
    await expect(paymentRepo.capture(a.payment.id,{id:entity.id,orderId:'order_other',amount:200,currency:'INR'},info)).rejects.toMatchObject({code:'PAYMENT_ORDER_MISMATCH'})
    expect(await count('medicine_payment_webhook_events')).toBe(0)
    await webhook(a,'payment.captured',{},info.id);expect(await count('medicine_orders')).toBe(1)
  })
  it('rejects unauthorized cancellation and terminal refund state transitions',async()=>{
    const a=await start(),done=await verify(a)
    await expect(admin.cancel({id:await otherPatient(),role:'patient'},done.order.id,'Synthetic')).rejects.toMatchObject({status:404})
    await admin.transition({id:adminId,role:'admin'},done.order.id,'confirmed')
    await expect(admin.cancel({id:patientId,role:'patient'},done.order.id,'Synthetic')).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
    expect((await payments.cancel(patientId,a.payment.id)).order.id).toBe(done.order.id)
    expect(await stock()).toBe(8)
  })
  it('routes a signed raw medicine webhook through the existing Express endpoint',async()=>{
    const a=await start(),signed=captured(a),entity=providerPayments.get(signed.razorpayPaymentId)
    const body=JSON.stringify({event:'payment.captured',payload:{payment:{entity}}})
    const app=createApp({payments:createPaymentService({repository:{},provider,medicinePayments:payments})})
    const send=()=>request(app).post('/api/payments/webhooks/razorpay').set('Content-Type','application/json').set('X-Razorpay-Event-Id','synthetic-route-event').set('X-Razorpay-Signature',createHmac('sha256','synthetic-webhook').update(body).digest('hex')).send(body)
    expect((await send()).status).toBe(200);expect((await send()).status).toBe(200)
    expect(await stock()).toBe(8);expect(await count('medicine_payment_webhook_events')).toBe(1)
  })
  it('refuses mismatched refund confirmation without marking success',async()=>{
    const a=await start();await payments.cancel(patientId,a.payment.id);await verify(a)
    const payload={event:'refund.processed',payload:{refund:{entity:{id:'rfnd_wrong',payment_id:'pay_med_'+a.payment.id,amount:199,currency:'INR',status:'processed'}}}}
    await expect(payments.routeWebhook(payload,'synthetic-bad-refund')).rejects.toMatchObject({code:'REFUND_DETAILS_MISMATCH'})
    expect((await paymentRepo.find({id:a.payment.id})).refund_status).toBe('refund_required');expect(await count('medicine_payment_webhook_events')).toBe(0)
  })

})
