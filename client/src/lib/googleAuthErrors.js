export function mapGoogleAuthError(error, t) {
  switch (error?.code) {
    case 'ACCOUNT_LINKING_REQUIRED':
      return t('googleAuth.linkingRequired')
    case 'ACCOUNT_DISABLED':
      return t('auth.disabled')
    case 'GOOGLE_ROLE_NOT_ALLOWED':
      return t('googleAuth.patientOnly')
    case 'GOOGLE_AUTH_UNAVAILABLE':
      return t('googleAuth.unavailable')
    case 'GOOGLE_TOKEN_INVALID':
    case 'GOOGLE_EMAIL_UNVERIFIED':
    case 'GOOGLE_NONCE_INVALID':
      return t('googleAuth.tokenInvalid')
    case 'GOOGLE_IDENTITY_IN_USE':
      return t('googleAuth.identityInUse')
    case 'GOOGLE_ALREADY_LINKED':
      return t('googleAuth.alreadyLinked')
    case 'INVALID_CREDENTIALS':
      return t('googleAuth.wrongPassword')
    default:
      return error?.message || t('auth.signInError')
  }
}
