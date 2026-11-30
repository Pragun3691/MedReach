import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run development Gmail OAuth authorization in NODE_ENV=production.')
  process.exit(1)
}

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send'
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const TIMEOUT_MS = 10 * 60 * 1000

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const serverEnvPath = path.resolve(__dirname, '..', '.env')

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--credentials' && argv[i + 1]) {
      args.credentials = argv[i + 1]
      i += 1
    } else if (token === '--sender' && argv[i + 1]) {
      args.sender = argv[i + 1]
      i += 1
    }
  }
  return args
}

function findDesktopCredentialsFile(explicitPath) {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath)
    if (!fs.existsSync(resolved)) {
      throw new Error(`Credentials file not found: ${resolved}`)
    }
    return resolved
  }

  const downloadsDir = path.join(os.homedir(), 'Downloads')
  if (!fs.existsSync(downloadsDir)) {
    throw new Error('Downloads directory not found. Pass --credentials <path> explicitly.')
  }

  const candidates = fs
    .readdirSync(downloadsDir)
    .filter((name) => name.startsWith('client_secret_') && name.endsWith('.json'))
    .map((name) => path.join(downloadsDir, name))
    .filter((filePath) => {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
        return Boolean(parsed && typeof parsed === 'object' && parsed.installed)
      } catch {
        return false
      }
    })

  if (candidates.length === 0) {
    throw new Error('No Desktop ("installed") Google OAuth client_secret_*.json found in Downloads. Pass --credentials <path>.')
  }
  if (candidates.length > 1) {
    throw new Error(
      `Multiple Desktop OAuth JSON files found in Downloads (${candidates.map((p) => path.basename(p)).join(', ')}). Pass --credentials <path>.`,
    )
  }

  return candidates[0]
}

function readInstalledOAuthConfig(filePath) {
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  const installed = parsed?.installed
  if (!installed?.client_id || !installed?.client_secret) {
    throw new Error('Selected JSON file is not a valid Google Desktop ("installed") OAuth client configuration.')
  }
  return {
    clientId: String(installed.client_id).trim(),
    clientSecret: String(installed.client_secret).trim(),
  }
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
    return
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
  const child = spawn(cmd, [url], {
    detached: true,
    stdio: 'ignore',
  })
  child.unref()
}

function upsertEnvFile(envPath, updates) {
  const existingContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : ''
  const lineEnding = existingContent.includes('\r\n') ? '\r\n' : '\n'
  const lines = existingContent.length > 0 ? existingContent.split(/\r?\n/) : []
  const seen = new Set()

  const updatedLines = lines.map((line) => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)
    if (!match) {
      return line
    }
    const key = match[1]
    if (Object.hasOwn(updates, key)) {
      seen.add(key)
      return `${key}=${updates[key]}`
    }
    return line
  })

  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) {
      updatedLines.push(`${key}=${value}`)
    }
  }

  const normalized = `${updatedLines.join(lineEnding).replace(/(?:\r?\n)+$/, '')}${lineEnding}`
  fs.writeFileSync(envPath, normalized, 'utf8')
}

