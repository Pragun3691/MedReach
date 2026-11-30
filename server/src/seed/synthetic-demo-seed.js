import { specializationSeeds } from './public-discovery-data.js'
import { createSyntheticDemoPdf } from './synthetic-document.js'

const NON_LOGIN_SEED_HASH = '$argon2id$v=19$m=65536,t=3,p=1$ZGV2ZWxvcG1lbnQtc2VlZA$bm90LXVzZWQtZm9yLWxvZ2lu'
const SYNTHETIC_PDF_BYTES = createSyntheticDemoPdf()

const SEED_ADMIN = {
  fullName: 'Dr. Kavita Nair (Demo Admin)',
  email: 'seed.demo.admin@medreach.example.test',
}

const APPROVED_DOCTORS = [
  { fullName: 'Dr. Aditi Sharma', email: 'demo.aditi.sharma@medreach.example.test', qualification: 'MBBS, MD (General Medicine)', experienceYears: 12, bio: 'General physician focused on practical remote care for common illnesses and chronic conditions.', clinicName: 'Aarogya Family Clinic', clinicCity: 'Jaipur', clinicDistrict: 'Jaipur', clinicState: 'Rajasthan', defaultFee: 500, specializations: ['General Medicine'], weekdays: [1, 3, 5], startTime: '09:30', endTime: '11:30' },
  { fullName: 'Dr. Rohan Mehta', email: 'demo.rohan.mehta@medreach.example.test', qualification: 'MBBS, MD (Dermatology)', experienceYears: 9, bio: 'Dermatologist providing consultations for common skin, scalp, and hair concerns.', clinicName: 'SkinWell Clinic', clinicCity: 'Indore', clinicDistrict: 'Indore', clinicState: 'Madhya Pradesh', defaultFee: 650, specializations: ['Dermatology'], weekdays: [2, 4, 6], startTime: '10:00', endTime: '12:00' },
  { fullName: 'Dr. Nandini Rao', email: 'demo.nandini.rao@medreach.example.test', qualification: 'MBBS, MD, DM (Cardiology)', experienceYears: 15, bio: 'Cardiologist supporting follow-up care and risk review for stable heart conditions.', clinicName: 'HeartCare Centre', clinicCity: 'Nagpur', clinicDistrict: 'Nagpur', clinicState: 'Maharashtra', defaultFee: 900, specializations: ['Cardiology', 'General Medicine'], weekdays: [1, 4], startTime: '16:00', endTime: '18:00' },
  { fullName: 'Dr. Arjun Verma', email: 'demo.arjun.verma@medreach.example.test', qualification: 'MBBS, MD (Pediatrics)', experienceYears: 8, bio: 'Pediatrician helping parents with routine child-health questions and follow-ups.', clinicName: 'Little Steps Clinic', clinicCity: 'Lucknow', clinicDistrict: 'Lucknow', clinicState: 'Uttar Pradesh', defaultFee: 550, specializations: ['Pediatrics'], weekdays: [1, 2, 5], startTime: '11:00', endTime: '13:00' },
  { fullName: 'Dr. Meera Iyer', email: 'demo.meera.iyer@medreach.example.test', qualification: 'MBBS, MD (Psychiatry)', experienceYears: 11, bio: 'Psychiatrist offering structured teleconsultations for stress, sleep, and anxiety.', clinicName: 'MindEase Care', clinicCity: 'Chennai', clinicDistrict: 'Chennai', clinicState: 'Tamil Nadu', defaultFee: 800, specializations: ['Psychiatry'], weekdays: [2, 4], startTime: '17:00', endTime: '19:00' },
  { fullName: 'Dr. Priya Deshmukh', email: 'demo.priya.deshmukh@medreach.example.test', qualification: 'MBBS, MS (Obstetrics & Gynecology)', experienceYears: 13, bio: 'Gynecologist supporting women’s preventive health and prenatal follow-up.', clinicName: 'Swasthya Women Clinic', clinicCity: 'Pune', clinicDistrict: 'Pune', clinicState: 'Maharashtra', defaultFee: 700, specializations: ['Gynecology'], weekdays: [1, 3, 6], startTime: '10:00', endTime: '12:00' },
  { fullName: 'Dr. Siddharth Kulkarni', email: 'demo.siddharth.kulkarni@medreach.example.test', qualification: 'MBBS, MD (General Medicine)', experienceYears: 7, bio: 'Primary care physician for fever, respiratory symptoms, and diabetes monitoring.', clinicName: 'Sahyadri Polyclinic', clinicCity: 'Nashik', clinicDistrict: 'Nashik', clinicState: 'Maharashtra', defaultFee: 450, specializations: ['General Medicine'], weekdays: [2, 5], startTime: '09:00', endTime: '11:00' },
  { fullName: 'Dr. Ananya Chatterjee', email: 'demo.ananya.chatterjee@medreach.example.test', qualification: 'MBBS, DDVL (Dermatology)', experienceYears: 6, bio: 'Clinical dermatologist for eczema, acne, and allergy consultations.', clinicName: 'Dermacare Kolkata', clinicCity: 'Kolkata', clinicDistrict: 'Kolkata', clinicState: 'West Bengal', defaultFee: 600, specializations: ['Dermatology'], weekdays: [1, 3], startTime: '15:00', endTime: '17:00' },
  { fullName: 'Dr. Vikramjit Gill', email: 'demo.vikramjit.gill@medreach.example.test', qualification: 'MBBS, MD (Cardiology)', experienceYears: 14, bio: 'Preventive cardiologist focusing on hypertension and lipid management.', clinicName: 'Satluj Heart Clinic', clinicCity: 'Ludhiana', clinicDistrict: 'Ludhiana', clinicState: 'Punjab', defaultFee: 850, specializations: ['Cardiology'], weekdays: [3, 5], startTime: '10:30', endTime: '12:30' },
  { fullName: 'Dr. Sneha Menon', email: 'demo.sneha.menon@medreach.example.test', qualification: 'MBBS, DCH (Pediatrics)', experienceYears: 10, bio: 'Pediatrician guiding childhood nutrition, immunization, and common infections.', clinicName: 'Malabar Child Care', clinicCity: 'Kochi', clinicDistrict: 'Ernakulam', clinicState: 'Kerala', defaultFee: 500, specializations: ['Pediatrics'], weekdays: [2, 4, 6], startTime: '09:30', endTime: '11:30' },
  { fullName: 'Dr. Rajeev Bansal', email: 'demo.rajeev.bansal@medreach.example.test', qualification: 'MBBS, DPM (Psychiatry)', experienceYears: 16, bio: 'Senior psychiatrist providing follow-up medication reviews and sleep counseling.', clinicName: 'CalmHorizon Clinic', clinicCity: 'Chandigarh', clinicDistrict: 'Chandigarh', clinicState: 'Chandigarh', defaultFee: 950, specializations: ['Psychiatry'], weekdays: [1, 5], startTime: '18:00', endTime: '20:00' },
  { fullName: 'Dr. Farah Siddiqui', email: 'demo.farah.siddiqui@medreach.example.test', qualification: 'MBBS, DGO (Gynecology)', experienceYears: 9, bio: 'Gynecologist advising on PCOS, menstrual health, and routine wellness.', clinicName: 'Noor Care Clinic', clinicCity: 'Hyderabad', clinicDistrict: 'Hyderabad', clinicState: 'Telangana', defaultFee: 650, specializations: ['Gynecology'], weekdays: [2, 6], startTime: '14:00', endTime: '16:00' },
  { fullName: 'Dr. Harish Chandra', email: 'demo.harish.chandra@medreach.example.test', qualification: 'MBBS, MD (General Medicine)', experienceYears: 18, bio: 'Community general physician offering zero-fee rural outreach slots.', clinicName: 'JanSeva TeleClinic', clinicCity: 'Patna', clinicDistrict: 'Patna', clinicState: 'Bihar', defaultFee: 0, specializations: ['General Medicine'], weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '10:30' },
  { fullName: 'Dr. Deepika Joshi', email: 'demo.deepika.joshi@medreach.example.test', qualification: 'MBBS, MD (Dermatology)', experienceYears: 8, bio: 'Dermatologist helping with seasonal skin infections and scalp care.', clinicName: 'Himalaya Skin Clinic', clinicCity: 'Dehradun', clinicDistrict: 'Dehradun', clinicState: 'Uttarakhand', defaultFee: 550, specializations: ['Dermatology'], weekdays: [3, 6], startTime: '11:00', endTime: '13:00' },
]

