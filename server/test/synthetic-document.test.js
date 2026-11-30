import { expect, it } from 'vitest'
import { createSyntheticDemoPdf } from '../src/seed/synthetic-document.js'
import { validateBinaryDocumentUpload } from '../src/security/document-validation.js'

it('creates an inert, explicitly fictional PDF accepted by the real upload validator', async () => {
  const payload = createSyntheticDemoPdf()
  expect(payload.toString('latin1')).toContain('SYNTHETIC DEMONSTRATION - NOT A MEDICAL RECORD')
  const validated = await validateBinaryDocumentUpload({ rawFilename: 'SYNTHETIC-DEMO.pdf', contentType: 'application/pdf', payload })
  expect(validated).toBeDefined()
})
