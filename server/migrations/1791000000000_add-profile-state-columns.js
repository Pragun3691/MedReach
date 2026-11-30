export const shorthands = undefined

export function up(pgm) {
  pgm.addColumns('patient_profiles', {
    state: { type: 'text', notNull: false },
  })

  pgm.addColumns('doctor_profiles', {
    clinic_state: { type: 'text', notNull: false },
  })
}
