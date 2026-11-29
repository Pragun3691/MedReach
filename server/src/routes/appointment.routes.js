import { Router } from 'express'
import { createAppointmentController } from '../controllers/appointment.controller.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'

export function createAppointmentRouter(service, authenticate) {
  const router = Router()
  const controller = createAppointmentController(service)

  router.post('/', authenticate, authorizeRoles('patient'), controller.book)
  router.get('/me', authenticate, authorizeRoles('patient'), controller.listMine)
  router.get('/:appointmentId', authenticate, authorizeRoles('patient', 'doctor'), controller.getById)
  router.post('/:appointmentId/cancel', authenticate, authorizeRoles('patient', 'doctor'), controller.cancel)
  router.post('/:appointmentId/reschedule', authenticate, authorizeRoles('patient'), controller.reschedule)
  router.post('/:appointmentId/ready', authenticate, authorizeRoles('patient'), controller.markReady)
  router.post('/:appointmentId/open-room', authenticate, authorizeRoles('doctor'), controller.openRoom)
  router.post('/:appointmentId/begin-consultation', authenticate, authorizeRoles('doctor'), controller.beginConsultation)
  router.post('/:appointmentId/no-show', authenticate, authorizeRoles('doctor'), controller.markNoShow)
  router.get('/:appointmentId/consultation', authenticate, authorizeRoles('patient', 'doctor'), controller.getClinicalWorkspace)
  router.patch('/:appointmentId/consultation', authenticate, authorizeRoles('doctor'), requireCsrf, controller.saveClinicalDraft)
  router.post('/:appointmentId/consultation/finish', authenticate, authorizeRoles('doctor'), requireCsrf, controller.finishConsultation)
  router.post('/:appointmentId/video-token', authenticate, authorizeRoles('patient', 'doctor'), controller.createVideoSession)

  return router
}

export function createDoctorAppointmentRouter(service, authenticate) {
  const router = Router()
  const controller = createAppointmentController(service)

  router.get('/me/appointments', authenticate, authorizeRoles('doctor'), controller.listDoctorAppointments)

  return router
}
