import express from 'express'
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
import { healthRouter } from './routes/health.routes.js'
import { createPublicDoctorRouter } from './routes/public-doctor.routes.js'
import { createSpecializationRouter } from './routes/specialization.routes.js'
import { createNotificationRouter } from './routes/notification.routes.js'
import { createSessionMiddleware } from './session/session.js'
import { authService } from './services/auth.service.js'
import { availabilityService } from './services/availability.service.js'
import { appointmentService } from './services/appointment.service.js'
import { notificationService } from './services/notification.service.js'
import { publicDoctorService } from './services/public-doctor.service.js'
import { specializationService } from './services/specialization.service.js'
import { createAdminVerificationRouter, createDoctorVerificationRouter } from './routes/verification.routes.js'
import { verificationService } from './services/verification.service.js'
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
  availability = availabilityService,
  appointments = appointmentService,
  doctors = publicDoctorService,
  medicalNews = medicalNewsService,
  notifications = notificationService,
  specializations = specializationService,
  verifications = verificationService,
  sessionMiddleware,
  frontendDirectory,
  maxConcurrentCoverUploads,
  newsRateLimitMax,
} = {}) {
  const app = express()

  app.disable('x-powered-by')
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1)
  app.use(express.json({ limit: '1mb' }))
  app.use(articleParserErrorHandler)
  app.use(sessionMiddleware ?? createSessionMiddleware())

  const authenticate = createAuthenticationMiddleware(auth)

  app.use('/api/health', healthRouter)
  app.use('/api/auth', createAuthRouter(auth, authenticate))
  app.use('/api/appointments', createAppointmentRouter(appointments, authenticate))
  app.use('/api/notifications', createNotificationRouter(notifications, authenticate))
  app.use('/api/specializations', createSpecializationRouter(specializations))
  app.use('/api/news', createMedicalNewsRouter(medicalNews, { rateLimitMax: newsRateLimitMax }))
  app.use('/api/articles', createPublicArticleRouter(articles))
  app.use('/api/admin/articles', createAdminArticleRouter(articles, authenticate))
  app.use('/api/admin/doctor-verifications', createAdminVerificationRouter(verifications, authenticate))
  app.use('/api/doctors/me/articles', createDoctorArticleRouter(articles, authenticate, { maxConcurrentCoverUploads }))
  app.use('/api/doctors/me/verification', createDoctorVerificationRouter(verifications, authenticate))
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
