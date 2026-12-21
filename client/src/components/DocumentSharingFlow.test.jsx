// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { AppointmentDocumentsPanel } from './AppointmentDocumentsPanel.jsx'
import { BookingBoundaryDialog } from './BookingBoundaryDialog.jsx'

const mockNavigate = vi.fn()
const authState = vi.hoisted(() => ({
  value: { status: 'authenticated', currentUser: { id: 10, role: 'patient', fullName: 'Asha Sharma' } },
}))
const apiMocks = vi.hoisted(() => ({
  bookAppointment: vi.fn(),
  rescheduleAppointment: vi.fn(),
  getPaymentConfig: vi.fn(),
  listMyDocuments: vi.fn(),
  listAppointmentDocuments: vi.fn(),
  shareAppointmentDocument: vi.fn(),
  shareAppointmentDocuments: vi.fn(),
  revokeAppointmentDocument: vi.fn(),
  downloadAppointmentDocument: vi.fn(),
}))

vi.mock('react-router-dom', async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, useNavigate: () => mockNavigate }
})
vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => authState.value }))
vi.mock('../lib/api.js', () => apiMocks)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const sampleDoctor = {
  id: 20,
  fullName: 'Dr. Vikram Rao',
  specializations: [{ id: 1, name: 'General Medicine' }],
}
const sampleSlot = {
  id: 300,
  date: '2026-12-01',
  startAt: '2026-12-01T10:00:00.000Z',
  fee: 0,
}
const sampleDocs = [
  { id: 1, filename: 'lab-report.pdf', mimeType: 'application/pdf', byteSize: 2048, createdAt: '2026-11-27T10:00:00.000Z' },
  { id: 2, filename: 'scan.png', mimeType: 'image/png', byteSize: 4096, createdAt: '2026-11-27T11:00:00.000Z' },
]

async function renderUi(element) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(<LanguageProvider><MemoryRouter>{element}</MemoryRouter></LanguageProvider>)
    await Promise.resolve()
    await Promise.resolve()
  })
  return { host, root }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  authState.value = { status: 'authenticated', currentUser: { id: 10, role: 'patient', fullName: 'Asha Sharma' } }
})
afterEach(() => document.body.replaceChildren())

