export const shorthands = undefined

export function up(pgm) {
  pgm.addColumns('users', {
    email_verified_at: { type: 'timestamptz', notNull: false },
    mobile_number: { type: 'text', notNull: false },
    mobile_verified_at: { type: 'timestamptz', notNull: false },
  })

  pgm.addConstraint(
    'users',
    'users_mobile_number_e164_check',
    "CHECK (mobile_number IS NULL OR mobile_number ~ '^\\+91[6-9][0-9]{9}$')",
  )

  pgm.createIndex('users', 'mobile_number', {
    name: 'users_mobile_number_unique_idx',
    unique: true,
    where: 'mobile_number IS NOT NULL',
  })

  pgm.createTable('account_verification_challenges', {
    id: { type: 'bigserial', primaryKey: true },
    user_id: {
      type: 'bigint',
      notNull: true,
      references: 'users(id)',
      onDelete: 'CASCADE',
    },
    channel: { type: 'text', notNull: true },
    target_value: { type: 'text', notNull: true },
    token_digest: { type: 'text', notNull: true },
    token_salt: { type: 'text', notNull: true },
    attempts: { type: 'integer', notNull: true, default: 0 },
    max_attempts: { type: 'integer', notNull: true, default: 5 },
    expires_at: { type: 'timestamptz', notNull: true },
    consumed_at: { type: 'timestamptz', notNull: false },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  })

  pgm.addConstraint(
    'account_verification_challenges',
    'account_verification_challenges_channel_check',
    "CHECK (channel IN ('email', 'mobile'))",
  )
  pgm.addConstraint(
    'account_verification_challenges',
    'account_verification_challenges_attempts_check',
    'CHECK (attempts >= 0 AND max_attempts > 0)',
  )

  pgm.createIndex('account_verification_challenges', ['user_id', 'channel', { name: 'created_at', sort: 'DESC' }], {
    name: 'account_verification_challenges_user_channel_idx',
  })

  pgm.createIndex('account_verification_challenges', 'token_digest', {
    name: 'account_verification_challenges_active_digest_idx',
    where: 'consumed_at IS NULL',
  })

  pgm.createTable('password_reset_tokens', {
    id: { type: 'bigserial', primaryKey: true },
    user_id: {
      type: 'bigint',
      notNull: true,
      references: 'users(id)',
      onDelete: 'CASCADE',
    },
    token_digest: { type: 'text', notNull: true, unique: true },
    expires_at: { type: 'timestamptz', notNull: true },
    consumed_at: { type: 'timestamptz', notNull: false },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  })

  pgm.createIndex('password_reset_tokens', ['user_id', { name: 'created_at', sort: 'DESC' }], {
    name: 'password_reset_tokens_user_created_idx',
  })
}

export function down() {
  throw new Error('Account verification and recovery migration is forward-only')
}
