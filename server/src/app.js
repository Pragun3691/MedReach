import express from 'express'
import { medicinePaymentService } from './services/medicine-payment.service.js'
import { createMedicinePaymentRouter } from './routes/medicine-payment.routes.js'
import { articleParserErrorHandler } from './middleware/article-parser-error.js'
import { createAuthenticationMiddleware } from './middleware/authenticate.js'
import { errorHandler } from './middleware/error-handler.js'
import { createFrontendRouter } from './middleware/frontend.js'
import { notFoundHandler } from './middleware/not-found.js'
import { createAuthRouter } from './routes/auth.routes.js'
import { createDoctorAvailabilityRouter } from './routes/availability.routes.js'
import {
  createAppointmentRouter,
  createDoctorAppointmentRouter,
} from './routes/appointment.routes.js'
import { createAppointmentDocumentRouter, createDocumentRouter } from './routes/document.routes.js'
import { createAdminCredentialRouter, createDoctorCredentialRouter } from './routes/doctor-credential.routes.js'
import { healthRouter } from './routes/health.routes.js'
import { createPublicDoctorRouter } from './routes/public-doctor.routes.js'
import { createSpecializationRouter } from './routes/specialization.routes.js'
import { createNotificationRouter } from './routes/notification.routes.js'
import { createDoctorProfileRouter, createPatientProfileRouter } from './routes/profile.routes.js'
import { createAdminPaymentRouter, createPaymentRouter, createPaymentWebhookRouter } from './routes/payment.routes.js'
import { createSessionMiddleware } from './session/session.js'
import { accountVerificationService } from './services/account-verification.service.js'
import { authService } from './services/auth.service.js'
import { doctorCredentialService } from './services/doctor-credential.service.js'
import { googleAuthService } from './services/google-auth.service.js'
import { availabilityService } from './services/availability.service.js'
import { appointmentService } from './services/appointment.service.js'
import { documentService } from './services/document.service.js'
import { notificationService } from './services/notification.service.js'
import { paymentService } from './services/payment.service.js'
import { profileService } from './services/profile.service.js'
import { publicDoctorService } from './services/public-doctor.service.js'
import { specializationService } from './services/specialization.service.js'
import { createAdminVerificationRouter, createDoctorVerificationRouter } from './routes/verification.routes.js'
import { verificationService } from './services/verification.service.js'
import { medicineService } from './services/medicine.service.js'
import { createAdminMedicineRouter, createMedicineRouter } from './routes/medicine.routes.js'
import { checkoutService } from './services/checkout.service.js'
import { createCheckoutRouter } from './routes/checkout.routes.js'
import { medicineOrderService } from './services/medicine-order.service.js'
import { orderManagementService } from './services/order-management.service.js'
import { createOrderManagementRouter } from './routes/order-management.routes.js'
import {
  createAdminArticleRouter,
  createDoctorArticleRouter,
  createPublicArticleRouter,
} from './routes/article.routes.js'
import { articleService } from './services/article.service.js'
import { createMedicalNewsRouter } from './routes/medical-news.routes.js'
import { medicalNewsService } from './services/medical-news.service.js'

export function createApp({
  articles = articleService,
  auth = authService,
  accountVerification = accountVerificationService,
  doctorCredentials = doctorCredentialService,
  googleAuth = googleAuthService,
  availability = availabilityService,
  appointments = appointmentService,
  documents = documentService,
  doctors = publicDoctorService,
  medicalNews = medicalNewsService,
  notifications = notificationService,
  payments = paymentService,
  profiles = profileService,
  specializations = specializationService,
  verifications = verificationService,
  medicines = medicineService,
  checkout = checkoutService,
  medicineOrders = medicineOrderService,
  medicinePayments = medicinePaymentService,
  orderManagement = orderManagementService,
  sessionMiddleware,
  frontendDirectory,
  authRateLimits,
  maxConcurrentCoverUploads,
  newsRateLimitMax,
} = {}) {
  const app = express()

  app.disable('x-powered-by')
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1)
  app.use(sessionMiddleware ?? createSessionMiddleware())

  const authenticate = createAuthenticationMiddleware(auth)

  app.use('/api/documents', createDocumentRouter(documents, authenticate))
  app.use('/api/doctors/me/verification/documents', createDoctorCredentialRouter(doctorCredentials, authenticate))
  app.use('/api/payments/webhooks', createPaymentWebhookRouter(payments))
  app.use(express.json({ limit: '1mb' }))
  app.use(articleParserErrorHandler)

  app.use('/api/health', healthRouter)
  app.use('/api/auth', createAuthRouter(auth, authenticate, accountVerification, { rateLimits: authRateLimits, googleAuth }))
  app.use('/api/payments', createPaymentRouter(payments, authenticate))
  app.use('/api/appointments', createAppointmentDocumentRouter(documents, authenticate))
  app.use('/api/appointments', createAppointmentRouter(appointments, authenticate))
  app.use('/api/notifications', createNotificationRouter(notifications, authenticate))
  app.use('/api/patients', createPatientProfileRouter(profiles, authenticate))
  app.use('/api/medicines', createMedicineRouter(medicines, authenticate))
  app.use('/api/marketplace/payments', createMedicinePaymentRouter(medicinePayments, authenticate))
  app.use('/api/admin/medicine-payments', createMedicinePaymentRouter(medicinePayments, authenticate, true))
  app.use('/api/marketplace', createCheckoutRouter(checkout, authenticate, medicineOrders))
  app.use('/api/marketplace/orders', createOrderManagementRouter(orderManagement, authenticate, 'patient'))
  app.use('/api/admin/medicine-orders', createOrderManagementRouter(orderManagement, authenticate, 'admin'))
  app.use('/api/admin/medicines', createAdminMedicineRouter(medicines, authenticate))
  app.use('/api/specializations', createSpecializationRouter(specializations))
  app.use('/api/admin/doctor-verifications', createAdminCredentialRouter(doctorCredentials, authenticate))
  app.use('/api/admin/doctor-verifications', createAdminVerificationRouter(verifications, authenticate))
  app.use('/api/admin/payments', createAdminPaymentRouter(payments, authenticate))
  app.use('/api/news', createMedicalNewsRouter(medicalNews, { rateLimitMax: newsRateLimitMax }))
  app.use('/api/articles', createPublicArticleRouter(articles))
  app.use('/api/admin/articles', createAdminArticleRouter(articles, authenticate))
  app.use('/api/doctors/me/articles', createDoctorArticleRouter(articles, authenticate, { maxConcurrentCoverUploads }))
  app.use('/api/doctors/me/verification', createDoctorVerificationRouter(verifications, authenticate))
  app.use('/api/doctors', createDoctorProfileRouter(profiles, authenticate))
  app.use('/api/doctors', createDoctorAppointmentRouter(appointments, authenticate))
  app.use('/api/doctors', createDoctorAvailabilityRouter(availability, authenticate))
  app.use('/api/doctors', createPublicDoctorRouter(doctors))

  app.use('/api', notFoundHandler)
  if (process.env.NODE_ENV === 'production') {
    app.use(createFrontendRouter(frontendDirectory))
  }

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
