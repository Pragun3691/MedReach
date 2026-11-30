const RAZORPAY_CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js'

export function loadRazorpayCheckout() {
  if (typeof window !== 'undefined' && typeof window.Razorpay === 'function') {
    return Promise.resolve(window.Razorpay)
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${RAZORPAY_CHECKOUT_SRC}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve(window.Razorpay), { once: true })
      existing.addEventListener('error', () => reject(new Error('RAZORPAY_SCRIPT_FAILED')), { once: true })
      return
    }

    const script = document.createElement('script')
    script.src = RAZORPAY_CHECKOUT_SRC
    script.async = true
    script.onload = () => {
      if (typeof window.Razorpay === 'function') {
        resolve(window.Razorpay)
      } else {
        reject(new Error('RAZORPAY_SCRIPT_FAILED'))
      }
    }
    script.onerror = () => reject(new Error('RAZORPAY_SCRIPT_FAILED'))
    document.head.append(script)
  })
}