const PENDING_DOCTORS = [
  { fullName: 'Dr. Karan Malhotra', email: 'demo.pending.karan@medreach.example.test', qualification: 'MBBS, MD (General Medicine)', experienceYears: 5, bio: 'Awaiting credential verification.', clinicName: 'Metro Health Desk', clinicCity: 'Gurugram', clinicDistrict: 'Gurugram', clinicState: 'Haryana', defaultFee: 450, specializations: ['General Medicine'], regNo: 'SYNTH-HMC-2026-101', authority: 'Haryana Medical Council', withDocs: true },
  { fullName: 'Dr. Pooja Nambiar', email: 'demo.pending.pooja@medreach.example.test', qualification: 'MBBS, MD (Pediatrics)', experienceYears: 7, bio: 'Pediatrician awaiting admin review.', clinicName: 'Kaveri Child Care', clinicCity: 'Bengaluru', clinicDistrict: 'Bengaluru Urban', clinicState: 'Karnataka', defaultFee: 600, specializations: ['Pediatrics'], regNo: 'SYNTH-KMC-2026-102', authority: 'Karnataka Medical Council', withDocs: true },
  { fullName: 'Dr. Vivek Tiwari', email: 'demo.pending.vivek@medreach.example.test', qualification: 'MBBS, MD (Cardiology)', experienceYears: 10, bio: 'Cardiologist pending credential check.', clinicName: 'Gomti Heart Care', clinicCity: 'Varanasi', clinicDistrict: 'Varanasi', clinicState: 'Uttar Pradesh', defaultFee: 850, specializations: ['Cardiology'], regNo: 'SYNTH-UPMC-2026-103', authority: 'Uttar Pradesh Medical Council', withDocs: true },
]

