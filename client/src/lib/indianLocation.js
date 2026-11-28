import { INDIAN_STATES_AND_DISTRICTS } from '../data/indianLocations.js'

export function getDistrictsForState(stateName) {
  if (!stateName) return []
  const match = INDIAN_STATES_AND_DISTRICTS.find(item => item.state === stateName)
  return match ? match.districts : []
}

export function findStateForDistrict(districtName) {
  const normalized = String(districtName || '').trim().toLowerCase()
  if (!normalized) return ''
  const matches = INDIAN_STATES_AND_DISTRICTS.filter(item =>
    item.districts.some(district => district.toLowerCase() === normalized),
  )
  return matches.length === 1 ? matches[0].state : ''
}
