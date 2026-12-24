import { Router } from 'express';
import {
  getDoctors,
  getDoctorSlots,
  createHold,
  confirm,
  cancel,
  submitSymptoms,
  getAppointmentSummary,
  getPatientAppointments,
  joinWaitlist,
  getMyWaitlist,
  leaveWaitlist,
  downloadAppointmentIcs,
  getPatientProfile,
  updatePatientProfile,
  submitAppointmentFeedback,
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from '../controllers/patientController';
import { authenticate, authorizeRoles } from '../middleware/authMiddleware';
import { aiDemoRateLimiter } from '../middleware/rateLimit';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import {
  AppointmentFeedbackSchema,
  CancelAppointmentSchema,
  DoctorListQuerySchema,
  HoldSlotSchema,
  PaginationQuerySchema,
  PatientProfileSchema,
  RequiredDateQuerySchema,
  SubmitSymptomsSchema,
  UuidParamSchema,
  WaitlistJoinSchema,
} from '../utils/validationSchemas';

const router = Router();

router.use(authenticate, authorizeRoles('patient'));

router.get('/doctors', validateQuery(DoctorListQuerySchema), getDoctors);
router.get(
  '/doctors/:id/slots',
  validateParams(UuidParamSchema),
  validateQuery(RequiredDateQuerySchema),
  getDoctorSlots
);
router.post(
  '/doctors/:id/waitlist',
  validateParams(UuidParamSchema),
  validateBody(WaitlistJoinSchema),
  joinWaitlist
);
router.get('/waitlist', getMyWaitlist);
router.delete('/waitlist/:id', validateParams(UuidParamSchema), leaveWaitlist);

router.get('/my-appointments', validateQuery(PaginationQuerySchema), getPatientAppointments);
router.post('/appointments', validateBody(HoldSlotSchema), createHold);
router.post('/appointments/:id/confirm', validateParams(UuidParamSchema), confirm);
router.post(
  '/appointments/:id/cancel',
  validateParams(UuidParamSchema),
  validateBody(CancelAppointmentSchema),
  cancel
);
router.post(
  '/appointments/:id/symptoms',
  aiDemoRateLimiter,
  validateParams(UuidParamSchema),
  validateBody(SubmitSymptomsSchema),
  submitSymptoms
);
router.get('/appointments/:id/summary', validateParams(UuidParamSchema), getAppointmentSummary);
router.get(
  '/appointments/:id/calendar.ics',
  validateParams(UuidParamSchema),
  downloadAppointmentIcs
);
router.post(
  '/appointments/:id/feedback',
  validateParams(UuidParamSchema),
  validateBody(AppointmentFeedbackSchema),
  submitAppointmentFeedback
);

router.get('/profile', getPatientProfile);
router.patch('/profile', validateBody(PatientProfileSchema), updatePatientProfile);

router.get('/notifications', getMyNotifications);
router.patch('/notifications/:id/read', validateParams(UuidParamSchema), markNotificationRead);
router.post('/notifications/read-all', markAllNotificationsRead);

export default router;
