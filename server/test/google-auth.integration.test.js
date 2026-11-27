import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { down as migrationDown } from '../migrations/1790800000000_add-google-identity.js'
import { createApp } from '../src/app.js'
import { createGoogleAuthRepository } from '../src/data-access/google-auth.repository.js'
import { getPool } from '../src/db/pool.js'
import { createGoogleIdTokenVerifier } from '../src/security/google-oidc.js'
import { createGoogleAuthService } from '../src/services/google-auth.service.js'

const hasDatabase = Boolean(process.env.DATABASE_URL)
const testClientId = 'medreach-test-client.apps.googleusercontent.com'

describe('Google OIDC verifier and migration', () => {
  it('keeps migration 1790800000000 forward-only', () => {
    expect(() => migrationDown()).toThrow(/forward-only/i)
  })

  it('rejects invalid tokens, wrong audience, wrong issuer, expired tokens, unverified email, and bad nonce', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256')
    const publicJwk = await exportJWK(publicKey)
    publicJwk.kid = 'test-key-1'
    publicJwk.alg = 'RS256'
    publicJwk.use = 'sig'

    const jwks = createLocalJWKSet({ keys: [publicJwk] })
    const verifier = createGoogleIdTokenVerifier({ clientId: testClientId, jwks })

    const signToken = async (claims, expiresIn = '5m') => new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(privateKey)

    await expect(verifier.verifyIdToken('not-a-jwt')).rejects.toMatchObject({ code: 'GOOGLE_TOKEN_INVALID' })

    const wrongAud = await signToken({
      iss: 'https://accounts.google.com',
      aud: 'wrong-client-id',
      sub: 'google-sub-1',
      email: 'patient@gmail.com',
      email_verified: true,
    })
    await expect(verifier.verifyIdToken(wrongAud)).rejects.toMatchObject({ code: 'GOOGLE_TOKEN_INVALID' })

    const wrongIss = await signToken({
      iss: 'https://evil.example.com',
      aud: testClientId,
      sub: 'google-sub-1',
      email: 'patient@gmail.com',
      email_verified: true,
    })
    await expect(verifier.verifyIdToken(wrongIss)).rejects.toMatchObject({ code: 'GOOGLE_TOKEN_INVALID' })

    const expired = await signToken({
      iss: 'https://accounts.google.com',
      aud: testClientId,
      sub: 'google-sub-1',
      email: 'patient@gmail.com',
      email_verified: true,
    }, '-10s')
    await expect(verifier.verifyIdToken(expired)).rejects.toMatchObject({ code: 'GOOGLE_TOKEN_INVALID' })

    const unverified = await signToken({
      iss: 'https://accounts.google.com',
      aud: testClientId,
      sub: 'google-sub-1',
      email: 'patient@gmail.com',
      email_verified: false,
    })
    await expect(verifier.verifyIdToken(unverified)).rejects.toMatchObject({ code: 'GOOGLE_EMAIL_UNVERIFIED' })

    const badNonce = await signToken({
      iss: 'https://accounts.google.com',
      aud: testClientId,
      sub: 'google-sub-1',
      email: 'patient@gmail.com',
      email_verified: true,
      nonce: 'wrong-nonce',
    })
    await expect(verifier.verifyIdToken(badNonce, { expectedNonce: 'expected-nonce' }))
      .rejects.toMatchObject({ code: 'GOOGLE_NONCE_INVALID' })
  })
})

