import { hashPassword } from '../security/password.js'
import { createSyntheticDemoPdf } from './synthetic-document.js'
import { provisioningConfig, verifyProvisioningTarget, verifyProvisioningBackup } from './provisioning-target.js'
import { withProvisioningTransaction } from './coordinated-demo.js'

const accounts = [
  { role: 'admin', email: 'evaluation.admin@medreach.example.test', name: 'MedReach Evaluation Admin (Fictional)' },
  { role: 'patient', email: 'evaluation.patient@medreach.example.test', name: 'MedReach Evaluation Patient (Fictional)' },
  { role: 'doctor', email: 'evaluation.doctor@medreach.example.test', name: 'MedReach Evaluation Doctor (Fictional)' },
]

export function validateEvaluationPasswords(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).sort().join(',') !== 'admin,doctor,patient') throw new Error('Supply exactly three role passwords through secure stdin.')
  for (const { role } of accounts) if (typeof input[role] !== 'string' || input[role].length < 12 || input[role].length > 128 || !input[role].trim()) throw new Error('Each evaluation password must contain 12–128 characters.')
  if (new Set(Object.values(input)).size !== 3) throw new Error('Use a distinct password for each evaluation role.')
}

export async function provisionEvaluationAccounts(pool, manifest, environment, input, { authorized = false } = {}) {
  validateEvaluationPasswords(input)
  provisioningConfig(manifest, environment, { authorized })
  await verifyProvisioningTarget(pool, manifest)
  await verifyProvisioningBackup(manifest)
  return withProvisioningTransaction(pool, async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('medreach-evaluation-accounts-v1'))")
    const result = [], ids = {}
    for (const account of accounts) {
      const existing = (await client.query('SELECT id,role,full_name,is_enabled FROM users WHERE email=$1 FOR UPDATE', [account.email])).rows[0]
      if (existing) {
        if (existing.role !== account.role || existing.full_name !== account.name || !existing.is_enabled) throw new Error('Evaluation identity collision; existing account preserved.')
        if (account.role === 'doctor' && !(await client.query("SELECT 1 FROM doctor_verifications WHERE doctor_id=$1 AND status='approved' AND registration_number='SYNTH-EVAL-DOCTOR-001'", [existing.id])).rowCount) throw new Error('Existing evaluation Doctor does not match approved fixture; preserved.')
        ids[account.role] = existing.id
        result.push({ role: account.role, email: account.email, action: 'preserved; password unchanged' })
        continue
      }
      const passwordHash = await hashPassword(input[account.role])
      const user = (await client.query(`INSERT INTO users(full_name,email,password_hash,role,email_verified_at)
        VALUES($1,$2,$3,$4,current_timestamp) RETURNING id`, [account.name, account.email, passwordHash, account.role])).rows[0]
      ids[account.role] = user.id
      if (account.role === 'patient') await client.query('INSERT INTO patient_profiles(user_id) VALUES($1)', [user.id])
      if (account.role === 'doctor') {
        const specialization = (await client.query("SELECT id FROM specializations WHERE name='General Medicine'")).rows[0]
        if (!specialization) throw new Error('Provision the coordinated demonstration data first.')
        await client.query(`INSERT INTO doctor_profiles(user_id,qualification,experience_years,bio,clinic_name,clinic_city,clinic_district,clinic_state,default_fee)
          VALUES($1,'Synthetic evaluation qualification',0,'Fictional evaluation Doctor. No real clinical advice.','Fictional Evaluation Clinic','Jaipur','Jaipur','Rajasthan',0)`, [user.id])
        await client.query('INSERT INTO doctor_specializations(doctor_id,specialization_id) VALUES($1,$2)', [user.id, specialization.id])
        const verification = (await client.query(`INSERT INTO doctor_verifications(doctor_id,registration_number,issuing_authority,status,submitted_at,reviewed_by_user_id,reviewed_at,version)
          VALUES($1,'SYNTH-EVAL-DOCTOR-001','Fictional demonstration; not a licensing authority','approved',current_timestamp,$2,current_timestamp,1) RETURNING id`, [user.id, ids.admin])).rows[0]
        await client.query(`INSERT INTO doctor_verification_reviews(verification_id,submission_version,decision,registration_number,issuing_authority,reviewed_by_user_id)
          VALUES($1,1,'approved','SYNTH-EVAL-DOCTOR-001','Fictional demonstration; not a licensing authority',$2)`, [verification.id, ids.admin])
        const pdf = createSyntheticDemoPdf()
        for (const type of ['registration_certificate', 'degree_certificate', 'specialization_certificate']) await client.query(`INSERT INTO doctor_credential_documents(doctor_id,document_type,filename,mime_type,byte_size,content)
          VALUES($1,$2,$3,'application/pdf',$4,$5)`, [user.id, type, `SYNTHETIC-EVALUATION-${type}.pdf`, pdf.length, pdf])
        const block = (await client.query(`INSERT INTO availability_blocks(doctor_id,start_at,end_at,effective_fee)
          VALUES($1,((current_timestamp AT TIME ZONE 'Asia/Kolkata')::date+1+time '10:00') AT TIME ZONE 'Asia/Kolkata',((current_timestamp AT TIME ZONE 'Asia/Kolkata')::date+1+time '11:00') AT TIME ZONE 'Asia/Kolkata',0) RETURNING id,start_at,end_at`, [user.id])).rows[0]
        await client.query(`INSERT INTO slots(availability_block_id,start_at,end_at) VALUES($1,$2,$2::timestamptz+interval '30 minutes'),($1,$2::timestamptz+interval '30 minutes',$3)`, [block.id, block.start_at, block.end_at])
      }
      result.push({ role: account.role, email: account.email, action: 'created' })
    }
    return { accounts: result, note: 'Three dedicated evaluation accounts provisioned. Existing users, seed identities and passwords were preserved. Distribute Admin access privately.' }
  })
}
