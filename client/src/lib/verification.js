export const verificationLabels = {
  missing_credentials: 'Missing credentials', pending: 'Pending review', approved: 'Approved', rejected: 'Rejected',
}

export function verificationStatusLabel(status, t) {
  if (!t) return verificationLabels[status] ?? status
  if (status === 'approved') return t('doctorVerification.statusApproved')
  if (status === 'pending') return t('doctorVerification.statusPending')
  if (status === 'rejected') return t('doctorVerification.statusRejected')
  return t('doctorVerification.statusMissing')
}

export function validateCredentials(values, t) {
  const errors = {}
  for (const [key, label, max, i18nKey] of [
    ['registrationNumber', 'medical registration number', 100, 'doctorVerification.regNumberInvalid'],
    ['issuingAuthority', 'issuing authority', 160, 'doctorVerification.authorityInvalid'],
  ]) {
    const text = values[key]?.trim() ?? ''
    if (text.length < 2 || text.length > max || /\p{Cc}/u.test(text)) {
      errors[key] = t ? t(i18nKey) : `Enter your ${label} (2 to ${max} characters, without control characters).`
    }
  }
  return errors
}

export function verificationDate(value, locale = 'en-IN', t) {
  return value
    ? `${new Date(value).toLocaleString(locale, { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`
    : (t ? t('doctorVerification.notSubmitted') : 'Not submitted')
}
