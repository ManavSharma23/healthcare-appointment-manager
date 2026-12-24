import { Router } from 'express';
import {
  verifySuperAdminKey,
  demoUnlockSuperAdmin,
  purgeExpiredHolds,
  getAuditLogs,
  getSystemOverview,
  getSecurityFeed,
  getSystemConfig,
  updateSystemConfig,
} from '../controllers/superAdminController';
import { authenticate, authorizeRoles } from '../middleware/authMiddleware';
import { verifySuperAdmin } from '../middleware/superAdminMiddleware';
import { superAdminRateLimiter } from '../middleware/rateLimit';
import { validateBody, validateQuery } from '../middleware/validate';
import {
  AuditLogQuerySchema,
  SuperAdminVerifySchema,
  SystemConfigUpdateSchema,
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
router.get('/audit-logs', validateQuery(AuditLogQuerySchema), getAuditLogs);
router.get('/overview', getSystemOverview);
router.get('/security-feed', getSecurityFeed);
router.get('/system-config', getSystemConfig);
router.patch('/system-config', validateBody(SystemConfigUpdateSchema), updateSystemConfig);

export default router;