describe('BookingBoundaryDialog document sharing', () => {
  it('allows booking without selecting any documents and prevents duplicate booking calls', async () => {
    apiMocks.listMyDocuments.mockResolvedValue({ documents: sampleDocs })
    let resolveBook
    apiMocks.bookAppointment.mockImplementation(() => new Promise(resolve => { resolveBook = resolve }))

    const { host, root } = await renderUi(
      <BookingBoundaryDialog doctor={sampleDoctor} onClose={vi.fn()} onUnavailable={vi.fn()} slot={sampleSlot} />,
    )

    const checkboxes = [...host.querySelectorAll('input[type="checkbox"]')]
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes.every(box => !box.checked)).toBe(true)
    expect(host.querySelector('a[href="/profile#section-documents"]')).not.toBeNull()

    const confirmBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Confirm appointment')
    await act(async () => {
      confirmBtn.click()
      confirmBtn.click()
    })
    expect(apiMocks.bookAppointment).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveBook({ appointment: { id: 77 } })
      await Promise.resolve()
    })
    expect(apiMocks.shareAppointmentDocument).not.toHaveBeenCalled()
    expect(mockNavigate).toHaveBeenCalledWith('/appointments/77')
    await act(async () => root.unmount())
  })

  it('shares selected documents on booking and retries only failed shares without re-booking', async () => {
    apiMocks.listMyDocuments.mockResolvedValue({ documents: sampleDocs })
    apiMocks.bookAppointment.mockResolvedValue({ appointment: { id: 88 } })
    apiMocks.shareAppointmentDocument
      .mockResolvedValueOnce({ document: sampleDocs[0] })
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({ document: sampleDocs[1] })

    const { host, root } = await renderUi(
      <BookingBoundaryDialog doctor={sampleDoctor} onClose={vi.fn()} onUnavailable={vi.fn()} slot={sampleSlot} />,
    )

    const checkboxes = [...host.querySelectorAll('input[type="checkbox"]')]
    await act(async () => {
      checkboxes[0].click()
      checkboxes[1].click()
    })

    const confirmBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Confirm appointment')
    await act(async () => {
      confirmBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(apiMocks.bookAppointment).toHaveBeenCalledTimes(1)
    expect(apiMocks.shareAppointmentDocument).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Your appointment (#88) is confirmed, but 1 document(s) could not be shared:')
    expect(host.textContent).toContain('scan.png')
    expect(mockNavigate).not.toHaveBeenCalled()

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Retry sharing failed documents')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(apiMocks.bookAppointment).toHaveBeenCalledTimes(1)
    expect(apiMocks.shareAppointmentDocument).toHaveBeenLastCalledWith(88, 2)
    expect(mockNavigate).toHaveBeenCalledWith('/appointments/88')
    await act(async () => root.unmount())
  })
})

describe('AppointmentDocumentsPanel', () => {
  const bookedAppointment = {
    id: 55,
    status: 'booked',
    doctor: sampleDoctor,
    consultationFlow: { consultationFinishedAt: null },
  }

  it('lets patients share and revoke documents and shows rescheduled fresh-consent notice in Hindi', async () => {
    apiMocks.listAppointmentDocuments.mockResolvedValue({ documents: [sampleDocs[0]] })
    apiMocks.listMyDocuments.mockResolvedValue({ documents: sampleDocs })
    apiMocks.shareAppointmentDocument.mockResolvedValue({ document: sampleDocs[1] })
    apiMocks.revokeAppointmentDocument.mockResolvedValue(null)

    const { host, root } = await renderUi(
      <AppointmentDocumentsPanel appointment={bookedAppointment} isDoctor={false} />,
    )
    expect(host.textContent).toContain('lab-report.pdf')
    expect(host.textContent).toContain('cannot remove copies the doctor already downloaded')

    const shareBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Share with doctor')
    await act(async () => {
      shareBtn.click()
      await Promise.resolve()
    })
    expect(apiMocks.shareAppointmentDocument).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Share scan.png with Dr. Vikram Rao')
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Confirm sharing').click()
    })
    expect(apiMocks.shareAppointmentDocument).toHaveBeenCalledWith(55, 2)

    const revokeBtns = [...host.querySelectorAll('button')].filter(btn => btn.textContent === 'Revoke access')
    await act(async () => {
      revokeBtns[0].click()
      await Promise.resolve()
    })
    expect(apiMocks.revokeAppointmentDocument).toHaveBeenCalled()
    await act(async () => root.unmount())

    window.localStorage.setItem('medreach.language', 'hi')
    apiMocks.listAppointmentDocuments.mockResolvedValue({ documents: [] })
    const { host: hiHost, root: hiRoot } = await renderUi(
      <AppointmentDocumentsPanel
        appointment={{ ...bookedAppointment, status: 'rescheduled' }}
        isDoctor={false}
      />,
    )
    expect(hiHost.textContent).toContain('साझा किए गए मेडिकल दस्तावेज़')
    expect(hiHost.textContent).toContain('बुकिंग का समय बदलने पर सहमति अपने आप आगे नहीं जाती')
    await act(async () => hiRoot.unmount())
  })

  it('waits for confirmation before sharing the displayed batch and does not share on cancel', async () => {
    apiMocks.listAppointmentDocuments.mockResolvedValue({ documents: [] })
    apiMocks.listMyDocuments.mockResolvedValue({ documents: sampleDocs })
    apiMocks.shareAppointmentDocuments.mockResolvedValue({ documents: sampleDocs })
    const { host, root } = await renderUi(<AppointmentDocumentsPanel appointment={bookedAppointment} isDoctor={false} />)
    const clickButton = async label => {
      await act(async () => [...host.querySelectorAll('button')].find(btn => btn.textContent === label).click())
    }
    await clickButton('Share all uploaded documents')
    expect(host.textContent).toContain('Future uploads won’t be shared automatically')
    expect(document.activeElement.textContent).toBe('Cancel')
    expect(apiMocks.shareAppointmentDocuments).not.toHaveBeenCalled()
    await clickButton('Cancel')
    expect(apiMocks.shareAppointmentDocuments).not.toHaveBeenCalled()
    expect(document.activeElement.textContent).toBe('Share all uploaded documents')
    await clickButton('Share all uploaded documents')
    await clickButton('Confirm sharing')
    expect(apiMocks.shareAppointmentDocuments).toHaveBeenCalledExactlyOnceWith(55, [1, 2])
    expect(host.textContent).toContain('All selected documents were shared')
    await act(async () => root.unmount())
  })

  it('shows the Doctor loading and retry states without rendering stale document metadata', async () => {
    let rejectList
    apiMocks.listAppointmentDocuments.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectList = reject }))
      .mockResolvedValueOnce({ documents: [sampleDocs[0]] })
    const { host, root } = await renderUi(<AppointmentDocumentsPanel appointment={bookedAppointment} isDoctor inConsultation />)
    expect(host.textContent).toContain('Loading shared documents')
    expect(host.textContent).not.toContain('lab-report.pdf')
    await act(async () => rejectList(new Error('mock network error')))
    expect(host.querySelector('[role="alert"]').textContent).toContain('Could not load shared documents')
    await act(async () => [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again').click())
    expect(host.textContent).toContain('lab-report.pdf')
    expect(apiMocks.listMyDocuments).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('lets doctors list and download shared documents, handles 404 gracefully, and hides documents on expired appointments', async () => {
    apiMocks.listAppointmentDocuments.mockResolvedValue({ documents: [sampleDocs[0]] })
    apiMocks.downloadAppointmentDocument.mockResolvedValueOnce()

    const { host, root } = await renderUi(
      <AppointmentDocumentsPanel appointment={bookedAppointment} isDoctor />,
    )
    expect(host.textContent).toContain('lab-report.pdf')

    const downloadBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Download')
    await act(async () => {
      downloadBtn.click()
      await Promise.resolve()
    })
    expect(apiMocks.downloadAppointmentDocument).toHaveBeenCalledWith(55, 1, 'lab-report.pdf')

    apiMocks.downloadAppointmentDocument.mockRejectedValueOnce(Object.assign(new Error('Not found'), { status: 404 }))
    await act(async () => {
      downloadBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('This document is no longer shared or was removed by the patient.')
    await act(async () => root.unmount())

    apiMocks.listAppointmentDocuments.mockClear()
    const { host: expiredHost, root: expiredRoot } = await renderUi(
      <AppointmentDocumentsPanel appointment={{ ...bookedAppointment, status: 'completed' }} isDoctor />,
    )
    expect(expiredHost.textContent).toContain('Document access is no longer active for this appointment.')
    expect(apiMocks.listAppointmentDocuments).not.toHaveBeenCalled()
    await act(async () => expiredRoot.unmount())
  })
})
