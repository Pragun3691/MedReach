// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { PatientDocumentsSection } from './PatientDocumentsSection.jsx'

const apiMocks = vi.hoisted(() => ({
  listMyDocuments: vi.fn(),
  uploadMyDocument: vi.fn(),
  downloadMyDocument: vi.fn(),
  deleteMyDocument: vi.fn(),
}))

vi.mock('../lib/api.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    listMyDocuments: apiMocks.listMyDocuments,
    uploadMyDocument: apiMocks.uploadMyDocument,
    downloadMyDocument: apiMocks.downloadMyDocument,
    deleteMyDocument: apiMocks.deleteMyDocument,
  }
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

async function renderSection() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(<LanguageProvider><PatientDocumentsSection /></LanguageProvider>)
    await Promise.resolve()
    await Promise.resolve()
  })
  return { host, root }
}

function selectFile(input, file) {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file],
  })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
})
afterEach(() => document.body.replaceChildren())

describe('PatientDocumentsSection', () => {
  const sampleDoc = {
    id: 12,
    filename: 'मेडिकल-रिपोर्ट.pdf',
    mimeType: 'application/pdf',
    byteSize: 1024 * 512,
    createdAt: '2026-11-27T10:00:00.000Z',
  }

  it('lists documents, displays quotas and notices, validates files, uploads Unicode PDFs, downloads, and deletes with confirmation', async () => {
    apiMocks.listMyDocuments.mockResolvedValue({ documents: [sampleDoc] })
    apiMocks.uploadMyDocument.mockResolvedValue({
      document: {
        id: 13,
        filename: 'scan.png',
        mimeType: 'image/png',
        byteSize: 2048,
        createdAt: '2026-11-28T06:00:00.000Z',
      },
    })
    apiMocks.downloadMyDocument.mockResolvedValue()
    apiMocks.deleteMyDocument.mockResolvedValue(null)

    const { host, root } = await renderSection()
    expect(host.textContent).toContain('Private by default')
    expect(host.textContent).toContain('not scanned for malware')
    expect(host.textContent).toContain('1 / 10 documents')
    expect(host.textContent).toContain('512 KiB / 20 MiB used')
    expect(host.textContent).toContain('मेडिकल-रिपोर्ट.pdf')
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(String(1024 * 512))

    const input = host.querySelector('#patient-document-file')
    const form = host.querySelector('form')

    // Client-side validation: unsupported type
    await act(async () => {
      selectFile(input, new File(['hello'], 'notes.txt', { type: 'text/plain' }))
    })
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.textContent).toContain('Only PDF, JPEG, and PNG files are supported.')
    expect(apiMocks.uploadMyDocument).not.toHaveBeenCalled()

    // Client-side validation: > 2 MiB
    await act(async () => {
      selectFile(input, new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'huge.pdf', { type: 'application/pdf' }))
    })
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.textContent).toContain('Document must not exceed 2 MiB.')
    expect(apiMocks.uploadMyDocument).not.toHaveBeenCalled()

    // Valid upload
    const validPng = new File([new Uint8Array([0x89, 0x50, 0x4E, 0x47])], 'scan.png', { type: 'image/png' })
    await act(async () => {
      selectFile(input, validPng)
    })
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(apiMocks.uploadMyDocument).toHaveBeenCalledWith(validPng)
    expect(host.textContent).toContain('2 / 10 documents')
    expect(host.textContent).toContain('514 KiB / 20 MiB used')
    expect(host.textContent).toContain('Document uploaded.')

    // Download
    const downloadButtons = [...host.querySelectorAll('button')].filter(btn => btn.textContent === 'Download')
    await act(async () => {
      downloadButtons[0].click()
      await Promise.resolve()
    })
    expect(apiMocks.downloadMyDocument).toHaveBeenCalledWith(13, 'scan.png')

    // Delete with confirmation explaining sharing permissions removal
    const deleteButtons = [...host.querySelectorAll('button')].filter(btn => btn.textContent === 'Delete')
    await act(async () => {
      deleteButtons[0].click()
    })
    expect(host.textContent).toContain('removes any existing appointment sharing permissions')

    const confirmBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Delete permanently')
    await act(async () => {
      confirmBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(apiMocks.deleteMyDocument).toHaveBeenCalledWith(13)
    expect(host.textContent).toContain('1 / 10 documents')
    expect(host.textContent).toContain('Document deleted.')

    await act(async () => root.unmount())
  })

  it('handles 429 concurrency errors, quota errors, expired sessions, and Hindi UI', async () => {
    window.localStorage.setItem('medreach.language', 'hi')
    apiMocks.listMyDocuments.mockResolvedValue({ documents: [] })

    const { host, root } = await renderSection()
    expect(host.textContent).toContain('डिफ़ॉल्ट रूप से निजी')
    expect(host.textContent).toContain('अभी कोई मेडिकल दस्तावेज़ अपलोड नहीं किया गया है।')

    const input = host.querySelector('#patient-document-file')
    const form = host.querySelector('form')
    const validPdf = new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' })

    const err429 = Object.assign(new Error('Too many'), { status: 429, code: 'TOO_MANY_CONCURRENT_UPLOADS' })
    apiMocks.uploadMyDocument.mockRejectedValueOnce(err429)
    await act(async () => {
      selectFile(input, validPdf)
    })
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    expect(host.textContent).toContain('अभी कई अपलोड चल रहे हैं।')

    const errQuota = Object.assign(new Error('Quota'), { status: 409, code: 'DOCUMENT_COUNT_LIMIT_EXCEEDED' })
    apiMocks.uploadMyDocument.mockRejectedValueOnce(errQuota)
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    expect(host.textContent).toContain('10 दस्तावेज़ या 20 MiB')

    const err401 = Object.assign(new Error('Auth'), { status: 401 })
    apiMocks.uploadMyDocument.mockRejectedValueOnce(err401)
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    expect(host.textContent).toContain('आपका सेशन समाप्त हो गया है।')

    await act(async () => root.unmount())
  })

  it('sends raw binary with percent-encoded Unicode X-Document-Filename and revokes blob URLs on download', async () => {
    const actualApi = await vi.importActual('../lib/api.js')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ csrfToken: 'csrf-123' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ document: { id: 1, filename: 'रिपोर्ट.pdf' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        blob: async () => new Blob(['%PDF-1.4'], { type: 'application/pdf' }),
      })

    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url')
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const file = new File(['%PDF-1.4'], 'रिपोर्ट.pdf', { type: 'application/pdf' })
    await actualApi.uploadMyDocument(file)
    expect(fetchSpy).toHaveBeenNthCalledWith(2, '/api/documents', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/pdf',
        'X-Document-Filename': encodeURIComponent('रिपोर्ट.pdf'),
        'X-CSRF-Token': 'csrf-123',
      },
      body: file,
    }))

    await actualApi.downloadMyDocument(1, 'रिपोर्ट.pdf')
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-url')

    fetchSpy.mockRestore()
    createObjectURLSpy.mockRestore()
    revokeObjectURLSpy.mockRestore()
  })
})
