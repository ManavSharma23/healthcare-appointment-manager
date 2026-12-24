import { Router } from 'express';
import {
  verifySuperAdminKey,
  demoUnlockSuperAdmin,
  purgeExpiredHolds,
  retryPendingOutbox,
  getAuditLogs,
  getSecurityAlerts,
  listUsers,
  updateUserStatus,
  updateUserRole,
  resetUserPassword,
  anonymizeUser,
  listActiveSessions,
  revokeSession,
  revokeAllSessions,
  listOutboxEvents,
  requeueOutboxEvent,
  listLiveAppointments,
  forceCancelAppointment,
  exportComplianceBundle,
  resetDemoData,
  getSystemOverview,
  getSecurityFeed,
  getSystemConfig,
  updateSystemConfig,
} from '../controllers/superAdminController';
import { authenticate, authorizeRoles } from '../middleware/authMiddleware';
import { verifySuperAdmin } from '../middleware/superAdminMiddleware';
import { superAdminRateLimiter } from '../middleware/rateLimit';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import {
  AuditLogQuerySchema,
  SuperAdminVerifySchema,
  SystemConfigUpdateSchema,
  UpdateUserRoleSchema,
  UpdateUserStatusSchema,
  UuidParamSchema,
} from '../utils/validationSchemas';

const router = Router();

// Step 1: Must already be authenticated as admin, then unlock elevated JWT scope
router.post(
  '/verify',
  authenticate,
  authorizeRoles('admin'),
  superAdminRateLimiter,
  validateBody(SuperAdminVerifySchema),
  verifySuperAdminKey
);
router.post('/demo-unlock', authenticate, authorizeRoles('admin'), demoUnlockSuperAdmin);

// Step 2: All operational endpoints require admin role + signed superadmin-scoped JWT
router.use(authenticate, authorizeRoles('admin'), verifySuperAdmin);

router.post('/cleanup-expired-holds', purgeExpiredHolds);
router.post('/outbox/retry', retryPendingOutbox);
router.get('/audit-logs', validateQuery(AuditLogQuerySchema), getAuditLogs);
router.get('/alerts', getSecurityAlerts);
router.get('/users', listUsers);
router.patch(
  '/users/:id/status',
  validateParams(UuidParamSchema),
  validateBody(UpdateUserStatusSchema),
  updateUserStatus
);
router.patch(
  '/users/:id/role',
  validateParams(UuidParamSchema),
  validateBody(UpdateUserRoleSchema),
  updateUserRole
);
router.post('/users/:id/reset-password', validateParams(UuidParamSchema), resetUserPassword);
router.post('/users/:id/anonymize', validateParams(UuidParamSchema), anonymizeUser);
router.get('/sessions', listActiveSessions);
router.post('/sessions/revoke-all', revokeAllSessions);
router.post('/sessions/:id/revoke', validateParams(UuidParamSchema), revokeSession);
router.get('/outbox', listOutboxEvents);
router.post('/outbox/:id/requeue', validateParams(UuidParamSchema), requeueOutboxEvent);
router.get('/appointments/live', listLiveAppointments);
router.post(
  '/appointments/:id/force-cancel',
  validateParams(UuidParamSchema),
  forceCancelAppointment
);
router.get('/compliance-bundle', exportComplianceBundle);
router.post('/demo-reset', resetDemoData);
router.get('/overview', getSystemOverview);
router.get('/security-feed', getSecurityFeed);
router.get('/system-config', getSystemConfig);
router.patch('/system-config', validateBody(SystemConfigUpdateSchema), updateSystemConfig);

export default router;
