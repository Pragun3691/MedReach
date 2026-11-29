if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run development Gmail smoke test in NODE_ENV=production.')
  process.exit(1)
}

const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const GMAIL_SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--to' && argv[i + 1]) {
      args.to = argv[i + 1].trim()
      i += 1
    }
  }
  return args
}

function isSimpleEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

async function fetchAccessToken({ clientId, clientSecret, refreshToken }) {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  })

  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  const payload = await response.json().catch(() => ({}))
  if (!response.ok || !payload?.access_token) {
    const errorCode = payload?.error ?? `HTTP_${response.status}`
    const errorDesc = payload?.error_description ?? 'Failed to refresh Gmail access token.'
    throw new Error(`Token refresh rejected (${errorCode}): ${errorDesc}`)
  }

  return String(payload.access_token)
}

function buildRawEmail({ senderEmail, senderName, recipientEmail, subject, bodyText }) {
  const fromHeader = senderName ? `${senderName} <${senderEmail}>` : senderEmail
  const lines = [
    `From: ${fromHeader}`,
    `To: ${recipientEmail}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    bodyText,
  ]
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const clientId = (process.env.GMAIL_CLIENT_ID ?? '').trim()
  const clientSecret = (process.env.GMAIL_CLIENT_SECRET ?? '').trim()
  const refreshToken = (process.env.GMAIL_REFRESH_TOKEN ?? '').trim()
  const senderEmail = (process.env.GMAIL_SENDER_EMAIL ?? '').trim()
  const senderName = (process.env.GMAIL_SENDER_NAME ?? 'MedReach').trim()
  const recipientEmail = args.to ?? ''

  if (!clientId || !clientSecret || !refreshToken) {
    console.error('Gmail OAuth credentials are incomplete. Run server/scripts/authorize-gmail.js first.')
    process.exit(1)
  }

  if (!isSimpleEmail(senderEmail)) {
    console.error('GMAIL_SENDER_EMAIL must be set to a valid email address in server/.env.')
    process.exit(1)
  }

  if (!isSimpleEmail(recipientEmail)) {
    console.error('Explicit recipient required. Pass --to <recipient@example.com>.')
    process.exit(1)
  }

  const accessToken = await fetchAccessToken({ clientId, clientSecret, refreshToken })
  const raw = buildRawEmail({
    senderEmail,
    senderName,
    recipientEmail,
    subject: 'MedReach Gmail API Test',
    bodyText: 'This is a test email from the MedReach academic project. Gmail API integration is being verified.',
  })

  const response = await fetch(GMAIL_SEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  })

  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const reason = payload?.error?.message ?? `HTTP ${response.status}`
    throw new Error(`Gmail API rejected send (${response.status}): ${reason}`)
  }

  console.log(JSON.stringify({
    status: 'accepted_by_gmail',
    messageId: payload?.id ?? null,
    threadId: payload?.threadId ?? null,
    senderEmail,
    recipientEmail,
  }))
}

main().catch((err) => {
  console.error(JSON.stringify({
    status: 'rejected',
    message: err?.message ?? 'Gmail smoke test failed.',
  }))
  process.exit(1)
})
