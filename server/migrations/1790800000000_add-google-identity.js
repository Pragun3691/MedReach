export const shorthands = undefined

export function up(pgm) {
  pgm.addColumns('users', {
    onboarding_required: { type: 'boolean', notNull: true, default: false },
  })

  pgm.createTable('user_external_identities', {
    id: { type: 'bigserial', primaryKey: true },
    user_id: {
      type: 'bigint',
      notNull: true,
      references: 'users(id)',
      onDelete: 'CASCADE',
    },
    provider: { type: 'text', notNull: true },
    provider_subject: { type: 'text', notNull: true },
    provider_email: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  })

  pgm.addConstraint(
    'user_external_identities',
    'user_external_identities_provider_check',
    "CHECK (provider IN ('google'))",
  )
  pgm.addConstraint(
    'user_external_identities',
    'user_external_identities_provider_subject_unique',
    'UNIQUE (provider, provider_subject)',
  )
  pgm.addConstraint(
    'user_external_identities',
    'user_external_identities_user_provider_unique',
    'UNIQUE (user_id, provider)',
  )
}

export function down() {
  throw new Error('Google identity migration is forward-only')
}