const REJECTED_DOCTORS = [
  { fullName: 'Dr. Mohit Saxena', email: 'demo.rejected.mohit@medreach.example.test', qualification: 'MBBS', experienceYears: 4, bio: 'Application rejected in synthetic demo data.', clinicName: 'Demo Clinic West', clinicCity: 'Bhopal', clinicDistrict: 'Bhopal', clinicState: 'Madhya Pradesh', defaultFee: 400, specializations: ['General Medicine'], regNo: 'SYNTH-MPMC-2026-201', authority: 'Madhya Pradesh Medical Council', rejectionReason: 'Synthetic demo rejection: registration certificate scan was illegible.' },
  { fullName: 'Dr. Ritika Kapoor', email: 'demo.rejected.ritika@medreach.example.test', qualification: 'MBBS, DDVL', experienceYears: 6, bio: 'Application rejected pending updated degree copy.', clinicName: 'Demo Skin Desk', clinicCity: 'Amritsar', clinicDistrict: 'Amritsar', clinicState: 'Punjab', defaultFee: 500, specializations: ['Dermatology'], regNo: 'SYNTH-PMC-2026-202', authority: 'Punjab Medical Council', rejectionReason: 'Synthetic demo rejection: specialization certificate did not match council record.' },
]

const INCOMPLETE_DOCTORS = [
  { fullName: 'Dr. Tarun Bhatia', email: 'demo.incomplete.tarun@medreach.example.test', qualification: 'MBBS', experienceYears: 3, bio: 'Synthetic incomplete credential profile.', clinicName: 'Sunrise Clinic', clinicCity: 'Surat', clinicDistrict: 'Surat', clinicState: 'Gujarat', defaultFee: 400, specializations: ['General Medicine'], regNo: 'SYNTH-GMC-2026-301', authority: 'Gujarat Medical Council' },
  { fullName: 'Dr. Shalini Sen', email: 'demo.incomplete.shalini@medreach.example.test', qualification: 'MBBS, DGO', experienceYears: 5, bio: 'Synthetic doctor missing uploaded certificates.', clinicName: 'CarePoint Clinic', clinicCity: 'Ranchi', clinicDistrict: 'Ranchi', clinicState: 'Jharkhand', defaultFee: 500, specializations: ['Gynecology'], regNo: 'SYNTH-JMC-2026-302', authority: 'Jharkhand Medical Council' },
]

