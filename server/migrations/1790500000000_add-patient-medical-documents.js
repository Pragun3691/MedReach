export function up(pgm) {
  pgm.sql(`
    ALTER TABLE appointments
      ADD CONSTRAINT appointments_id_patient_unique UNIQUE (id, patient_id);

    CREATE TABLE patient_documents (
      id bigserial PRIMARY KEY,
      patient_id bigint NOT NULL REFERENCES patient_profiles(user_id) ON DELETE RESTRICT,
      filename varchar(255) NOT NULL,
      mime_type varchar(100) NOT NULL,
      byte_size integer NOT NULL,
      content bytea NOT NULL,
      created_at timestamptz NOT NULL DEFAULT current_timestamp,
      CONSTRAINT patient_documents_id_patient_unique UNIQUE (id, patient_id),
      CONSTRAINT patient_documents_filename_valid CHECK (
        btrim(filename) <> ''
        AND position('/' in filename) = 0
        AND position(chr(92) in filename) = 0
      ),
      CONSTRAINT patient_documents_mime_type_valid CHECK (
        mime_type IN ('application/pdf', 'image/jpeg', 'image/png')
      ),
      CONSTRAINT patient_documents_byte_size_valid CHECK (
        byte_size > 0 AND byte_size <= 2097152
      ),
      CONSTRAINT patient_documents_content_size_match CHECK (
        octet_length(content) = byte_size
      )
    );

    CREATE INDEX patient_documents_patient_created_idx
      ON patient_documents (patient_id, created_at DESC);

    CREATE TABLE appointment_document_shares (
      id bigserial PRIMARY KEY,
      document_id bigint NOT NULL,
      appointment_id bigint NOT NULL,
      patient_id bigint NOT NULL,
      shared_at timestamptz NOT NULL DEFAULT current_timestamp,
      revoked_at timestamptz,
      CONSTRAINT appointment_document_shares_doc_appt_unique UNIQUE (document_id, appointment_id),
      CONSTRAINT appointment_document_shares_document_fk
        FOREIGN KEY (document_id, patient_id)
        REFERENCES patient_documents(id, patient_id)
        ON DELETE CASCADE,
      CONSTRAINT appointment_document_shares_appointment_fk
        FOREIGN KEY (appointment_id, patient_id)
        REFERENCES appointments(id, patient_id)
        ON DELETE RESTRICT,
      CONSTRAINT appointment_document_shares_revoked_after_shared CHECK (
        revoked_at IS NULL OR revoked_at >= shared_at
      )
    );

    CREATE INDEX appointment_document_shares_appointment_active_idx
      ON appointment_document_shares (appointment_id, revoked_at);

    CREATE INDEX appointment_document_shares_document_idx
      ON appointment_document_shares (document_id);

    CREATE TABLE document_audit_logs (
      id bigserial PRIMARY KEY,
      actor_user_id bigint NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      actor_role varchar(20) NOT NULL,
      action varchar(50) NOT NULL,
      document_id bigint NOT NULL,
      appointment_id bigint REFERENCES appointments(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT current_timestamp,
      CONSTRAINT document_audit_logs_actor_role_valid CHECK (
        actor_role IN ('patient', 'doctor', 'admin')
      ),
      CONSTRAINT document_audit_logs_action_valid CHECK (
        action IN ('upload', 'download', 'share', 'revoke', 'delete')
      )
    );

    CREATE INDEX document_audit_logs_document_created_idx
      ON document_audit_logs (document_id, created_at DESC);

    CREATE INDEX document_audit_logs_appointment_created_idx
      ON document_audit_logs (appointment_id, created_at DESC)
      WHERE appointment_id IS NOT NULL;

    CREATE INDEX document_audit_logs_actor_created_idx
      ON document_audit_logs (actor_user_id, created_at DESC);
  `)
}

export function down() {
  throw new Error('Patient medical documents migration is forward-only: preserve document audit history; use a corrective forward migration.')
}