function createLoopbackAuthServer(expectedState) {
  return new Promise((resolve, reject) => {
    let settled = false
    let timer = null

    const server = http.createServer((req, res) => {
      try {
        const requestUrl = new URL(req.url || '/', 'http://127.0.0.1')
        if (requestUrl.pathname !== '/oauth2callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Not found')
          return
        }

        const errorParam = requestUrl.searchParams.get('error')
        const returnedState = requestUrl.searchParams.get('state')
        const code = requestUrl.searchParams.get('code')

        if (errorParam) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<h2>MedReach Gmail authorization was cancelled or denied.</h2><p>You may close this tab.</p>')
          if (!settled) {
            settled = true
            clearTimeout(timer)
            server.close()
            reject(new Error(`Google OAuth authorization failed: ${errorParam}`))
          }
          return
        }

        if (!returnedState || returnedState !== expectedState) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<h2>Invalid OAuth state parameter.</h2><p>You may close this tab.</p>')
          if (!settled) {
            settled = true
            clearTimeout(timer)
            server.close()
            reject(new Error('OAuth state mismatch.'))
          }
          return
        }

        if (!code) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<h2>Missing authorization code.</h2><p>You may close this tab.</p>')
          if (!settled) {
            settled = true
            clearTimeout(timer)
            server.close()
            reject(new Error('Missing authorization code in callback.'))
          }
          return
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<h2>MedReach Gmail API authorization received.</h2><p>You can close this browser tab and return to the terminal.</p>')
        if (!settled) {
          settled = true
          clearTimeout(timer)
          server.close()
          resolveCallback(code)
        }
      } catch (err) {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          server.close()
          reject(err)
        }
      }
    })

    let resolveCallback
    const codePromise = new Promise((res, rej) => {
      resolveCallback = res
      timer = setTimeout(() => {
        if (!settled) {
          settled = true
          server.close()
          rej(new Error('Timed out waiting for Google OAuth consent in browser.'))
        }
      }, TIMEOUT_MS)
    })

    server.on('error', (err) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        reject(err)
      }
    })

    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('Failed to bind loopback callback server.'))
        return
      }
      resolve({
        redirectUri: `http://127.0.0.1:${address.port}/oauth2callback`,
        waitForCode: () => codePromise,
      })
    })
  })
}

async function exchangeCodeForTokens({ clientId, clientSecret, code, codeVerifier, redirectUri }) {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    code_verifier: codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  })

  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const errorCode = payload?.error ?? `HTTP_${response.status}`
    const errorDesc = payload?.error_description ?? 'Token exchange failed.'
    throw new Error(`Google token exchange rejected (${errorCode}): ${errorDesc}`)
  }

  if (!payload?.refresh_token) {
    throw new Error('Google token response did not include a refresh_token. Ensure prompt=consent and access_type=offline.')
  }

  return {
    refreshToken: String(payload.refresh_token),
    scope: String(payload.scope ?? ''),
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const credentialsPath = findDesktopCredentialsFile(args.credentials)
  const { clientId, clientSecret } = readInstalledOAuthConfig(credentialsPath)

  const state = crypto.randomBytes(24).toString('hex')
  const codeVerifier = crypto.randomBytes(32).toString('base64url')
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')

  const { redirectUri, waitForCode } = await createLoopbackAuthServer(state)

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT)
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('scope', GMAIL_SEND_SCOPE)
  authUrl.searchParams.set('access_type', 'offline')
  authUrl.searchParams.set('prompt', 'consent')
  authUrl.searchParams.set('state', state)
  authUrl.searchParams.set('code_challenge', codeChallenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')

  console.log(`Using Desktop OAuth file: ${path.basename(credentialsPath)}`)
  console.log('Open this Google OAuth authorization URL in Chrome (scope: gmail.send):')
  console.log(authUrl.toString())
  openBrowser(authUrl.toString())

  const code = await waitForCode()
  const { refreshToken, scope } = await exchangeCodeForTokens({
    clientId,
    clientSecret,
    code,
    codeVerifier,
    redirectUri,
  })

  const envUpdates = {
    GMAIL_CLIENT_ID: clientId,
    GMAIL_CLIENT_SECRET: clientSecret,
    GMAIL_REFRESH_TOKEN: refreshToken,
    GMAIL_SENDER_NAME: 'MedReach',
  }
  if (args.sender) {
    envUpdates.GMAIL_SENDER_EMAIL = args.sender.trim()
  }

  upsertEnvFile(serverEnvPath, envUpdates)

  console.log(JSON.stringify({
    status: 'authorized',
    scopeVerified: scope.includes(GMAIL_SEND_SCOPE),
    envFileUpdated: 'server/.env',
    configuredKeys: Object.keys(envUpdates),
    note: 'Credentials and refresh token stored in ignored server/.env without printing secrets.',
  }))
}

main().catch((err) => {
  console.error(JSON.stringify({
    status: 'error',
    message: err?.message ?? 'Gmail authorization failed.',
  }))
  process.exit(1)
})
