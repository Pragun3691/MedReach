import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '../config/env.js'
import { AppError } from '../errors/app-error.js'

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1'
const REQUEST_TIMEOUT_MS = 8000

function isLiveRazorpayKey(keyId) {
  return typeof keyId === 'string' && keyId.trim().startsWith('rzp_live_')
}

function isTestRazorpayKey(keyId) {
  return typeof keyId === 'string' && keyId.trim().startsWith('rzp_test_')
}

function safeEqualHex(leftHex, rightHex) {
  if (typeof leftHex !== 'string' || typeof rightHex !== 'string') return false
  if (leftHex.length !== rightHex.length || leftHex.length === 0) return false
  return timingSafeEqual(Buffer.from(leftHex, 'utf8'), Buffer.from(rightHex, 'utf8'))
}

export function createRazorpayProvider(environment = env, fetchImpl = fetch) {
  const providerName = environment.PAYMENT_PROVIDER ?? 'razorpay'
  const enforcement = environment.PAYMENT_ENFORCEMENT ?? 'auto'
  const keyId = environment.RAZORPAY_KEY_ID?.trim() || ''
  const keySecret = environment.RAZORPAY_KEY_SECRET?.trim() || ''
  const webhookSecret = environment.RAZORPAY_WEBHOOK_SECRET?.trim() || ''

  const liveRejected = isLiveRazorpayKey(keyId)
  const isConfigured = providerName === 'razorpay'
    && !liveRejected
    && isTestRazorpayKey(keyId)
    && keySecret.length > 0
  const isWebhookConfigured = webhookSecret.length > 0
  const paymentRequired = enforcement === 'required'
    || (enforcement === 'auto' && (isConfigured || liveRejected))

  function assertConfigured() {
    if (liveRejected) {
      throw new AppError(503, 'PAYMENT_LIVE_MODE_DISABLED', 'Only Razorpay Test Mode keys (rzp_test_*) are permitted in this environment.')
    }
    if (!isConfigured) {
      throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Online payment is currently unavailable. Please try again later.')
    }
  }

  async function callRazorpay(path, { method = 'GET', body, headers } = {}) {
    assertConfigured()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`

    let response
    try {
      response = await fetchImpl(`${RAZORPAY_API_BASE}${path}`, {
        method,
        headers: {
          Authorization: authHeader,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      })
    } catch {
      throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Payment provider could not be reached. Please try again.')
    } finally {
      clearTimeout(timer)
    }

    let payload = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }

    if (!response.ok || !payload) {
      const providerError = payload?.error && typeof payload.error === 'object' ? payload.error : {}
      const providerCode = typeof providerError.code === 'string' ? providerError.code : null
      const providerReason = typeof providerError.reason === 'string' ? providerError.reason : null
      const providerField = typeof providerError.field === 'string' ? providerError.field : null
      const providerStep = typeof providerError.step === 'string' ? providerError.step : null
      const providerSource = typeof providerError.source === 'string' ? providerError.source : null
      const providerDescription = typeof providerError.description === 'string'
        ? providerError.description.trim()
        : null
      console.warn('Razorpay API rejected request', {
        method,
        path,
        status: response.status,
        code: providerCode,
        reason: providerReason,
        field: providerField,
        step: providerStep,
        source: providerSource,
        description: providerDescription,
      })
      const safeDescription = providerDescription && providerDescription.length <= 240
        ? `Payment provider rejected the request: ${providerDescription}`
        : 'Payment provider rejected the request. Please try again.'
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', safeDescription)
    }

    return payload
  }

  return {
    provider: 'razorpay',
    mode: 'test',

    getClientConfig() {
      return {
        enabled: isConfigured,
        provider: isConfigured ? 'razorpay' : null,
        mode: 'test',
        keyId: isConfigured ? keyId : null,
        enforcement,
        paymentRequired,
      }
    },

    async createOrder({ amountPaise, currency = 'INR', receipt, notes }) {
      const order = await callRazorpay('/orders', {
        method: 'POST',
        body: {
          amount: amountPaise,
          currency,
          receipt,
          notes,
        },
      })
      return {
        id: order.id,
        amount: Number(order.amount),
        currency: order.currency,
        status: order.status,
      }
    },

    async findOrderByReceipt(receipt) {
      const result = await callRazorpay(`/orders?receipt=${encodeURIComponent(receipt)}`)
      const items = Array.isArray(result?.items) ? result.items : []
      const item = items.find(entry => entry?.receipt === receipt) ?? null
      if (!item) return null
      return {
        id: item.id,
        receipt: item.receipt,
        amount: Number(item.amount),
        currency: item.currency,
        status: item.status,
      }
    },

    async fetchOrderPayments(orderId) {
      const result=await callRazorpay(`/orders/${encodeURIComponent(orderId)}/payments`)
      return (Array.isArray(result?.items)?result.items:[]).map(payment=>({id:payment.id,orderId:payment.order_id,amount:Number(payment.amount),currency:payment.currency,status:payment.status}))
    },
    async fetchPayment(paymentId) {
      const payment = await callRazorpay(`/payments/${encodeURIComponent(paymentId)}`)
      return {
        id: payment.id,
        orderId: payment.order_id,
        amount: Number(payment.amount),
        currency: payment.currency,
        status: payment.status,
      }
    },

    async createRefund({ paymentId, amountPaise, notes, idempotencyKey }) {
      const normalizedAmount = Number(amountPaise)
      if (!Number.isInteger(normalizedAmount) || normalizedAmount <= 0) {
        throw new AppError(400, 'REFUND_AMOUNT_INVALID', 'Refund amount must be a positive integer in paise.')
      }
      const refund = await callRazorpay(`/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: 'POST',
        headers: idempotencyKey ? { 'X-Refund-Idempotency': idempotencyKey } : undefined,
        body: {
          amount: normalizedAmount,
          ...(notes ? { notes } : {}),
        },
      })
      return {
        id: refund.id,
        paymentId: refund.payment_id,
        amount: Number(refund.amount),
        currency: refund.currency,
        status: refund.status,
      }
    },

    verifyCheckoutSignature({ orderId, paymentId, signature }) {
      assertConfigured()
      if (!orderId || !paymentId || !signature) return false
      const expected = createHmac('sha256', keySecret)
        .update(`${orderId}|${paymentId}`)
        .digest('hex')
      return safeEqualHex(expected, String(signature).trim().toLowerCase())
    },

    verifyWebhookSignature({ rawBodyBuffer, signature }) {
      if (!isWebhookConfigured || !Buffer.isBuffer(rawBodyBuffer) || !signature) return false
      const expected = createHmac('sha256', webhookSecret)
        .update(rawBodyBuffer)
        .digest('hex')
      return safeEqualHex(expected, String(signature).trim().toLowerCase())
    },
  }
}

export const defaultPaymentProvider = createRazorpayProvider()
