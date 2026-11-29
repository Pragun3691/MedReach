import { describe, expect, it, vi } from 'vitest'
import { createArticleRepository } from '../src/data-access/article.repository.js'
import { createAppointmentRepository } from '../src/data-access/appointment.repository.js'
import { createPaymentRepository } from '../src/data-access/payment.repository.js'
import { createArticleService } from '../src/services/article.service.js'
import { createAuthService } from '../src/services/auth.service.js'
import { createGoogleAuthService } from '../src/services/google-auth.service.js'
import { hashPassword } from '../src/security/password.js'
import { HEALTH_HUB_AUTHOR_EMAIL } from '../src/security/demo-accounts.js'
import { publicArticleListQuerySchema } from '../src/validation/article.schemas.js'
import { assertLiveLocalDevDatabase, assertLocalDevDatabaseConfig } from '../src/seed/health-hub-demo-seed.js'

describe('central Health Hub safety compatibility', () => {
  it('rejects booking and payment reservation even if an author-only Doctor acquires a slot', async () => {
    const query = vi.fn(async sql => ({ rows: sql.includes('FROM slots s') ? [{
      id: 1, doctor_id: '10', doctor_email: HEALTH_HUB_AUTHOR_EMAIL,
      is_active: true, is_future: true, doctor_is_enabled: true, verification_status: 'approved',
      is_booked: false, is_reserved: false, is_exception_blocked: false, effective_fee: '0.00', default_fee: '0.00',
    }] : [], rowCount: 0 }))
    const provider = () => ({ connect: async () => ({ query, release() {} }) })
    await expect(createAppointmentRepository(provider).book({ patientId: '1', slotId: 1 })).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    await expect(createPaymentRepository(provider).createSlotReservation({ patientId: '1', slotId: 1, idempotencyKey: 'synthetic-reservation-key' })).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO appointments') || sql.includes('INSERT INTO booking_payments'))).toBe(false)
  })
  it('rejects an adjacent bigint Doctor owner before any article update', async () => {
    const query = vi.fn(async sql => {
      if (sql.includes('FROM users')) return { rows: [{ id: '9007199254740992', is_enabled: true }] }
      if (sql.includes('FROM doctor_profiles')) return { rows: [{ user_id: '9007199254740992' }] }
      if (sql.includes('FROM doctor_verifications')) return { rows: [{ status: 'approved' }] }
      if (sql.includes('FROM health_articles')) return { rows: [{ author_doctor_id: '9007199254740993', version: 1, status: 'draft' }] }
      return { rows: [] }
    })
    const repository = createArticleRepository(() => ({ connect: async () => ({ query, release() {} }) }))
    await expect(repository.update('9007199254740992', 1, { version: 1 })).rejects.toMatchObject({ code: 'ARTICLE_NOT_FOUND' })
    expect(query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(false)
  })
  it('preserves public author identities and filters above the safe-number range', async () => {
    const service = createArticleService({ listPublic: async () => ({ rows: [{ id: 1, author_doctor_id: '9007199254740993', category_id: null, author_specializations: [] }], total: 1 }) })
    expect((await service.listPublic()).items[0].author.id).toBe('9007199254740993')
    expect(publicArticleListQuerySchema.parse({ authorId: '9007199254740993' }).authorId).toBe('9007199254740993')
    expect(() => publicArticleListQuerySchema.parse({ authorId: 9007199254740992 })).toThrow()
  })
  it('blocks reserved author sign-in and sessions even if its password were changed', async () => {
    const row = { id: '1', email: HEALTH_HUB_AUTHOR_EMAIL, role: 'doctor', is_enabled: true, password_hash: await hashPassword('Synthetic guard test only') }
    const auth = createAuthService({ findByEmailForAuthentication: async () => row, findSafeUserById: async () => row })
    await expect(auth.authenticate(row.email, 'Synthetic guard test only')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
    expect(await auth.getSessionUser('1')).toBeNull()
    const findOrCreateUserByGoogleIdentity = vi.fn()
    const google = createGoogleAuthService({ repository: { findOrCreateUserByGoogleIdentity }, verifier: { verifyIdToken: async () => ({ email: row.email }) } })
    await expect(google.signInWithGoogle({ credential: 'synthetic', role: 'doctor' })).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' })
    expect(findOrCreateUserByGoogleIdentity).not.toHaveBeenCalled()
  })
  it('requires explicit local seed opt-in and confirms database, address, role and port', async () => {
    const url = new URL('postgresql://127.0.0.1:55459/postgres'); url.username = 'medreach_dev'
    const values = { NODE_ENV: 'development', DATABASE_SSL: 'false', HEALTH_HUB_DEMO_TARGET: 'local-development', DATABASE_URL: url.href }
    expect(() => assertLocalDevDatabaseConfig(values)).not.toThrow()
    expect(() => assertLocalDevDatabaseConfig({ ...values, HEALTH_HUB_DEMO_TARGET: undefined })).toThrow()
    await expect(assertLiveLocalDevDatabase({ query: async () => ({ rows: [{ db_name: 'postgres', role: 'medreach_dev', address: '127.0.0.1/32', port: 55459 }] }) }, values)).resolves.toBeUndefined()
    await expect(assertLiveLocalDevDatabase({ query: async () => ({ rows: [{ db_name: 'medreach_test', role: 'medreach_tester', address: '127.0.0.1', port: 55459 }] }) }, values)).rejects.toThrow('mismatch')
  })
})
