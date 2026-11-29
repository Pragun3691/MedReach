import { Router } from 'express'
import { z } from 'zod'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { placeOrderSchema,reconcileOrderSchema } from '../validation/checkout.schemas.js'
import { medicineIdSchema } from '../validation/marketplace.schemas.js'
import { AppError } from '../errors/app-error.js'
import { parseBigintId } from '../lib/marketplace-ids.js'

const verifySchema=z.object({razorpayOrderId:z.string().min(1).max(200),razorpayPaymentId:z.string().min(1).max(200),razorpaySignature:z.string().regex(/^[a-fA-F0-9]{64}$/)}).strict()
export function createMedicinePaymentRouter(service,authenticate,admin=false){
  const router=Router()
  router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()},authenticate,authorizeRoles(admin?'admin':'patient'))
  router.use((req,_res,next)=>{
    const owner=req.get('X-Marketplace-Patient')
    if(!admin&&owner!==undefined){try{if(parseBigintId(owner)===parseBigintId(req.authUser.id))return next()}catch{/* fail closed */}return next(new AppError(409,'MARKETPLACE_ACCOUNT_CHANGED','The Patient account changed.'))}
    next()
  })
  const limit=createRateLimiter({windowMs:60000,max:30,keyGenerator:req=>`medicine-pay:${req.authUser.id}`,message:'Please wait before retrying checkout.'})
  if(admin){
    router.get('/refunds',async(_req,res)=>res.json(await service.refunds()))
    router.post('/:id/refund',requireCsrf,limit,async(req,res)=>res.json(await service.refund(req.authUser.id,medicineIdSchema.parse(req.params.id))))
  }else{
    router.get('/me',async(req,res)=>res.json(await service.list(req.authUser.id)))
    router.post('/orders',requireCsrf,limit,async(req,res)=>res.json(await service.create(req.authUser.id,placeOrderSchema.parse(req.body))))
    router.post('/reconcile',requireCsrf,limit,async(req,res)=>res.json(await service.reconcile(req.authUser.id,reconcileOrderSchema.parse(req.body).idempotencyKey)))
    router.post('/verify',requireCsrf,limit,async(req,res)=>res.json(await service.verify(req.authUser.id,verifySchema.parse(req.body))))
    router.post('/:id/cancel',requireCsrf,limit,async(req,res)=>res.json(await service.cancel(req.authUser.id,medicineIdSchema.parse(req.params.id))))
  }
  return router
}
