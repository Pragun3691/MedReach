import { createBrevoEmailProvider } from '../src/services/delivery-provider.js'

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run development smoke test in NODE_ENV=production.')
  process.exit(1)
}

const recipient = (process.env.BREVO_SENDER_EMAIL ?? '').trim()
const provider = createBrevoEmailProvider()

if (!provider.isConfigured || !recipient) {
  console.error('Brevo email provider is not configured. Ensure BREVO_API_KEY and BREVO_SENDER_EMAIL are set in server/.env.')
  process.exit(1)
}

try {
  const result = await provider.sendTransactionalEmail({
    to: recipient,
    subject: 'MedReach Local Brevo Smoke Test',
    textContent: 'This is a development-only smoke test verifying that MedReach can submit transactional email requests to Brevo.',
    htmlContent: '<p>This is a development-only smoke test verifying that MedReach can submit transactional email requests to Brevo.</p>',
  })
  console.log(JSON.stringify({
    status: 'accepted_by_brevo',
    messageId: result.messageId,
    note: 'Provider accepted the request; verify inbox arrival manually.',
  }))
} catch (error) {
  console.error(JSON.stringify({
    status: 'rejected',
    code: error?.code ?? 'UNKNOWN_ERROR',
    message: error?.message ?? 'Email smoke test failed.',
    ...(error?.providerDiagnostic ? { providerDiagnostic: error.providerDiagnostic } : {}),
  }))
  process.exit(1)
}