const SYNTHETIC_PATIENTS = [
  { fullName: 'Aarav Demo Patient', email: 'patient.demo.1@medreach.example.test', dob: '1992-04-15', gender: 'male', city: 'Jaipur', district: 'Jaipur', state: 'Rajasthan', bloodGroup: 'B+', allergies: 'None reported' },
  { fullName: 'Diya Demo Patient', email: 'patient.demo.2@medreach.example.test', dob: '1996-09-22', gender: 'female', city: 'Pune', district: 'Pune', state: 'Maharashtra', bloodGroup: 'O+', allergies: 'Penicillin' },
  { fullName: 'Kabir Demo Patient', email: 'patient.demo.3@medreach.example.test', dob: '1985-01-10', gender: 'male', city: 'Lucknow', district: 'Lucknow', state: 'Uttar Pradesh', bloodGroup: 'A+', allergies: 'Dust' },
  { fullName: 'Neha Demo Patient', email: 'patient.demo.4@medreach.example.test', dob: '1990-11-05', gender: 'female', city: 'Kochi', district: 'Ernakulam', state: 'Kerala', bloodGroup: 'AB+', allergies: 'None reported' },
  { fullName: 'Rishi Demo Patient', email: 'patient.demo.5@medreach.example.test', dob: '2000-07-19', gender: 'male', city: 'Patna', district: 'Patna', state: 'Bihar', bloodGroup: 'O-', allergies: 'Sulfa drugs' },
]

function getIndiaDateParts(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]))
  const d = new Date(Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day)))
  d.setUTCDate(d.getUTCDate() + offsetDays)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return { isoDate: `${y}-${m}-${day}`, weekdayIso: d.getUTCDay() === 0 ? 7 : d.getUTCDay() }
}

function build30MinSlots(startAt, endAt) {
  const slots = []
  for (let ms = startAt.getTime(); ms + 30 * 60 * 1000 <= endAt.getTime(); ms += 30 * 60 * 1000) {
    slots.push({ startAt: new Date(ms), endAt: new Date(ms + 30 * 60 * 1000) })
  }
  return slots
}

async function upsertUser(client, { fullName, email, role, isEnabled = true }) {
  const existing = await client.query('SELECT id, full_name, role, password_hash FROM users WHERE email = $1', [email])
  if (existing.rowCount > 0) {
    const user = existing.rows[0]
    if (user.role !== role || user.full_name !== fullName || user.password_hash !== NON_LOGIN_SEED_HASH) {
      throw new Error('Synthetic seed identity collision; existing user preserved. Use dedicated evaluation provisioning for interactive accounts.')
    }
    return { id: Number(existing.rows[0].id), created: false }
  }
  const inserted = await client.query(
    `INSERT INTO users (full_name, email, password_hash, role, is_enabled, email_verified_at)
     VALUES ($1, $2, $3, $4, $5, current_timestamp)
     RETURNING id`,
    [fullName, email, NON_LOGIN_SEED_HASH, role, isEnabled],
  )
  return { id: Number(inserted.rows[0].id), created: true }
}

async function ensureCredentialDoc(client, doctorId, documentType, filename) {
  const exists = await client.query(
    'SELECT 1 FROM doctor_credential_documents WHERE doctor_id = $1 AND document_type = $2',
    [doctorId, documentType],
  )
  if (exists.rowCount > 0) return false
  await client.query(
    `INSERT INTO doctor_credential_documents (doctor_id, document_type, filename, mime_type, byte_size, content)
     VALUES ($1, $2, $3, 'application/pdf', $4, $5)`,
    [doctorId, documentType, filename, SYNTHETIC_PDF_BYTES.length, SYNTHETIC_PDF_BYTES],
  )
  return true
}

