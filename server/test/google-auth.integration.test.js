import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { down as migrationDown } from '../migrations/1790800000000_add-google-identity.js'
import { down as durableNonceMigrationDown } from '../migrations/1791100000000_add-durable-google-nonces.js'
import { createApp } from '../src/app.js'
import { createGoogleAuthRepository } from '../src/data-access/google-auth.repository.js'
import { getPool } from '../src/db/pool.js'
import { assertConnectedTestDatabase } from '../src/config/test-database.js'
import { createGoogleIdTokenVerifier } from '../src/security/google-oidc.js'
import { hashPassword } from '../src/security/password.js'
import { createGoogleAuthService } from '../src/services/google-auth.service.js'

const hasDatabase = Boolean(process.env.TEST_DATABASE_URL)
const testClientId = 'medreach-test-client.apps.googleusercontent.com'

describe('Google OIDC verifier and migration', () => {
  it('keeps migration 1790800000000 and 1791100000000 forward-only', () => {
    expect(() => migrationDown()).toThrow(/forward-only/i)
    expect(() => durableNonceMigrationDown()).toThrow(/forward-only/i)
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
    await assertConnectedTestDatabase(pool)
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

  it('prevents nonce replay and blocks incomplete Google onboarding accounts from protected patient APIs', async () => {
    // Missing session nonce is rejected
    const noNonceAgent = request.agent(app)
    const unlinkedToken = await issueGoogleToken({
      sub: 'sub-no-nonce',
      email: 'nononce@gmail.com',
      nonce: 'forged-nonce',
    })
    const noNonceRes = await noNonceAgent.post('/api/auth/google').send({ credential: unlinkedToken })
    expect(noNonceRes.status).toBe(401)
    expect(noNonceRes.body.error.code).toBe('GOOGLE_NONCE_INVALID')

    // Valid nonce is single-use (replay fails)
    const agent = request.agent(app)
    const cfg = await agent.get('/api/auth/google/config').expect(200)
    const token = await issueGoogleToken({
      sub: 'sub-onboard-guard',
      email: 'onboard.guard@gmail.com',
      nonce: cfg.body.nonce,
    })
    const signInRes = await agent.post('/api/auth/google').send({ credential: token }).expect(200)
    expect(signInRes.body.status).toBe('ONBOARDING_REQUIRED')

    // Replaying same token/nonce in a second request is rejected
    const replayAgent = request.agent(app)
    const replayRes = await replayAgent.post('/api/auth/google').send({ credential: token })
    expect(replayRes.status).toBe(401)
    expect(replayRes.body.error.code).toBe('GOOGLE_NONCE_INVALID')

    // Incomplete Google patient is blocked from appointments, documents, and profile updates
    const csrfRes = await agent.get('/api/auth/csrf').expect(200)
    const csrf = csrfRes.body.csrfToken

    const apptList = await agent.get('/api/appointments/me')
    expect(apptList.status).toBe(403)
    expect(apptList.body.error.code).toBe('ONBOARDING_REQUIRED')

    const bookRes = await agent.post('/api/appointments').set('X-CSRF-Token', csrf).send({ blockId: 1 })
    expect(bookRes.status).toBe(403)
    expect(bookRes.body.error.code).toBe('ONBOARDING_REQUIRED')

    const docsList = await agent.get('/api/documents')
    expect(docsList.status).toBe(403)
    expect(docsList.body.error.code).toBe('ONBOARDING_REQUIRED')

    const profilePatch = await agent.patch('/api/patients/me/profile').set('X-CSRF-Token', csrf).send({ city: 'Pune' })
    expect(profilePatch.status).toBe(403)
    expect(profilePatch.body.error.code).toBe('ONBOARDING_REQUIRED')

    // Invalid state/district on onboarding is rejected with 400
    await agent.post('/api/auth/google/complete-onboarding')
      .set('X-CSRF-Token', csrf)
      .send({
        fullName: 'Guard Patient',
        mobileNumber: '9876543211',
        dateOfBirth: '1994-05-10',
        gender: 'female',
        state: 'Maharashtra',
        district: 'Jaipur',
        city: 'Pune',
      })
      .expect(400)

    // Completing onboarding with valid state/district unlocks protected patient APIs
    const completeRes = await agent.post('/api/auth/google/complete-onboarding')
      .set('X-CSRF-Token', csrf)
      .send({
        fullName: 'Guard Patient',
        mobileNumber: '9876543211',
        dateOfBirth: '1994-05-10',
        gender: 'female',
        state: 'Maharashtra',
        district: 'Pune',
        city: 'Kothrud',
      })
      .expect(200)
    expect(completeRes.body.user.onboardingRequired).toBe(false)

    const profileAfter = await agent.get('/api/patients/me/profile').expect(200)
    expect(profileAfter.body.profile).toMatchObject({
      state: 'Maharashtra',
      district: 'Pune',
      city: 'Kothrud',
      googleLinked: true,
      googleEmail: 'onboard.guard@gmail.com',
    })
  })

  it('supports StrictMode double config fetch, blocks concurrent nonce replay, and allows optional gender on onboarding', async () => {
    const agent = request.agent(app)
    const cfg1 = await agent.get('/api/auth/google/config').expect(200)
    const cfg2 = await agent.get('/api/auth/google/config').expect(200)
    expect(cfg1.body.nonce).not.toBe(cfg2.body.nonce)

    // First nonce remains valid after second config fetch (StrictMode safe)
    const token1 = await issueGoogleToken({
      sub: 'sub-concurrent-test',
      email: 'concurrent.google@gmail.com',
      nonce: cfg1.body.nonce,
    })

    // Concurrent replay with same token/nonce allows exactly one success
    const [resA, resB] = await Promise.all([
      agent.post('/api/auth/google').send({ credential: token1 }),
      agent.post('/api/auth/google').send({ credential: token1 }),
    ])
    const statuses = [resA.status, resB.status].sort((a, b) => a - b)
    expect(statuses).toEqual([200, 401])
    const rejected = resA.status === 401 ? resA : resB
    expect(rejected.body.error.code).toBe('GOOGLE_NONCE_INVALID')

    // Complete onboarding without gender (gender is optional)
    const csrfRes = await agent.get('/api/auth/csrf').expect(200)
    const onboardRes = await agent.post('/api/auth/google/complete-onboarding')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({
        fullName: 'Concurrent Test',
        mobileNumber: '9876543212',
        dateOfBirth: '1993-08-20',
        state: 'Maharashtra',
        district: 'Pune',
      })
      .expect(200)
    expect(onboardRes.body.user.onboardingRequired).toBe(false)

    const profileRes = await agent.get('/api/patients/me/profile').expect(200)
    expect(profileRes.body.profile).toMatchObject({
      gender: null,
      state: 'Maharashtra',
      district: 'Pune',
      googleLinked: true,
    })
  })

  it('persists consumed Google nonces in PostgreSQL across simulated backend restarts', async () => {
    const { privateKey: restartKey, publicKey: restartPub } = await generateKeyPair('RS256')
    const jwk = await exportJWK(restartPub)
    jwk.kid = 'restart-key'
    jwk.alg = 'RS256'
    jwk.use = 'sig'
    const jwks = createLocalJWKSet({ keys: [jwk] })

    const makeRestartApp = () => createApp({
      googleAuth: createGoogleAuthService({
        repository: createGoogleAuthRepository(() => pool),
        verifier: createGoogleIdTokenVerifier({ clientId: testClientId, jwks }),
      }),
    })

    const appBeforeRestart = makeRestartApp()
    const agent = request.agent(appBeforeRestart)
    const cfg = await agent.get('/api/auth/google/config').expect(200)

    const token = await new SignJWT({
      iss: 'https://accounts.google.com',
      aud: testClientId,
      sub: 'sub-restart-test',
      email: 'restart.google@gmail.com',
      email_verified: true,
      name: 'Restart Test',
      nonce: cfg.body.nonce,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'restart-key' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(restartKey)

    await agent.post('/api/auth/google').send({ credential: token }).expect(200)

    // Simulate a backend process restart (brand-new app/controller instance)
    const appAfterRestart = makeRestartApp()
    const replayRes = await request.agent(appAfterRestart)
      .post('/api/auth/google')
      .set('Cookie', agent.jar.getCookies({ domain: '127.0.0.1', path: '/' }).map(c => `${c.name}=${c.value}`).join('; '))
      .send({ credential: token })
      .expect(401)
    expect(replayRes.body.error.code).toBe('GOOGLE_NONCE_INVALID')
  })

  it('supports doctor Google registration, enforces doctor onboarding guard, prevents cross-role sign-in, and links existing doctors securely', async () => {
    const specResult = await pool.query(
      "INSERT INTO specializations (name) VALUES ('General Medicine') ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id",
    )
    const specId = Number(specResult.rows[0].id)

    // 1. Register a new Doctor via Google (role: 'doctor')
    const docAgent = request.agent(app)
    const cfg1 = await docAgent.get('/api/auth/google/config').expect(200)
    const docToken = await issueGoogleToken({
      sub: 'sub-new-doctor',
      email: 'dr.google@gmail.com',
      name: 'Dr. Kavita Iyer',
      nonce: cfg1.body.nonce,
    })

    const regRes = await docAgent.post('/api/auth/google')
      .send({ credential: docToken, role: 'doctor' })
      .expect(200)
    expect(regRes.body.status).toBe('ONBOARDING_REQUIRED')
    expect(regRes.body.user.role).toBe('doctor')
    expect(regRes.body.user.onboardingRequired).toBe(true)

    // 2. Incomplete Google Doctor is blocked from protected doctor endpoints (403 ONBOARDING_REQUIRED)
    const blockedProfile = await docAgent.get('/api/doctors/me/profile').expect(403)
    expect(blockedProfile.body.error.code).toBe('ONBOARDING_REQUIRED')
    const blockedVerif = await docAgent.get('/api/doctors/me/verification').expect(403)
    expect(blockedVerif.body.error.code).toBe('ONBOARDING_REQUIRED')

    // 3. Complete doctor Google onboarding
    const csrfRes = await docAgent.get('/api/auth/csrf').expect(200)
    const onboardRes = await docAgent.post('/api/auth/google/complete-doctor-onboarding')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({
        fullName: 'Dr. Kavita Iyer',
        mobileNumber: '9876543211',
        qualification: 'MBBS, MD',
        experienceYears: 8,
        specializationIds: [specId],
        clinicState: 'Karnataka',
        clinicDistrict: 'Bengaluru (Bangalore) Urban',
        clinicCity: 'Bengaluru',
        defaultFee: 650,
      })
      .expect(200)
    expect(onboardRes.body.user.onboardingRequired).toBe(false)

    // Verification is now accessible and still requires mandatory documents (never auto-approved)
    const verifRes = await docAgent.get('/api/doctors/me/verification').expect(200)
    expect(verifRes.body.verification.status).toBe('missing_credentials')
    expect(verifRes.body.verification.missingDocumentTypes).toContain('registration_certificate')
    expect(verifRes.body.verification.missingDocumentTypes).toContain('degree_certificate')
    expect(verifRes.body.verification.missingDocumentTypes).toContain('specialization_certificate')

    // 4. Cross-role isolation: Doctor Google account cannot sign in on Patient portal
    const patPortalAgent = request.agent(app)
    const cfgCross = await patPortalAgent.get('/api/auth/google/config').expect(200)
    const crossToken = await issueGoogleToken({
      sub: 'sub-new-doctor',
      email: 'dr.google@gmail.com',
      nonce: cfgCross.body.nonce,
    })
    const crossRes = await patPortalAgent.post('/api/auth/google')
      .send({ credential: crossToken, role: 'patient' })
      .expect(403)
    expect(crossRes.body.error.code).toBe('GOOGLE_ROLE_NOT_ALLOWED')

    // 5. Existing password-registered Doctor does NOT auto-link on Google sign-in, and can link with password reauth
    const pwHash = await hashPassword('DoctorSecurePass2026!')
    const existingDoc = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Dr. Existing', 'dr.existing@gmail.com', $1, 'doctor')
       RETURNING id`,
      [pwHash],
    )
    await pool.query(
      "INSERT INTO doctor_profiles (user_id, qualification, experience_years) VALUES ($1, 'MBBS', 5)",
      [existingDoc.rows[0].id],
    )

    const unlinkedAgent = request.agent(app)
    const cfgUnlinked = await unlinkedAgent.get('/api/auth/google/config').expect(200)
    const unlinkedToken = await issueGoogleToken({
      sub: 'sub-existing-doc',
      email: 'dr.existing@gmail.com',
      nonce: cfgUnlinked.body.nonce,
    })
    const unlinkedRes = await unlinkedAgent.post('/api/auth/google')
      .send({ credential: unlinkedToken, role: 'doctor' })
      .expect(409)
    expect(unlinkedRes.body.error.code).toBe('ACCOUNT_LINKING_REQUIRED')

    await unlinkedAgent.post('/api/auth/login')
      .send({ email: 'dr.existing@gmail.com', password: 'DoctorSecurePass2026!' })
      .expect(200)
    const docCsrf = await unlinkedAgent.get('/api/auth/csrf').expect(200)
    const cfgLink = await unlinkedAgent.get('/api/auth/google/config').expect(200)
    const linkToken = await issueGoogleToken({
      sub: 'sub-existing-doc',
      email: 'dr.existing@gmail.com',
      nonce: cfgLink.body.nonce,
    })
    await unlinkedAgent.post('/api/auth/google/link')
      .set('X-CSRF-Token', docCsrf.body.csrfToken)
      .send({ credential: linkToken, currentPassword: 'DoctorSecurePass2026!' })
      .expect(200)

    const profRes = await unlinkedAgent.get('/api/doctors/me/profile').expect(200)
    expect(profRes.body.profile.googleLinked).toBe(true)
    expect(profRes.body.profile.googleEmail).toBe('dr.existing@gmail.com')
  })
})
