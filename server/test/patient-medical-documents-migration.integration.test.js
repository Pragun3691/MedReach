import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { down, up } from '../migrations/1790500000000_add-patient-medical-documents.js'

const maxDocumentBytes = 2 * 1024 * 1024

function migrationSql(migration) {
  const pgm = new MigrationBuilder({
    query: () => { throw new Error('Migration SQL generation must not query the database') },
    select: () => { throw new Error('Migration SQL generation must not query the database') },
  }, undefined, false, console)
  migration(pgm)
  return pgm.getSql()
}

describe('patient medical documents migration SQL', () => {
  it('defines patient_documents, appointment_document_shares, and document_audit_logs with required constraints', () => {
    const sql = migrationSql(up)
    expect(sql).toContain('appointments_id_patient_unique')
    expect(sql).toContain('CREATE TABLE patient_documents')
    expect(sql).toContain("'application/pdf', 'image/jpeg', 'image/png'")
    expect(sql).toContain('byte_size > 0 AND byte_size <= 2097152')
    expect(sql).toContain('octet_length(content) = byte_size')
    expect(sql).toContain('CREATE TABLE appointment_document_shares')
    expect(sql).toContain('ON DELETE CASCADE')
    expect(sql).toContain('CREATE TABLE document_audit_logs')
    expect(sql).toContain("'upload', 'download', 'share', 'revoke', 'delete'")
    expect(sql).not.toContain('metadata')
    expect(sql).not.toMatch(/DELETE FROM|DROP TABLE/i)
  })

  it('is forward-only', () => {
    expect(() => down()).toThrow('forward-only')
  })
})

import { assertConnectedTestDatabase } from '../src/config/test-database.js'

const databaseUrl = process.env.TEST_DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