async function upsertDoctor(client, doctor, specializationIds, adminId, { status, regNo, authority, rejectionReason = null, withDocs = true }) {
  const { id: doctorId, created } = await upsertUser(client, {
    fullName: doctor.fullName,
    email: doctor.email,
    role: 'doctor',
    isEnabled: true,
  })

  await client.query(
    `INSERT INTO doctor_profiles (user_id, qualification, experience_years, bio, clinic_name, clinic_city, clinic_district, clinic_state, default_fee)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (user_id) DO NOTHING`,
    [
      doctorId,
      doctor.qualification,
      doctor.experienceYears,
      doctor.bio,
      doctor.clinicName,
      doctor.clinicCity,
      doctor.clinicDistrict,
      doctor.clinicState,
      doctor.defaultFee,
    ],
  )

  for (const specName of doctor.specializations) {
    const specId = specializationIds.get(specName)
    if (specId) {
      await client.query(
        'INSERT INTO doctor_specializations (doctor_id, specialization_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [doctorId, specId],
      )
    }
  }

  const verExisting = await client.query('SELECT id FROM doctor_verifications WHERE doctor_id = $1', [doctorId])
  if (verExisting.rowCount === 0 && !withDocs) {
    await client.query("INSERT INTO doctor_verifications(doctor_id,status,registration_number,issuing_authority,submitted_at) VALUES($1,'missing_credentials',NULL,NULL,NULL)", [doctorId])
  }
  if (verExisting.rowCount === 0 && withDocs) {
    const verInserted = await client.query(
      `INSERT INTO doctor_verifications (
         doctor_id, registration_number, issuing_authority, status, rejection_reason,
         submitted_at, reviewed_by_user_id, reviewed_at, version
       ) VALUES ($1, $2, $3, $4, $5, current_timestamp, $6, $7, 1)
       RETURNING id`,
      [
        doctorId,
        regNo,
        authority,
        status,
        rejectionReason,
        status === 'pending' ? null : adminId,
        status === 'pending' ? null : new Date(),
      ],
    )
    if (status === 'approved' || status === 'rejected') {
      await client.query(
        `INSERT INTO doctor_verification_reviews (
           verification_id, submission_version, decision, registration_number, issuing_authority, reason, reviewed_by_user_id
         ) VALUES ($1, 1, $2, $3, $4, $5, $6)`,
        [verInserted.rows[0].id, status, regNo, authority, rejectionReason, adminId],
      )
    }
  }

  if (withDocs) {
    await ensureCredentialDoc(client, doctorId, 'registration_certificate', `SYNTHETIC-REG-${doctorId}.pdf`)
    await ensureCredentialDoc(client, doctorId, 'degree_certificate', `SYNTHETIC-DEGREE-${doctorId}.pdf`)
    if (doctor.specializations.length) await ensureCredentialDoc(client, doctorId, 'specialization_certificate', `SYNTHETIC-SPECIALIZATION-${doctorId}.pdf`)
  }

  return { doctorId, created }
}

