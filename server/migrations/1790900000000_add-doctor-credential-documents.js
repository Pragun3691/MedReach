export const shorthands = undefined

export function up(pgm) {
  pgm.createTable('doctor_credential_documents', {
    id: { type: 'bigserial', primaryKey: true },
    doctor_id: {
      type: 'bigint',
      notNull: true,
      references: 'doctor_profiles(user_id)',
      onDelete: 'CASCADE',
    },
    document_type: { type: 'text', notNull: true },
    filename: { type: 'text', notNull: true },
    mime_type: { type: 'text', notNull: true },
    byte_size: { type: 'integer', notNull: true },
    content: { type: 'bytea', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  })

  pgm.addConstraint(
    'doctor_credential_documents',
    'doctor_credential_documents_type_check',
    "CHECK (document_type IN ('registration_certificate', 'degree_certificate', 'specialization_certificate', 'additional_qualification'))",
  )
  pgm.addConstraint(
    'doctor_credential_documents',
    'doctor_credential_documents_mime_check',
    "CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png'))",
  )
  pgm.addConstraint(
    'doctor_credential_documents',
    'doctor_credential_documents_size_check',
    'CHECK (byte_size > 0 AND byte_size <= 2097152)',
  )

  pgm.createIndex('doctor_credential_documents', ['doctor_id', { name: 'created_at', sort: 'DESC' }], {
    name: 'doctor_credential_documents_doctor_created_idx',
  })

  pgm.createTable('doctor_credential_audit_events', {
    id: { type: 'bigserial', primaryKey: true },
    doctor_id: {
      type: 'bigint',
      notNull: true,
      references: 'users(id)',
      onDelete: 'CASCADE',
    },
    actor_user_id: {
      type: 'bigint',
      notNull: false,
      references: 'users(id)',
      onDelete: 'SET NULL',
    },
    document_id: { type: 'bigint', notNull: false },
    document_type: { type: 'text', notNull: true },
    event_type: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('NOW()') },
  })

  pgm.addConstraint(
    'doctor_credential_audit_events',
    'doctor_credential_audit_events_type_check',
    "CHECK (event_type IN ('upload', 'delete', 'admin_download'))",
  )

  pgm.createIndex('doctor_credential_audit_events', ['doctor_id', { name: 'created_at', sort: 'DESC' }], {
    name: 'doctor_credential_audit_events_doctor_created_idx',
  })
}

export function down() {
  throw new Error('Doctor credential documents migration is forward-only')
}
