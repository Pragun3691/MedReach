import { z } from 'zod'
import { normalizeIndianMobileNumber } from '../security/contact.js'
import { optionalIndianStateSchema, validateStateDistrictPair } from './location.schemas.js'
import { calendarDateSchema } from './public-doctor.schemas.js'
import { credentialFields } from './verification.schemas.js'

const currentDate = () => new Date().toISOString().slice(0, 10)

const fullNameSchema = z.string().trim().min(2).max(120)
const emailSchema = z.string().trim().email().max(254).transform(value => value.toLowerCase())
const passwordSchema = z.string().min(12).max(128)
const loginPasswordSchema = z.string().min(1).max(128)
const optionalText = maximum => z.string().trim().min(1).max(maximum).optional()

const mobileNumberSchema = z.string().trim().min(10).max(20).transform((value, ctx) => {
  try {
    return normalizeIndianMobileNumber(value)
  } catch {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Enter a valid 10-digit Indian mobile number',
    })
    return z.NEVER
  }
})

const patientProfileSchema = {
  dateOfBirth: calendarDateSchema
    .refine(value => value >= '1900-01-01', 'Date of birth must be on or after 1900-01-01')
    .refine(value => value <= currentDate(), 'Date of birth cannot be in the future')
    .optional(),
  gender: z.enum(['male', 'female', 'non-binary', 'other', 'prefer_not_to_say']).optional(),
  state: optionalIndianStateSchema,
  city: optionalText(100),
  district: optionalText(100),
  bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).optional(),
  allergies: optionalText(4000),
}

export const patientRegistrationSchema = z.object({
  fullName: fullNameSchema,
  email: emailSchema,
  password: passwordSchema,
  mobileNumber: mobileNumberSchema.optional(),
  ...patientProfileSchema,
}).strict().superRefine((value, ctx) => {
  validateStateDistrictPair({ state: value.state, district: value.district, districtField: 'district' }, ctx)
})

export const doctorRegistrationSchema = z.object({
  ...credentialFields,
  fullName: fullNameSchema,
  email: emailSchema,
  password: passwordSchema,
  mobileNumber: mobileNumberSchema.optional(),
  qualification: z.string().trim().min(2).max(500),
  experienceYears: z.number().int().min(0).max(80),
  specializationIds: z.array(z.number().int().positive()).min(1).max(20)
    .refine(values => new Set(values).size === values.length, 'Specializations must be unique'),
  bio: optionalText(4000),
  clinicName: optionalText(160),
  clinicState: optionalIndianStateSchema,
  clinicCity: optionalText(100),
  clinicDistrict: optionalText(100),
  defaultFee: z.number().min(0).max(100000).optional(),
}).strict().superRefine((value, ctx) => {
  validateStateDistrictPair({ state: value.clinicState, district: value.clinicDistrict, districtField: 'clinicDistrict' }, ctx)
})

export const loginSchema = z.object({
  email: emailSchema,
  password: loginPasswordSchema,
}).strict()

export const updateContactSchema = z.object({
  email: emailSchema.optional(),
  mobileNumber: mobileNumberSchema.optional(),
}).strict().refine(
  value => value.email !== undefined || value.mobileNumber !== undefined,
  'Provide email or mobileNumber to update',
)

export const verifyEmailConfirmSchema = z.object({
  token: z.string().trim().regex(/^[a-f0-9]{64}$/, 'Verification token is invalid'),
}).strict()

export const verifyMobileRequestSchema = z.object({
  mobileNumber: mobileNumberSchema.optional(),
}).strict()

export const verifyMobileConfirmSchema = z.object({
  otp: z.string().trim().regex(/^[0-9]{6}$/, 'Enter the 6-digit verification code'),
}).strict()

export const forgotPasswordSchema = z.object({
  email: emailSchema,
}).strict()

export const resetPasswordSchema = z.object({
  token: z.string().trim().regex(/^[a-f0-9]{64}$/, 'Reset token is invalid'),
  password: passwordSchema,
}).strict()

export const googleSignInSchema = z.object({
  credential: z.string().trim().min(1).max(8192),
  role: z.enum(['patient', 'doctor']).default('patient'),
}).strict()

export const googleLinkSchema = z.object({
  credential: z.string().trim().min(1).max(8192),
  currentPassword: loginPasswordSchema,
}).strict()

export const googleOnboardingSchema = z.object({
  fullName: fullNameSchema,
  mobileNumber: mobileNumberSchema,
  dateOfBirth: calendarDateSchema
    .refine(value => value >= '1900-01-01', 'Date of birth must be on or after 1900-01-01')
    .refine(value => value <= currentDate(), 'Date of birth cannot be in the future'),
  gender: z.enum(['male', 'female', 'non-binary', 'other', 'prefer_not_to_say']).optional(),
  state: optionalIndianStateSchema,
  city: optionalText(100),
  district: z.string().trim().min(1).max(100),
}).strict().superRefine((value, ctx) => {
  validateStateDistrictPair({ state: value.state, district: value.district, districtField: 'district' }, ctx)
})

export const doctorGoogleOnboardingSchema = z.object({
  fullName: fullNameSchema,
  mobileNumber: mobileNumberSchema,
  qualification: z.string().trim().min(2).max(500),
  experienceYears: z.number().int().min(0).max(80),
  specializationIds: z.array(z.number().int().positive()).min(1).max(20)
    .refine(values => new Set(values).size === values.length, 'Specializations must be unique'),
  bio: optionalText(4000),
  clinicName: optionalText(160),
  clinicState: optionalIndianStateSchema,
  clinicCity: optionalText(100),
  clinicDistrict: optionalText(100),
  defaultFee: z.number().min(0).max(100000).optional(),
}).strict().superRefine((value, ctx) => {
  validateStateDistrictPair({ state: value.clinicState, district: value.clinicDistrict, districtField: 'clinicDistrict' }, ctx)
})
