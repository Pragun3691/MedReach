import { createRequire } from 'node:module'
import { z } from 'zod'

const require = createRequire(import.meta.url)
const INDIAN_LOCATIONS = require('../data/indianLocations.json')

const stateMap = new Map(
  INDIAN_LOCATIONS.map(entry => [
    entry.state.toLowerCase(),
    {
      state: entry.state,
      districts: new Map(entry.districts.map(d => [d.toLowerCase(), d])),
    },
  ]),
)

export function canonicalizeIndianState(value) {
  if (typeof value !== 'string') return null
  const entry = stateMap.get(value.trim().toLowerCase())
  return entry ? entry.state : null
}

export function isDistrictInIndianState(stateName, districtName) {
  const stateEntry = stateMap.get(String(stateName || '').trim().toLowerCase())
  if (!stateEntry) return false
  return stateEntry.districts.has(String(districtName || '').trim().toLowerCase())
}

export const optionalIndianStateSchema = z.string().trim().min(1).max(100).transform((value, ctx) => {
  const canonical = canonicalizeIndianState(value)
  if (!canonical) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Select a valid Indian State or Union Territory',
    })
    return z.NEVER
  }
  return canonical
}).optional()

export const nullableIndianStateSchema = z.union([
  z.null(),
  z.string().trim().min(1).max(100).transform((value, ctx) => {
    const canonical = canonicalizeIndianState(value)
    if (!canonical) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select a valid Indian State or Union Territory',
      })
      return z.NEVER
    }
    return canonical
  }),
]).optional()

export function validateStateDistrictPair({ state, district, districtField }, ctx) {
  if (!state || !district) return
  if (!isDistrictInIndianState(state, district)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [districtField],
      message: `Select a valid district in ${state}`,
    })
  }
}
