import { Router } from 'express';
import {
  getDoctorAppointments,
  getSymptomSummary,
  submitNotes,
  markNoShow,
} from '../controllers/doctorController';
import { authenticate, authorizeRoles } from '../middleware/authMiddleware';
import { aiDemoRateLimiter } from '../middleware/rateLimit';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import {
  DateQuerySchema,
  PaginationQuerySchema,
  SubmitNotesSchema,
  UuidParamSchema,
} from '../utils/validationSchemas';

const router = Router();

router.use(authenticate, authorizeRoles('doctor'));

router.get(
  '/appointments',
  validateQuery(DateQuerySchema.merge(PaginationQuerySchema)),
  getDoctorAppointments
);
router.get('/appointments/:id/symptom-summary', validateParams(UuidParamSchema), getSymptomSummary);
router.post(
  '/appointments/:id/notes',
  aiDemoRateLimiter,
  validateParams(UuidParamSchema),
  validateBody(SubmitNotesSchema),
  submitNotes
);
router.post('/appointments/:id/no-show', validateParams(UuidParamSchema), markNoShow);

export default router;