describe.skipIf(!hasDatabase)('Google Patient sign-in, linking, and onboarding integration', () => {
  let pool
  let app
  let privateKey

  async function issueGoogleToken({ sub, email, name = 'Asha Google', nonce }) {
    return new SignJWT({
      iss: 'https://accounts.google.com',
      aud: testClientId,
      sub,
      email,
      email_verified: true,
      name,
      ...(nonce ? { nonce } : {}),
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key-2' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey)
  }

  beforeAll(async () => {
    pool = getPool()
    const pair = await generateKeyPair('RS256')
    privateKey = pair.privateKey
    const publicJwk = await exportJWK(pair.publicKey)
    publicJwk.kid = 'test-key-2'
    publicJwk.alg = 'RS256'
    publicJwk.use = 'sig'

    const verifier = createGoogleIdTokenVerifier({
      clientId: testClientId,
      jwks: createLocalJWKSet({ keys: [publicJwk] }),
    })
    const googleAuth = createGoogleAuthService({
      repository: createGoogleAuthRepository(() => pool),
      verifier,
    })
    app = createApp({
      googleAuth,
      authRateLimits: { loginMax: 50 },
    })
  })

  beforeEach(async () => {
    await pool.query('TRUNCATE user_sessions, user_external_identities, users RESTART IDENTITY CASCADE')
  })

  afterAll(async () => {
    await pool.query('TRUNCATE user_sessions, user_external_identities, users RESTART IDENTITY CASCADE')
  })

  it('reports unconfigured Google auth safely when GOOGLE_CLIENT_ID is absent', async () => {
    const unconfiguredApp = createApp()
    const config = await request(unconfiguredApp).get('/api/auth/google/config').expect(200)
    expect(config.body).toEqual({ enabled: false, clientId: null })

    const res = await request(unconfiguredApp).post('/api/auth/google').send({ credential: 'fake-token' })
    expect(res.status).toBe(503)
    expect(res.body.error.code).toBe('GOOGLE_AUTH_UNAVAILABLE')
  })

  it('creates a new patient once, reuses subject identity without duplicates, and completes onboarding without faking mobile verification', async () => {
    const agent = request.agent(app)
    const configRes = await agent.get('/api/auth/google/config').expect(200)
    expect(configRes.body.enabled).toBe(true)
    expect(configRes.body.nonce).toBeTruthy()

    const token1 = await issueGoogleToken({
      sub: 'google-sub-patient-1',
      email: 'asha.google@gmail.com',
      nonce: configRes.body.nonce,
    })
    const firstSignIn = await agent.post('/api/auth/google').send({ credential: token1 }).expect(200)
    expect(firstSignIn.body.status).toBe('ONBOARDING_REQUIRED')
    expect(firstSignIn.body.user.role).toBe('patient')
    expect(firstSignIn.body.user.onboardingRequired).toBe(true)

    await agent.get('/api/auth/me').expect(200)

    // Password login is rejected for Google-only account
    await request(app).post('/api/auth/login').send({
      email: 'asha.google@gmail.com',
      password: '!google-oauth-only',
    }).expect(401)

    // Complete onboarding with CSRF + E.164 mobile normalization
    const csrfRes = await agent.get('/api/auth/csrf').expect(200)
    const onboardRes = await agent.post('/api/auth/google/complete-onboarding')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({
        fullName: 'Asha Google',
        mobileNumber: '9876543210',
        dateOfBirth: '1995-04-12',
        gender: 'female',
        city: 'Pune',
        district: 'Pune',
      })
      .expect(200)
    expect(onboardRes.body.user.onboardingRequired).toBe(false)

    // Mobile verification is still false until OTP is verified
    const statusRes = await agent.get('/api/auth/verification-status').expect(200)
    expect(statusRes.body.emailVerified).toBe(true)
    expect(statusRes.body.mobileNumber).toBe('+919876543210')
    expect(statusRes.body.mobileVerified).toBe(false)

    // Second Google sign-in reuses existing identity without duplicate user
    const agent2 = request.agent(app)
    const config2 = await agent2.get('/api/auth/google/config').expect(200)
    const token2 = await issueGoogleToken({
      sub: 'google-sub-patient-1',
      email: 'asha.google@gmail.com',
      nonce: config2.body.nonce,
    })
    const secondSignIn = await agent2.post('/api/auth/google').send({ credential: token2 }).expect(200)
    expect(secondSignIn.body.status).toBe('SIGNED_IN')
    expect(secondSignIn.body.user.id).toBe(firstSignIn.body.user.id)
  })

  it('does not auto-link matching email and requires explicit password-authenticated linking', async () => {
    const patientAgent = request.agent(app)
    await patientAgent.post('/api/auth/register/patient').send({
      fullName: 'Priya Password',
      email: 'priya@gmail.com',
      password: 'Very secure password 2026',
    }).expect(201)

    // Unlinked Google sign-in with matching email is rejected (no auto-link)
    const anonAgent = request.agent(app)
    const cfg1 = await anonAgent.get('/api/auth/google/config').expect(200)
    const googleToken = await issueGoogleToken({
      sub: 'google-sub-priya',
      email: 'priya@gmail.com',
      nonce: cfg1.body.nonce,
    })
    const blocked = await anonAgent.post('/api/auth/google').send({ credential: googleToken })
    expect(blocked.status).toBe(409)
    expect(blocked.body.error.code).toBe('ACCOUNT_LINKING_REQUIRED')

    // Sign in with password, then explicitly link Google
    await patientAgent.post('/api/auth/login').send({
      email: 'priya@gmail.com',
      password: 'Very secure password 2026',
    }).expect(200)
    const csrfRes = await patientAgent.get('/api/auth/csrf').expect(200)

    const cfgWrong = await patientAgent.get('/api/auth/google/config').expect(200)
    const wrongPassToken = await issueGoogleToken({
      sub: 'google-sub-priya',
      email: 'priya@gmail.com',
      nonce: cfgWrong.body.nonce,
    })
    await patientAgent.post('/api/auth/google/link')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({ credential: wrongPassToken, currentPassword: 'Wrong password 2026' })
      .expect(401)

    const cfgLink = await patientAgent.get('/api/auth/google/config').expect(200)
    const linkToken = await issueGoogleToken({
      sub: 'google-sub-priya',
      email: 'priya@gmail.com',
      nonce: cfgLink.body.nonce,
    })
    await patientAgent.post('/api/auth/google/link')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({ credential: linkToken, currentPassword: 'Very secure password 2026' })
      .expect(200)

    // Now Google sign-in succeeds for Priya
    const cfgAfter = await anonAgent.get('/api/auth/google/config').expect(200)
    const afterToken = await issueGoogleToken({
      sub: 'google-sub-priya',
      email: 'priya@gmail.com',
      nonce: cfgAfter.body.nonce,
    })
    const ok = await anonAgent.post('/api/auth/google').send({ credential: afterToken }).expect(200)
    expect(ok.body.user.email).toBe('priya@gmail.com')
  })

  it('rejects disabled accounts and non-patient roles even if linked in DB', async () => {
    const userInsert = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
       VALUES
         ('Doc Role', 'doc.google@example.test', '!non-login', 'doctor', TRUE),
         ('Disabled Patient', 'disabled.google@example.test', '!non-login', 'patient', FALSE)
       RETURNING id, email`,
    )
    const docId = userInsert.rows[0].id
    const disabledId = userInsert.rows[1].id

    await pool.query(
      `INSERT INTO user_external_identities (user_id, provider, provider_subject, provider_email)
       VALUES
         ($1, 'google', 'sub-doc', 'doc.google@example.test'),
         ($2, 'google', 'sub-disabled', 'disabled.google@example.test')`,
      [docId, disabledId],
    )

    const agent = request.agent(app)
    const cfg1 = await agent.get('/api/auth/google/config').expect(200)
    const docToken = await issueGoogleToken({ sub: 'sub-doc', email: 'doc.google@example.test', nonce: cfg1.body.nonce })
    const docRes = await agent.post('/api/auth/google').send({ credential: docToken })
    expect(docRes.status).toBe(403)
    expect(docRes.body.error.code).toBe('GOOGLE_ROLE_NOT_ALLOWED')

    const cfg2 = await agent.get('/api/auth/google/config').expect(200)
    const disabledToken = await issueGoogleToken({ sub: 'sub-disabled', email: 'disabled.google@example.test', nonce: cfg2.body.nonce })
    const disabledRes = await agent.post('/api/auth/google').send({ credential: disabledToken })
    expect(disabledRes.status).toBe(403)
    expect(disabledRes.body.error.code).toBe('ACCOUNT_DISABLED')
  })
})
