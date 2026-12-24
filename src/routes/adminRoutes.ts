import { Router } from 'express';
import {
  createDoctor,
  updateDoctor,
  getAdminDoctors,
  toggleDoctorStatus,
  hardDeleteDoctor,
  setDoctorLeave,
  getFailedNotifications,
  retryNotification,
  dismissNotification,
} from '../controllers/adminController';
import { authenticate, authorizeRoles } from '../middleware/authMiddleware';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import {
  CreateDoctorSchema,
  DoctorLeaveSchema,
  PaginationQuerySchema,
  ToggleDoctorStatusSchema,
  UpdateDoctorSchema,
  UuidParamSchema,
} from '../utils/validationSchemas';

const router = Router();

router.use(authenticate, authorizeRoles('admin'));

router.get('/doctors', validateQuery(PaginationQuerySchema), getAdminDoctors);
router.post('/doctors', validateBody(CreateDoctorSchema), createDoctor);
router.patch(
  '/doctors/:id',
  validateParams(UuidParamSchema),
  validateBody(UpdateDoctorSchema),
  updateDoctor
);
router.patch(
  '/doctors/:id/status',
  validateParams(UuidParamSchema),
  validateBody(ToggleDoctorStatusSchema),
  toggleDoctorStatus
);
router.delete('/doctors/:id', validateParams(UuidParamSchema), hardDeleteDoctor);
router.post(
  '/doctors/:id/leave',
  validateParams(UuidParamSchema),
  validateBody(DoctorLeaveSchema),
  setDoctorLeave
);

router.get('/notifications/failed', validateQuery(PaginationQuerySchema), getFailedNotifications);
router.post('/notifications/:id/retry', validateParams(UuidParamSchema), retryNotification);
router.post('/notifications/:id/dismiss', validateParams(UuidParamSchema), dismissNotification);

export default router;
