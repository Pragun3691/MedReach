// Reserved non-interactive Health Hub seed identities, distinct from bookable demo Doctors.
export const HEALTH_HUB_AUTHOR_EMAIL = 'demo.healthhub.doctor@medreach.example.test'
const nonLoginEmails = new Set([HEALTH_HUB_AUTHOR_EMAIL, 'demo.healthhub.admin@medreach.example.test'])
export const isNonLoginDemoAccount = email => typeof email === 'string' && nonLoginEmails.has(email.trim().toLowerCase())
