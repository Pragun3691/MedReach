export function safeInternalReturnTo(value, fallback = '/') {
  if (typeof value !== 'string') return fallback
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback
  if (/\p{Cc}/u.test(value)) return fallback

  return value
}

export function roleDefaultDestination(role) {
  if (role === 'admin') return '/admin/doctor-verifications'
  if (role === 'doctor') return '/doctor/appointments'
  return '/'
}

export function isReturnToAllowedForRole(path, role) {
  if (!role || !path || path === '/') return true
  const pathname = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'

  if (pathname.startsWith('/admin')) {
    return role === 'admin'
  }
  if (pathname.startsWith('/doctor/')) {
    return role === 'doctor'
  }
  if (pathname === '/profile' || pathname === '/appointments') {
    return role === 'patient'
  }
  if (/^\/doctors\/\d+$/.test(pathname) && path.includes('slot=')) {
    return role === 'patient'
  }
  return true
}

export function roleAwareReturnTo(value, role) {
  const fallback = roleDefaultDestination(role)
  const safe = safeInternalReturnTo(value, fallback)
  if (role === 'admin' && safe === '/') {
    return fallback
  }
  if (!isReturnToAllowedForRole(safe, role)) {
    return fallback
  }
  return safe
}
