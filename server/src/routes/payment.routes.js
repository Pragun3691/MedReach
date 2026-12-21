import express, { Router } from 'express'
import { createPaymentController } from '../controllers/payment.controller.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createRateLimiter } from '../middleware/rate-limit.js'

export function createPaymentWebhookRouter(service) {
  const router = Router()
  const controller = createPaymentController(service)

  // Must be mounted BEFORE express.json() so HMAC verification uses the exact raw body.
  router.post(
    '/razorpay',
    express.raw({ type: 'application/json', limit: '256kb', inflate: false }),
    controller.webhook,
  )

  return router
}

export function createPaymentRouter(service, authenticate) {
  const router = Router()
  const controller = createPaymentController(service)

  const paymentLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    keyGenerator: request => `pay:${request.authUser?.id ?? request.ip}`,
    message: 'Too many payment requests. Please wait a minute and try again.',
  })

  router.get('/config', controller.config)
  router.get('/me', authenticate, authorizeRoles('patient'), controller.listMine)
  router.get('/:paymentId', authenticate, authorizeRoles('patient'), controller.getMine)
  router.post('/orders', authenticate, authorizeRoles('patient'), requireCsrf, paymentLimiter, controller.createOrder)
  router.post('/verify', authenticate, authorizeRoles('patient'), requireCsrf, paymentLimiter, controller.verify)
  router.post('/reconcile', authenticate, authorizeRoles('patient'), requireCsrf, paymentLimiter, controller.reconcile)
  router.post('/:paymentId/cancel-checkout', authenticate, authorizeRoles('patient'), requireCsrf, controller.cancelCheckout)

  return router
}

export function createAdminPaymentRouter(service, authenticate) {
  const router = Router()
  const controller = createPaymentController(service)

  const adminRefundLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 20,
    keyGenerator: request => `admin-refund:${request.authUser?.id ?? request.ip}`,
    message: 'Too many refund requests. Please wait a minute and try again.',
  })

  router.use(authenticate, authorizeRoles('admin'))
  router.get('/refunds', controller.listAdminRefunds)
  router.post('/:paymentId/refund', requireCsrf, adminRefundLimiter, controller.issueAdminRefund)

  return router
}
