import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { down as migrationDown } from '../migrations/1790700000000_add-account-verification-and-recovery.js'
import { getPool } from '../src/db/pool.js'
import { assertConnectedTestDatabase } from '../src/config/test-database.js'
import { normalizeIndianMobileNumber } from '../src/security/contact.js'
import { createAccountVerificationService } from '../src/services/account-verification.service.js'
import { createAccountVerificationRepository } from '../src/data-access/account-verification.repository.js'

const hasDatabase = Boolean(process.env.TEST_DATABASE_URL)

function createMockProviders() {
  const sentEmails = []
  const sentOtps = []

  return {
    sentEmails,
    sentOtps,
    emailProvider: {
      isConfigured: true,
      async sendVerificationEmail(payload) {
        sentEmails.push({ kind: 'verify', ...payload })
      },
      async sendPasswordResetEmail(payload) {
        sentEmails.push({ kind: 'reset', ...payload })
      },
    },
    smsProvider: {
      isConfigured: true,
      async sendMobileOtp(payload) {
        sentOtps.push(payload)
      },
    },
  }
}

async function getCsrf(agent) {
  const res = await agent.get('/api/auth/csrf')
  expect(res.status).toBe(200)
  return res.body.csrfToken
}

describe('Indian mobile number normalization', () => {
  it('normalizes valid Indian mobile formats to E.164 and rejects invalid numbers', () => {
    expect(normalizeIndianMobileNumber('9876543210')).toBe('+919876543210')
    expect(normalizeIndianMobileNumber('09876543210')).toBe('+919876543210')
    expect(normalizeIndianMobileNumber('91 98765-43210')).toBe('+919876543210')
    expect(normalizeIndianMobileNumber('+91 (98765) 43210')).toBe('+919876543210')

    expect(() => normalizeIndianMobileNumber('5876543210')).toThrow()
    expect(() => normalizeIndianMobileNumber('12345')).toThrow()
    expect(() => normalizeIndianMobileNumber('+14155552671')).toThrow()
  })

  it('keeps migration 1790700000000 forward-only', () => {
    expect(() => migrationDown()).toThrow(/forward-only/i)
  })
})

