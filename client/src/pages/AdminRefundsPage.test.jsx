// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { AdminRefundsPage } from './AdminRefundsPage.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockApi = vi.hoisted(() => ({
  listAdminRefunds: vi.fn(),
  issueAdminRefund: vi.fn(),
  listNotifications: vi.fn().mockResolvedValue({ unreadCount: 0, items: [] }),
}))

const mockAuth = vi.hoisted(() => ({
  status: 'authenticated',
  currentUser: { id: 40, fullName: 'Local Admin', role: 'admin' },
  logout: vi.fn(),
}))

vi.mock('../lib/api.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    listAdminRefunds: mockApi.listAdminRefunds,
    issueAdminRefund: mockApi.issueAdminRefund,
    listNotifications: mockApi.listNotifications,
  }
})

vi.mock('../hooks/useAuth.js', () => ({
  useAuth: () => mockAuth,
}))

let roots = []

async function renderPage() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <MemoryRouter>
        <LanguageProvider>
          <AdminRefundsPage />
        </LanguageProvider>
      </MemoryRouter>,
    )
  })
  await act(async () => {
    await new Promise(r => setTimeout(r, 0))
  })
  return host
}

function findButton(host, pattern) {
  return [...host.querySelectorAll('button')].find(btn => pattern.test(btn.textContent || ''))
}

describe('AdminRefundsPage', () => {
  beforeEach(() => {
    localStorage.clear()
    mockApi.listAdminRefunds.mockReset()
    mockApi.issueAdminRefund.mockReset()
  })

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount()
      })
    }
    roots = []
    document.body.innerHTML = ''
  })

  it('offers manual reconciliation guidance without retry for an uncertain refund', async () => {
    mockApi.listAdminRefunds.mockResolvedValue({
      payments: [{ id: 1, refundStatus: 'refund_pending', amountPaise: 50000, outstandingRefundPaise: 50000 }],
    })
    const host = await renderPage()
    await act(async () => findButton(host, /Refund pending/i).click())
    expect(host.textContent).toContain('Do not send a second refund while the outcome is unclear.')
    expect(findButton(host, /issue refund|retry refund/i)).toBeUndefined()
    expect(mockApi.issueAdminRefund).not.toHaveBeenCalled()
  })

  it('renders status counts, paid/refunded/outstanding amounts, expandable details, and Hindi labels', async () => {
    mockApi.listAdminRefunds.mockResolvedValue({
      payments: [
        {
          id: 1,
          appointmentId: 2,
          patientName: 'Test Pay Patient',
          doctorName: 'Dr. Vikram Rao',
          amountPaise: 55000,
          refundedPaise: 0,
          outstandingRefundPaise: 55000,
          refundStatus: 'refund_failed',
          refundFailureReason: 'Payment provider rejected the request: Your account does not have enough balance.',
          razorpayPaymentId: 'pay_U5shoBKVAMQbB7',
          razorpayOrderId: 'order_U5sfes5Mi5pLqx',
          razorpayRefundId: null,
        },
      ],
    })

    const host = await renderPage()
    const failedTab = findButton(host, /Refund failed/i)
    expect(failedTab?.textContent).toContain('1')

    await act(async () => {
      failedTab.click()
    })

    expect(host.textContent).toContain('Test Pay Patient · Dr. Vikram Rao')
    expect(host.textContent).toContain('₹550')
    expect(host.textContent).toContain('₹0')
    expect(host.textContent).toContain('enough balance')
    expect(host.textContent).not.toContain('pay_U5shoBKVAMQbB7')

    await act(async () => {
      findButton(host, /Transaction details/i).click()
    })
    expect(host.textContent).toContain('pay_U5shoBKVAMQbB7')
    expect(host.textContent).toContain('order_U5sfes5Mi5pLqx')

    await act(async () => {
      findButton(host, /हिंदी/i).click()
    })
    expect(host.querySelector('h1')?.textContent).toBe('भुगतान रिफंड कतार')
  })

  it('requires confirmation before issuing a refund', async () => {
    mockApi.listAdminRefunds.mockResolvedValue({
      payments: [
        {
          id: 1,
          appointmentId: 2,
          patientName: 'Test Pay Patient',
          doctorName: 'Dr. Vikram Rao',
          amountPaise: 55000,
          refundedPaise: 0,
          outstandingRefundPaise: 55000,
          refundStatus: 'refund_required',
          razorpayPaymentId: 'pay_U5shoBKVAMQbB7',
        },
      ],
    })
    mockApi.issueAdminRefund.mockResolvedValue({
      payment: { id: 1, refundStatus: 'refunded' },
    })

    const host = await renderPage()

    await act(async () => {
      findButton(host, /Issue full refund/i).click()
    })
    expect(host.querySelector('.verification-confirmation')).not.toBeNull()
    expect(mockApi.issueAdminRefund).not.toHaveBeenCalled()

    await act(async () => {
      findButton(host, /^Cancel$/i).click()
    })
    expect(host.querySelector('.verification-confirmation')).toBeNull()
    expect(mockApi.issueAdminRefund).not.toHaveBeenCalled()

    await act(async () => {
      findButton(host, /Issue full refund/i).click()
    })
    await act(async () => {
      findButton(host, /Confirm refund/i).click()
    })

    expect(mockApi.issueAdminRefund).toHaveBeenCalledWith(1)
  })
})