withDatabase('patient medical documents PostgreSQL schema integration', () => {
  let basePool
  let pool
  let schema
  let patientOneId
  let patientTwoId
  let doctorId
  let appointmentId

  beforeAll(async () => {
    const url = new URL(databaseUrl)
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      throw new Error('Medical documents integration tests require a disposable localhost database')
    }

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    await assertConnectedTestDatabase(basePool)
    schema = `medical_docs_${randomUUID().replaceAll('-', '')}`
    await basePool.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: false,
      options: `-c search_path=${schema}`,
      max: 4,
      statement_timeout: 5000,
    })

    const migrationsDir = new URL('../migrations/', import.meta.url)
    for (const file of (await readdir(migrationsDir)).sort()) {
      if (!file.endsWith('.js')) continue
      const migration = await import(new URL(file, migrationsDir))
      await pool.query(migrationSql(migration.up))
    }

    const fakeHash = '$argon2id$v=19$m=65536,t=3,p=1$dGVzdC1zYWx0$dGVzdC1oYXNo'
    patientOneId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Patient One', 'p1@example.test', $1, 'patient') RETURNING id`,
      [fakeHash],
    )).rows[0].id
    await pool.query('INSERT INTO patient_profiles (user_id) VALUES ($1)', [patientOneId])

    patientTwoId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Patient Two', 'p2@example.test', $1, 'patient') RETURNING id`,
      [fakeHash],
    )).rows[0].id
    await pool.query('INSERT INTO patient_profiles (user_id) VALUES ($1)', [patientTwoId])

    doctorId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Dr. Test', 'doc@example.test', $1, 'doctor') RETURNING id`,
      [fakeHash],
    )).rows[0].id
    await pool.query(
      `INSERT INTO doctor_profiles (user_id, qualification, experience_years)
       VALUES ($1, 'MBBS', 5)`,
      [doctorId],
    )

    const blockId = (await pool.query(
      `INSERT INTO availability_blocks (doctor_id, start_at, end_at)
       VALUES ($1, '2026-12-01T10:00:00Z', '2026-12-01T10:30:00Z') RETURNING id`,
      [doctorId],
    )).rows[0].id
    const slotId = (await pool.query(
      `INSERT INTO slots (availability_block_id, start_at, end_at)
       VALUES ($1, '2026-12-01T10:00:00Z', '2026-12-01T10:30:00Z') RETURNING id`,
      [blockId],
    )).rows[0].id
    appointmentId = (await pool.query(
      `INSERT INTO appointments (patient_id, slot_id, status)
       VALUES ($1, $2, 'booked') RETURNING id`,
      [patientOneId, slotId],
    )).rows[0].id
  })

  afterAll(async () => {
    await pool?.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    }
    await basePool?.end()
  })

  it('stores valid PDF, JPEG, and PNG documents up to 2 MiB and rejects invalid types, names, or sizes', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n%test\n')
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

    for (const [filename, mimeType, bytes] of [
      ['lab-report.pdf', 'application/pdf', pdfBytes],
      ['scan.jpg', 'image/jpeg', jpegBytes],
      ['chart.png', 'image/png', pngBytes],
    ]) {
      const result = await pool.query(
        `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, byte_size, octet_length(content) AS stored_size`,
        [patientOneId, filename, mimeType, bytes.length, bytes],
      )
      expect(result.rows[0].byte_size).toBe(bytes.length)
      expect(Number(result.rows[0].stored_size)).toBe(bytes.length)
    }

    await expect(pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'notes.txt', 'text/plain', 4, $2)`,
      [patientOneId, Buffer.from('test')],
    )).rejects.toThrow(/patient_documents_mime_type_valid/)

    await expect(pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, '../evil.pdf', 'application/pdf', 4, $2)`,
      [patientOneId, Buffer.from('test')],
    )).rejects.toThrow(/patient_documents_filename_valid/)

    await expect(pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'mismatch.pdf', 'application/pdf', 10, $2)`,
      [patientOneId, Buffer.from('test')],
    )).rejects.toThrow(/patient_documents_content_size_match/)

    const exactMax = Buffer.alloc(maxDocumentBytes, 1)
    const exactResult = await pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'exact-2mib.pdf', 'application/pdf', $2, $3)
       RETURNING byte_size, octet_length(content) AS stored_size`,
      [patientOneId, exactMax.length, exactMax],
    )
    expect(exactResult.rows[0].byte_size).toBe(maxDocumentBytes)
    expect(Number(exactResult.rows[0].stored_size)).toBe(maxDocumentBytes)

    await expect(pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'empty.pdf', 'application/pdf', 0, $2)`,
      [patientOneId, Buffer.alloc(0)],
    )).rejects.toThrow(/patient_documents_byte_size_valid/)

    const oversized = Buffer.alloc(maxDocumentBytes + 1, 1)
    await expect(pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'too-big.pdf', 'application/pdf', $2, $3)`,
      [patientOneId, oversized.length, oversized],
    )).rejects.toThrow(/patient_documents_byte_size_valid/)
  })

  it('enforces same-patient ownership on shares, uniqueness, and revocation order', async () => {
    const p1DocId = (await pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'p1-doc.pdf', 'application/pdf', 4, $2) RETURNING id`,
      [patientOneId, Buffer.from('%PDF')],
    )).rows[0].id

    const p2DocId = (await pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'p2-doc.pdf', 'application/pdf', 4, $2) RETURNING id`,
      [patientTwoId, Buffer.from('%PDF')],
    )).rows[0].id

    await pool.query(
      `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
       VALUES ($1, $2, $3)`,
      [p1DocId, appointmentId, patientOneId],
    )

    await expect(pool.query(
      `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
       VALUES ($1, $2, $3)`,
      [p1DocId, appointmentId, patientOneId],
    )).rejects.toThrow(/appointment_document_shares_doc_appt_unique/)

    await expect(pool.query(
      `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
       VALUES ($1, $2, $3)`,
      [p2DocId, appointmentId, patientTwoId],
    )).rejects.toThrow(/appointment_document_shares_appointment_fk/)

    await expect(pool.query(
      `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
       VALUES ($1, $2, $3)`,
      [p2DocId, appointmentId, patientOneId],
    )).rejects.toThrow(/appointment_document_shares_document_fk/)

    await expect(pool.query(
      `UPDATE appointment_document_shares
       SET revoked_at = shared_at - interval '1 minute'
       WHERE document_id = $1 AND appointment_id = $2`,
      [p1DocId, appointmentId],
    )).rejects.toThrow(/appointment_document_shares_revoked_after_shared/)

    await pool.query(
      `UPDATE appointment_document_shares
       SET revoked_at = shared_at + interval '1 minute'
       WHERE document_id = $1 AND appointment_id = $2`,
      [p1DocId, appointmentId],
    )
    const reactivated = await pool.query(
      `UPDATE appointment_document_shares
       SET shared_at = current_timestamp, revoked_at = NULL
       WHERE document_id = $1 AND appointment_id = $2
       RETURNING revoked_at`,
      [p1DocId, appointmentId],
    )
    expect(reactivated.rows[0].revoked_at).toBeNull()
  })

  it('removes binary content and shares on document deletion while preserving restricted audit logs', async () => {
    const docId = (await pool.query(
      `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
       VALUES ($1, 'delete-me.png', 'image/png', 4, $2) RETURNING id`,
      [patientOneId, Buffer.from([0x89, 0x50, 0x4e, 0x47])],
    )).rows[0].id

    await pool.query(
      `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
       VALUES ($1, $2, $3)`,
      [docId, appointmentId, patientOneId],
    )

    await expect(pool.query(
      `INSERT INTO document_audit_logs (actor_user_id, actor_role, action, document_id, appointment_id)
       VALUES ($1, 'patient', 'invalid_action', $2, NULL)`,
      [patientOneId, docId],
    )).rejects.toThrow(/document_audit_logs_action_valid/)

    await pool.query(
      `INSERT INTO document_audit_logs (actor_user_id, actor_role, action, document_id, appointment_id)
       VALUES ($1, 'patient', 'upload', $2, NULL),
              ($1, 'patient', 'share', $2, $3),
              ($4, 'doctor', 'download', $2, $3),
              ($1, 'patient', 'revoke', $2, $3),
              ($1, 'patient', 'delete', $2, NULL)`,
      [patientOneId, docId, appointmentId, doctorId],
    )

    await pool.query('DELETE FROM patient_documents WHERE id = $1', [docId])

    const docCount = await pool.query('SELECT count(*)::int AS count FROM patient_documents WHERE id = $1', [docId])
    const shareCount = await pool.query('SELECT count(*)::int AS count FROM appointment_document_shares WHERE document_id = $1', [docId])
    const auditRows = await pool.query('SELECT action, actor_role FROM document_audit_logs WHERE document_id = $1 ORDER BY id', [docId])

    expect(docCount.rows[0].count).toBe(0)
    expect(shareCount.rows[0].count).toBe(0)
    expect(auditRows.rows).toEqual([
      { action: 'upload', actor_role: 'patient' },
      { action: 'share', actor_role: 'patient' },
      { action: 'download', actor_role: 'doctor' },
      { action: 'revoke', actor_role: 'patient' },
      { action: 'delete', actor_role: 'patient' },
    ])
  })
})
