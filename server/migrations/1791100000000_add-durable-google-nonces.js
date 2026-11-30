export const shorthands = undefined

export function up(pgm) {
  pgm.createTable('google_auth_nonces', {
    nonce_hash: { type: 'char(64)', primaryKey: true },
    session_id: { type: 'text', notNull: true },
    expires_at: { type: 'timestamptz', notNull: true },
    consumed_at: { type: 'timestamptz', notNull: false },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  })

  pgm.createIndex('google_auth_nonces', ['expires_at'], {
    name: 'google_auth_nonces_expires_at_idx',
  })
}

export function down() {
  throw new Error('Durable Google nonces migration is forward-only')
}
