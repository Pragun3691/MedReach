import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '../config/env.js'
import { AppError } from '../errors/app-error.js'
import { definiteRefundRejection, uncertainRefundOutcome } from '../lib/refund-outcome.js'

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1'
const REQUEST_TIMEOUT_MS = 8000

export function isDefiniteRefundRejection(error) {
  return error instanceof AppError && error.code === 'REFUND_PROVIDER_REJECTED'
}

export function refundRequestError(uncertain) {
  return uncertain
    ? new AppError(503, 'REFUND_OUTCOME_UNCERTAIN', uncertainRefundOutcome)
    : new AppError(502, 'REFUND_PROVIDER_REJECTED', definiteRefundRejection)
}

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

function isBalanceRejection(status, error) {
  return status === 400 && error?.code === 'BAD_REQUEST_ERROR'
    && (error.reason === 'insufficient_balance'
      || (error.reason === 'input_validation_failed' && error.field === 'amount'
        && error.step === 'payment_refund' && error.source === 'business'
        && error.description === 'Your account does not have enough balance to carry out the refund operation.'))
}

export function createRazorpayProvider(environment = env, fetchImpl = fetch, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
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

  async function callRazorpay(path, { method = 'GET', body, refund = false } = {}) {
    assertConfigured()
    const controller = new AbortController()
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new AppError(503, 'PAYMENT_PROVIDER_TIMEOUT', 'The payment provider did not respond in time.'))
        controller.abort()
      }, timeoutMs)
    })
    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`

    let result
    try {
      result = await Promise.race([deadline, (async () => {
        const response = await fetchImpl(`${RAZORPAY_API_BASE}${path}`, {
          method,
          headers: {
            Authorization: authHeader,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: controller.signal,
          redirect: 'error',
        })
        return { response, payload: await response.json() }
      })()])
    } catch {
      if (controller.signal.aborted) {
        throw new AppError(503, 'PAYMENT_PROVIDER_TIMEOUT', 'The payment provider did not respond in time.')
      }
      throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Payment provider could not be reached. Please try again.')
    } finally {
      clearTimeout(timer)
    }

    const { response, payload } = result
    if (!response.ok || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
      console.warn('Payment provider returned an unsuccessful response')
      // Only a structured rejection identifying insufficient balance is treated as a definite no-op.
      if (refund && isBalanceRejection(response.status, payload?.error)) {
        throw refundRequestError(false)
      }
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider did not return a successful response.')
    }

    return payload
  }

  return {
    provider: 'razorpay',
    mode: 'test',
    assertConfigured,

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
        amount: order.amount,
        currency: order.currency,
        status: order.status,
      }
    },

    async findOrderByReceipt(receipt) {
      const result = await callRazorpay(`/orders?receipt=${encodeURIComponent(receipt)}`)
      if (!Array.isArray(result.items)) {
        throw new AppError(503, 'PAYMENT_ORDER_UNCERTAIN', 'The provider receipt lookup could not be verified.')
      }
      const matches = result.items.filter(entry => entry?.receipt === receipt)
      if (matches.length > 1) {
        throw new AppError(503, 'PAYMENT_ORDER_UNCERTAIN', 'More than one provider order matched the checkout receipt.')
      }
      const item = matches[0]
      if (!item) return null
      return {
        id: item.id,
        receipt: item.receipt,
        amount: item.amount,
        currency: item.currency,
        status: item.status,
      }
    },

    async fetchOrder(orderId) {
      const order = await callRazorpay(`/orders/${encodeURIComponent(orderId)}`)
      return {
        id: order.id,
        amount: order.amount,
        currency: order.currency,
        status: order.status,
        attempts: order.attempts,
        amountPaid: order.amount_paid,
        amountDue: order.amount_due,
      }
    },

    async fetchOrderPayments(orderId) {
      const result=await callRazorpay(`/orders/${encodeURIComponent(orderId)}/payments`)
      if (!Array.isArray(result.items) || result.items.some(payment => !payment || typeof payment !== 'object')) {
        throw new AppError(503, 'PAYMENT_CAPTURE_UNCERTAIN', 'Payment status could not be verified.')
      }
      return result.items.map(payment => ({
        id: payment.id, orderId: payment.order_id, amount: payment.amount,
        currency: payment.currency, status: payment.status,
      }))
    },
    async fetchPayment(paymentId) {
      const payment = await callRazorpay(`/payments/${encodeURIComponent(paymentId)}`)
      return {
        id: payment.id,
        orderId: payment.order_id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
      }
    },

    async createRefund({ paymentId, amountPaise, notes }) {
      const normalizedAmount = Number(amountPaise)
      if (!Number.isInteger(normalizedAmount) || normalizedAmount <= 0) {
        throw new AppError(400, 'REFUND_AMOUNT_INVALID', 'Refund amount must be a positive integer in paise.')
      }
      const refund = await callRazorpay(`/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: 'POST',
        refund: true,
        body: {
          amount: normalizedAmount,
          ...(notes ? { notes } : {}),
        },
      })
      return {
        id: refund.id,
        paymentId: refund.payment_id,
        amount: refund.amount,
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