export async function runSyntheticDemoSeed(pool, { dryRun = false } = {}) {
  const client = await pool.connect()
  const summary = {
    dryRun,
    specializationsEnsured: 0,
    approvedDoctorsCreated: 0,
    pendingDoctorsCreated: 0,
    rejectedDoctorsCreated: 0,
    incompleteDoctorsCreated: 0,
    patientsCreated: 0,
    availabilityRulesCreated: 0,
    availabilityBlocksCreated: 0,
    slotsCreated: 0,
    appointmentsCreated: 0,
    consultationsCreated: 0,
    patientDocumentsCreated: 0,
  }

  try {
    await client.query('BEGIN')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('medreach-synthetic-demo-v1'))")

    const { id: adminId } = await upsertUser(client, { ...SEED_ADMIN, role: 'admin' })

    const specializationIds = new Map()
    for (const spec of specializationSeeds) {
      const res = await client.query(
        `INSERT INTO specializations (name) VALUES ($1)
         ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [spec.name],
      )
      const specId = Number(res.rows[0].id)
      specializationIds.set(spec.name, specId)
      summary.specializationsEnsured += 1

      for (const term of spec.terms) {
        await client.query(
          'INSERT INTO specialization_search_terms (specialization_id, term) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [specId, term],
        )
      }
    }

    const startDay = getIndiaDateParts(1).isoDate
    const endDay = getIndiaDateParts(30).isoDate
    let freeDoctorId = null

    for (let i = 0; i < APPROVED_DOCTORS.length; i += 1) {
      const doc = APPROVED_DOCTORS[i]
      const { doctorId, created } = await upsertDoctor(client, doc, specializationIds, adminId, {
        status: 'approved',
        regNo: `SYNTH-APP-2026-${100 + i}`,
        authority: 'National Medical Commission (Demo)',
        withDocs: true,
      })
      if (created) summary.approvedDoctorsCreated += 1
      if (doc.defaultFee === 0) freeDoctorId = doctorId

      const existingRule = await client.query(
        "SELECT id FROM recurring_availability_rules WHERE doctor_id = $1 AND (ends_on IS NULL OR ends_on >= current_date) LIMIT 1",
        [doctorId],
      )
      let ruleId
      if (existingRule.rowCount === 0) {
        const ruleRes = await client.query(
          `INSERT INTO recurring_availability_rules (
             doctor_id, weekdays, start_time, end_time, starts_on, ends_on, effective_fee, status, materialized_through
           ) VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, 'active', $6::date)
           RETURNING id`,
          [doctorId, doc.weekdays, doc.startTime, doc.endTime, startDay, endDay, doc.defaultFee],
        )
        ruleId = Number(ruleRes.rows[0].id)
        summary.availabilityRulesCreated += 1

        for (let offset = 1; offset <= 30; offset += 1) {
          const { isoDate, weekdayIso } = getIndiaDateParts(offset)
          if (!doc.weekdays.includes(weekdayIso)) continue
          const startAt = new Date(`${isoDate}T${doc.startTime}:00+05:30`)
          const endAt = new Date(`${isoDate}T${doc.endTime}:00+05:30`)

          const blockRes = await client.query(
            `INSERT INTO availability_blocks (doctor_id, start_at, end_at, effective_fee, recurring_rule_id)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [doctorId, startAt, endAt, doc.defaultFee, ruleId],
          )
          summary.availabilityBlocksCreated += 1

          for (const slot of build30MinSlots(startAt, endAt)) {
            await client.query(
              'INSERT INTO slots (availability_block_id, start_at, end_at) VALUES ($1, $2, $3)',
              [blockRes.rows[0].id, slot.startAt, slot.endAt],
            )
            summary.slotsCreated += 1
          }
        }
      }
    }

    for (const doc of PENDING_DOCTORS) {
      const { created } = await upsertDoctor(client, doc, specializationIds, adminId, {
        status: 'pending',
        regNo: doc.regNo,
        authority: doc.authority,
        withDocs: doc.withDocs,
      })
      if (created) summary.pendingDoctorsCreated += 1
    }

    for (const doc of REJECTED_DOCTORS) {
      const { created } = await upsertDoctor(client, doc, specializationIds, adminId, {
        status: 'rejected',
        regNo: doc.regNo,
        authority: doc.authority,
        rejectionReason: doc.rejectionReason,
        withDocs: true,
      })
      if (created) summary.rejectedDoctorsCreated += 1
    }

    for (const doc of INCOMPLETE_DOCTORS) {
      const { created } = await upsertDoctor(client, doc, specializationIds, adminId, {
        status: 'pending',
        regNo: doc.regNo,
        authority: doc.authority,
        withDocs: false,
      })
      if (created) summary.incompleteDoctorsCreated += 1
    }

    const patientIds = []
    for (const patient of SYNTHETIC_PATIENTS) {
      const { id: patientId, created } = await upsertUser(client, {
        fullName: patient.fullName,
        email: patient.email,
        role: 'patient',
      })
      if (created) summary.patientsCreated += 1
      patientIds.push(patientId)

      await client.query(
        `INSERT INTO patient_profiles (user_id, date_of_birth, gender, city, district, state, blood_group, allergies)
         VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (user_id) DO NOTHING`,
        [patientId, patient.dob, patient.gender, patient.city, patient.district, patient.state, patient.bloodGroup, patient.allergies],
      )
    }

    // Synthetic clinical records (free slot only — never fabricate payment or Razorpay rows)
    const primaryPatientId = patientIds[0]
    if (primaryPatientId && freeDoctorId) {
      const existingDoc = await client.query(
        'SELECT id FROM patient_documents WHERE patient_id = $1 AND filename = $2',
        [primaryPatientId, 'SYNTHETIC-DEMO-LAB-REPORT.pdf'],
      )
      let docId
      if (existingDoc.rowCount === 0) {
        const docRes = await client.query(
          `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
           VALUES ($1, 'SYNTHETIC-DEMO-LAB-REPORT.pdf', 'application/pdf', $2, $3)
           RETURNING id`,
          [primaryPatientId, SYNTHETIC_PDF_BYTES.length, SYNTHETIC_PDF_BYTES],
        )
        docId = Number(docRes.rows[0].id)
        summary.patientDocumentsCreated += 1
      } else {
        docId = Number(existingDoc.rows[0].id)
      }

      const existingAppt = await client.query(
        'SELECT id FROM appointments WHERE patient_id = $1 LIMIT 1',
        [primaryPatientId],
      )
      if (existingAppt.rowCount === 0) {
        const freeSlotRes = await client.query(
          `SELECT s.id FROM slots s
           JOIN availability_blocks ab ON ab.id = s.availability_block_id
           WHERE ab.doctor_id = $1 AND s.is_active = TRUE
           ORDER BY s.start_at ASC LIMIT 2`,
          [freeDoctorId],
        )
        if (freeSlotRes.rowCount >= 1) {
          const bookedAppt = await client.query(
            `INSERT INTO appointments (patient_id, slot_id, status, fee_snapshot)
             VALUES ($1, $2, 'booked', 0) RETURNING id`,
            [primaryPatientId, freeSlotRes.rows[0].id],
          )
          summary.appointmentsCreated += 1
          await client.query(
            `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
             VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
            [docId, bookedAppt.rows[0].id, primaryPatientId],
          )
        }
        if (freeSlotRes.rowCount >= 2) {
          const pastDay = getIndiaDateParts(-1).isoDate
          const pastStart = new Date(`${pastDay}T10:00:00+05:30`)
          const pastEnd = new Date(`${pastDay}T10:30:00+05:30`)
          const pastBlock = await client.query('INSERT INTO availability_blocks(doctor_id,start_at,end_at,effective_fee) VALUES($1,$2,$3,0) RETURNING id', [freeDoctorId, pastStart, pastEnd])
          const pastSlot = await client.query('INSERT INTO slots(availability_block_id,start_at,end_at) VALUES($1,$2,$3) RETURNING id', [pastBlock.rows[0].id, pastStart, pastEnd])
          summary.availabilityBlocksCreated += 1
          summary.slotsCreated += 1
          const completedAppt = await client.query(
            `INSERT INTO appointments (patient_id, slot_id, status, fee_snapshot)
             VALUES ($1, $2, 'completed', 0) RETURNING id`,
            [primaryPatientId, pastSlot.rows[0].id],
          )
          summary.appointmentsCreated += 1
          const consultRes = await client.query(
            `INSERT INTO consultations (appointment_id, started_at, finished_at, notes, follow_up_interval, follow_up_unit)
             VALUES ($1, $2, $3, 'Synthetic demo clinical consultation note. Not medical advice.', 7, 'days')
             RETURNING id`,
            [completedAppt.rows[0].id, pastStart, pastEnd],
          )
          summary.consultationsCreated += 1
          await client.query(
            `INSERT INTO consultation_prescription_items (consultation_id, position, medicine_name, dosage, frequency, duration, instructions)
             VALUES ($1, 1, 'Paracetamol 500mg (Demo)', '1 tablet', 'Twice daily after food', '3 days', 'Synthetic demonstration prescription only.')`,
            [consultRes.rows[0].id],
          )
        }
      }
    }

    if (dryRun) {
      await client.query('ROLLBACK')
    } else {
      await client.query('COMMIT')
    }
    return summary
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}
