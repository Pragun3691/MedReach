// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLanguage } from '../hooks/useLanguage.js'
import { CancellationDialog } from './CancellationDialog.jsx'
import { PaymentSummary } from './PaymentSummary.jsx'
import { LanguageProvider as Provider } from '../context/LanguageProvider.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let roots = []
function WrappedSummary(props) {
  const { locale, t } = useLanguage()
  return <PaymentSummary locale={locale} t={t} {...props} />
}

async function renderNode(node) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(<Provider>{node}</Provider>)
  })
  return host
}

beforeEach(() => {
  localStorage.clear()
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  })
})

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount()
  })
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('PaymentSummary and CancellationDialog payment UI', () => {
  it('renders paid state with Test Mode badge, hides technical IDs until expanded, and copies IDs', async () => {
    const host = await renderNode(
      <WrappedSummary
        feeSnapshot={550}
        payment={{
          mode: 'test',
          status: 'captured',
          refundStatus: 'none',
          amountPaise: 55000,
          razorpayOrderId: 'order_test_999',
          razorpayPaymentId: 'pay_test_888',
        }}
      />,
    )

    expect(host.textContent).toContain('Paid (Test Mode)')
    expect(host.textContent).toContain('Test mode · No real money charged')
    expect(host.textContent).toContain('Amount paid')
    expect(host.textContent).toContain('₹550')
    expect(host.textContent).not.toContain('order_test_999')

    const toggle = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Transaction details'))
    await act(async () => toggle.click())
    expect(host.textContent).toContain('order_test_999')
    expect(host.textContent).toContain('pay_test_888')

    const copyBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Copy')
    await act(async () => copyBtn.click())
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('order_test_999')
    expect(host.textContent).toContain('Copied')
  })

  it('renders refund_required with outstanding refund amount and honest non-automatic notice', async () => {
    const host = await renderNode(
      <WrappedSummary
        feeSnapshot={550}
        payment={{
          mode: 'test',
          status: 'captured',
          refundStatus: 'refund_required',
          amountPaise: 55000,
          razorpayOrderId: 'order_1',
          razorpayPaymentId: 'pay_1',
        }}
      />,
    )

    expect(host.textContent).toContain('Refund required')
    expect(host.textContent).toContain('Outstanding refund')
    expect(host.textContent).toContain('not processed automatically')
  })

  it.each([
    [{ status: 'created', refundStatus: 'none', amountPaise: 55000, mode: 'test' }, 'Payment pending'],
    [{ status: 'failed', refundStatus: 'none', amountPaise: 55000, mode: 'test' }, 'Payment failed'],
    [{ status: 'captured', refundStatus: 'refund_pending', amountPaise: 55000, mode: 'test' }, 'Refund pending'],
    [{ status: 'captured', refundStatus: 'refund_failed', amountPaise: 55000, mode: 'test' }, 'Refund failed'],
    [{ status: 'captured', refundStatus: 'refunded', amountPaise: 55000, refundedPaise: 55000, mode: 'test' }, 'Refunded'],
    [{ status: 'reconciliation_required', refundStatus: 'refund_required', amountPaise: 55000, mode: 'test' }, 'Refund required'],
  ])('renders semantic status label %s -> %s', async (payment, expectedLabel) => {
    const host = await renderNode(<WrappedSummary feeSnapshot={550} payment={payment} />)
    expect(host.textContent).toContain(expectedLabel)
  })

  it('derives partial refund outstanding amount accurately from backend refundedPaise', async () => {
    const host = await renderNode(
      <WrappedSummary
        feeSnapshot={550}
        payment={{
          mode: 'test',
          status: 'captured',
          refundStatus: 'partially_refunded',
          amountPaise: 55000,
          refundedPaise: 25000,
        }}
      />,
    )
    expect(host.textContent).toContain('Partially refunded')
    expect(host.textContent).toContain('₹250')
    expect(host.textContent).toContain('₹300')
  })

  it('supports Hindi localization and paid CancellationDialog refund warning', async () => {
    localStorage.setItem('medreach.language', 'hi')
    const host = await renderNode(
      <>
        <WrappedSummary
          feeSnapshot={550}
          payment={{
            mode: 'test',
            status: 'captured',
            refundStatus: 'refund_required',
            amountPaise: 55000,
          }}
        />
        <CancellationDialog
          amountFormatted="₹550"
          doctorRequired={false}
          isPaid
          onClose={vi.fn()}
          onConfirm={vi.fn()}
        />
      </>,
    )

    expect(host.textContent).toContain('रिफंड आवश्यक')
    expect(host.textContent).toContain('बकाया रिफंड')
    expect(host.textContent).toContain('यह एक सशुल्क अपॉइंटमेंट (₹550) है')
  })
})