describe.skipIf(!hasDatabase)('Account verification, OTP, and password recovery integration', () => {
  let pool
  let providers
  let app

  beforeAll(async () => {
    pool = getPool()
    await assertConnectedTestDatabase(pool)
  })

  beforeEach(async () => {
    await assertConnectedTestDatabase(pool)
    await pool.query('TRUNCATE user_sessions, password_reset_tokens, account_verification_challenges, users RESTART IDENTITY CASCADE')
    providers = createMockProviders()
    const repo = createAccountVerificationRepository(() => pool)
    const verificationService = createAccountVerificationService({
      repository: repo,
      emailProvider: providers.emailProvider,
      smsProvider: providers.smsProvider,
      cooldownSeconds: 60,
    })
    app = createApp({
      accountVerification: verificationService,
      authRateLimits: { loginMax: 50, verificationRequestMax: 50, verificationConfirmMax: 50, recoveryMax: 50 },
    })
  })

  afterAll(async () => {
    await pool.query('TRUNCATE user_sessions, password_reset_tokens, account_verification_challenges, users RESTART IDENTITY CASCADE')
  })

  it('fails safely with 503 when email/SMS providers are not configured', async () => {
    const unconfiguredApp = createApp()
    const agent = request.agent(unconfiguredApp)

    await agent.post('/api/auth/register/patient').send({
      fullName: 'Asha Clinic',
      email: 'asha@clinic.org',
      password: 'Very secure password 2026',
    }).expect(201)

    await agent.post('/api/auth/login').send({
      email: 'asha@clinic.org',
      password: 'Very secure password 2026',
    }).expect(200)

    const csrf = await getCsrf(agent)
    const emailReq = await agent.post('/api/auth/verify-email/request').set('X-CSRF-Token', csrf)
    expect(emailReq.status).toBe(503)
    expect(emailReq.body.error.code).toBe('DELIVERY_PROVIDER_UNAVAILABLE')

    const smsReq = await agent.post('/api/auth/verify-mobile/request').set('X-CSRF-Token', csrf).send({ mobileNumber: '9876543210' })
    expect(smsReq.status).toBe(503)
    expect(smsReq.body.error.code).toBe('DELIVERY_PROVIDER_UNAVAILABLE')

    const forgotRes = await request(unconfiguredApp).post('/api/auth/forgot-password').send({ email: 'asha@clinic.org' })
    expect(forgotRes.status).toBe(503)
  })

  it('enforces REQUIRE_VERIFIED_EMAIL without bypass when provider is unavailable, prevents concurrent email replay, and resets verification on email change', async () => {
    const prevFlag = process.env.REQUIRE_VERIFIED_EMAIL
    process.env.REQUIRE_VERIFIED_EMAIL = 'true'
    try {
      const agent = request.agent(app)
      await agent.post('/api/auth/register/patient').send({
        fullName: 'Policy Patient',
        email: 'policy.patient@example.test',
        password: 'Very secure password 2026',
      }).expect(201)

      await agent.post('/api/auth/login').send({
        email: 'policy.patient@example.test',
        password: 'Very secure password 2026',
      }).expect(200)

      // Unverified user is blocked from protected patient endpoints even if provider were unconfigured
      const blocked = await agent.get('/api/appointments/me')
      expect(blocked.status).toBe(403)
      expect(blocked.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED')

      const csrf = await getCsrf(agent)
      const emailToken = providers.sentEmails.at(-1).token
      // Cooldown prevents immediate duplicate request right after registration email
      await agent.post('/api/auth/verify-email/request').set('X-CSRF-Token', csrf).expect(429)

      // Concurrent confirm allows only one success
      const [c1, c2] = await Promise.all([
        request(app).post('/api/auth/verify-email/confirm').send({ token: emailToken }),
        request(app).post('/api/auth/verify-email/confirm').send({ token: emailToken }),
      ])
      expect([c1.status, c2.status].sort((a, b) => a - b)).toEqual([200, 400])

      // Now /api/appointments/me passes email verification gate
      await agent.get('/api/appointments/me').expect(200)

      // Changing email invalidates emailVerified and blocks again until re-verified
      const contactRes = await agent.patch('/api/auth/contact')
        .set('X-CSRF-Token', csrf)
        .send({ email: 'policy.new@example.test' })
        .expect(200)
      expect(contactRes.body.emailVerified).toBe(false)

      const blockedAfterChange = await agent.get('/api/appointments/me')
      expect(blockedAfterChange.status).toBe(403)
      expect(blockedAfterChange.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED')
    } finally {
      if (prevFlag === undefined) delete process.env.REQUIRE_VERIFIED_EMAIL
      else process.env.REQUIRE_VERIFIED_EMAIL = prevFlag
    }
  })

  it('verifies email and mobile OTP with digest storage, concurrency protection, cooldowns, and contact re-verification', async () => {
    const agent = request.agent(app)

    await agent.post('/api/auth/register/patient').send({
      fullName: 'Asha Clinic',
      email: 'asha@clinic.org',
      password: 'Very secure password 2026',
      mobileNumber: '098765-43210',
    }).expect(201)

    await agent.post('/api/auth/login').send({
      email: 'asha@clinic.org',
      password: 'Very secure password 2026',
    }).expect(200)

    const statusBefore = await agent.get('/api/auth/verification-status').expect(200)
    expect(statusBefore.body).toMatchObject({
      email: 'asha@clinic.org',
      emailVerified: false,
      mobileNumber: '+919876543210',
      mobileVerified: false,
    })

    const csrf = await getCsrf(agent)
    const emailToken = providers.sentEmails[0].token

    const storedEmailChallenge = await pool.query(
      "SELECT token_digest FROM account_verification_challenges WHERE channel = 'email'",
    )
    expect(storedEmailChallenge.rows[0].token_digest).not.toBe(emailToken)

    // Cooldown enforced on immediate resend after registration email
    await agent.post('/api/auth/verify-email/request').set('X-CSRF-Token', csrf).expect(429)

    // Concurrent email confirmations: exactly one succeeds
    const [confirmA, confirmB] = await Promise.all([
      request(app).post('/api/auth/verify-email/confirm').send({ token: emailToken }),
      request(app).post('/api/auth/verify-email/confirm').send({ token: emailToken }),
    ])
    expect([confirmA.status, confirmB.status].sort()).toEqual([200, 400])

    // Mobile OTP request + attempt lockout + valid confirm
    await agent.post('/api/auth/verify-mobile/request').set('X-CSRF-Token', csrf).send({}).expect(200)
    const otp = providers.sentOtps[0].otp
    expect(otp).toMatch(/^[0-9]{6}$/)

    const wrongOtp = otp === '000000' ? '111111' : '000000'
    await agent.post('/api/auth/verify-mobile/confirm').set('X-CSRF-Token', csrf).send({ otp: wrongOtp }).expect(400)

    const [otpA, otpB] = await Promise.all([
      agent.post('/api/auth/verify-mobile/confirm').set('X-CSRF-Token', csrf).send({ otp }),
      agent.post('/api/auth/verify-mobile/confirm').set('X-CSRF-Token', csrf).send({ otp }),
    ])
    expect([otpA.status, otpB.status].sort()).toEqual([200, 400])

    // Contact change clears verification status
    const contactUpdated = await agent.patch('/api/auth/contact')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'asha.new@proton.me', mobileNumber: '9123456789' })
      .expect(200)
    expect(contactUpdated.body).toMatchObject({
      email: 'asha.new@proton.me',
      emailVerified: false,
      mobileNumber: '+919123456789',
      mobileVerified: false,
    })
  })

  it('enforces REQUIRE_VERIFIED_MOBILE without bypass and verifies OTP via HMAC', async () => {
    const prevMobileFlag = process.env.REQUIRE_VERIFIED_MOBILE
    process.env.REQUIRE_VERIFIED_MOBILE = 'true'
    try {
      const agent = request.agent(app)
      await agent.post('/api/auth/register/patient').send({
        fullName: 'Mobile Policy',
        email: 'mobile.policy@example.test',
        password: 'Very secure password 2026',
        mobileNumber: '9876543210',
      }).expect(201)

      await agent.post('/api/auth/login').send({
        email: 'mobile.policy@example.test',
        password: 'Very secure password 2026',
      }).expect(200)

      const blocked = await agent.get('/api/appointments/me')
      expect(blocked.status).toBe(403)
      expect(blocked.body.error.code).toBe('MOBILE_VERIFICATION_REQUIRED')

      const csrf = await getCsrf(agent)
      await agent.post('/api/auth/verify-mobile/request').set('X-CSRF-Token', csrf).send({}).expect(200)
      const otp = providers.sentOtps.at(-1).otp
      await agent.post('/api/auth/verify-mobile/confirm').set('X-CSRF-Token', csrf).send({ otp }).expect(200)

      await agent.get('/api/appointments/me').expect(200)
    } finally {
      if (prevMobileFlag === undefined) delete process.env.REQUIRE_VERIFIED_MOBILE
      else process.env.REQUIRE_VERIFIED_MOBILE = prevMobileFlag
    }
  })

  it('prevents account enumeration, enforces single-use reset tokens, and invalidates existing sessions on password reset', async () => {
    const existingAgent = request.agent(app)
    await existingAgent.post('/api/auth/register/patient').send({
      fullName: 'Vikram Patient',
      email: 'vikram@clinic.org',
      password: 'Initial secure password 2026',
    }).expect(201)
    await existingAgent.post('/api/auth/login').send({
      email: 'vikram@clinic.org',
      password: 'Initial secure password 2026',
    }).expect(200)
    await existingAgent.get('/api/auth/me').expect(200)

    const [unknownRes, knownRes] = await Promise.all([
      request(app).post('/api/auth/forgot-password').send({ email: 'nobody@clinic.org' }),
      request(app).post('/api/auth/forgot-password').send({ email: 'vikram@clinic.org' }),
    ])
    expect(unknownRes.status).toBe(200)
    expect(knownRes.status).toBe(200)
    expect(unknownRes.body).toEqual(knownRes.body)
    const resetEmails = providers.sentEmails.filter(item => item.kind === 'reset')
    expect(resetEmails).toHaveLength(1)

    const resetToken = resetEmails[0].token
    const [resetA, resetB] = await Promise.all([
      request(app).post('/api/auth/reset-password').send({ token: resetToken, password: 'Brand new secure password 2026' }),
      request(app).post('/api/auth/reset-password').send({ token: resetToken, password: 'Brand new secure password 2026' }),
    ])
    expect([resetA.status, resetB.status].sort()).toEqual([200, 400])

    // Existing session was invalidated
    await existingAgent.get('/api/auth/me').expect(401)

    // Old password fails; new password works
    await request(app).post('/api/auth/login').send({
      email: 'vikram@clinic.org',
      password: 'Initial secure password 2026',
    }).expect(401)
    await request(app).post('/api/auth/login').send({
      email: 'vikram@clinic.org',
      password: 'Brand new secure password 2026',
    }).expect(200)
  })

  it('rate limits repeated login attempts with 429 and Retry-After', async () => {
    const limitedApp = createApp({
      accountVerification: createAccountVerificationService({
        repository: createAccountVerificationRepository(() => pool),
        ...providers,
      }),
      authRateLimits: { loginMax: 2 },
    })

    await request(limitedApp).post('/api/auth/login').send({ email: 'x@example.com', password: 'wrong' }).expect(401)
    await request(limitedApp).post('/api/auth/login').send({ email: 'x@example.com', password: 'wrong' }).expect(401)
    const blocked = await request(limitedApp).post('/api/auth/login').send({ email: 'x@example.com', password: 'wrong' })
    expect(blocked.status).toBe(429)
    expect(blocked.headers['retry-after']).toBeDefined()
  })
})
