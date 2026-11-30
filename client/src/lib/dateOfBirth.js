export function daysInCalendarMonth(year, month) {
  const y = Number(year)
  const m = Number(month)
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return 31
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function isValidCalendarDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
  )
}

export function validateDateOfBirthValue(value, { incomplete = false, today = new Date().toISOString().slice(0, 10), t }) {
  if (incomplete) return t('accountProfile.dobIncomplete')
  if (!value) return undefined
  if (!isValidCalendarDateString(value)) return t('accountProfile.invalidDob')
  if (value < '1900-01-01' || value > today) return t('accountProfile.invalidDob')
  return undefined
}
