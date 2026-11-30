import { z } from 'zod'
import { nullableIndianStateSchema, validateStateDistrictPair } from './location.schemas.js'
import { calendarDateSchema } from './public-doctor.schemas.js'

const currentDate = () => new Date().toISOString().slice(0, 10)
const nullableOptionalText = maximum => z.string().trim().min(1).max(maximum).nullable().optional()

export const updatePatientProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  dateOfBirth: calendarDateSchema
    .refine(value => value >= '1900-01-01', 'Date of birth must be on or after 1900-01-01')
    .refine(value => value <= currentDate(), 'Date of birth cannot be in the future')
    .nullable()
    .optional(),
  gender: z.enum(['male', 'female', 'non-binary', 'other', 'prefer_not_to_say']).nullable().optional(),
  state: nullableIndianStateSchema,
  city: nullableOptionalText(100),
  district: nullableOptionalText(100),
  bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).nullable().optional(),
  allergies: nullableOptionalText(4000),
}).strict().refine(
  value => Object.keys(value).length > 0,
  'At least one profile field is required',
).superRefine((value, ctx) => {
  validateStateDistrictPair({ state: value.state, district: value.district, districtField: 'district' }, ctx)
})

export const updateDoctorProfileSchema = z.object({
  bio: nullableOptionalText(4000),
  clinicName: nullableOptionalText(160),
  clinicState: nullableIndianStateSchema,
  clinicCity: nullableOptionalText(100),
  clinicDistrict: nullableOptionalText(100),
  defaultFee: z.number().min(0).max(100000).nullable().optional(),
}).strict().refine(
  value => Object.keys(value).length > 0,
  'At least one profile field is required',
).superRefine((value, ctx) => {
  validateStateDistrictPair({ state: value.clinicState, district: value.clinicDistrict, districtField: 'clinicDistrict' }, ctx)
})
