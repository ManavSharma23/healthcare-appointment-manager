import { Router } from 'express';
import {
  healthCheck,
  readinessCheck,
  publicConfig,
  getAnalyticsSummary,
  cronTick,
  cronExpireHolds,
  cronSendReminders,
  cronRetryNotifications,
} from '../controllers/internalController';
import { authenticate, authorizeRoles } from '../middleware/authMiddleware';
import { verifyCronAuth } from '../middleware/cronAuthMiddleware';

const router = Router();

// Public probes & safe non-sensitive public config
router.get('/health', healthCheck);
router.get('/ready', readinessCheck);
router.get('/config/public', publicConfig);

// Role-protected live analytics snapshot
router.get(
  '/analytics/summary',
  authenticate,
  authorizeRoles('admin', 'doctor'),
  getAnalyticsSummary
);

// Cron / Cloud Scheduler endpoints (protected by CRON_SECRET or Google OIDC token)
router.post('/internal/cron/tick', verifyCronAuth, cronTick);
router.post('/internal/cron/expire-holds', verifyCronAuth, cronExpireHolds);
router.post('/internal/cron/send-reminders', verifyCronAuth, cronSendReminders);
router.post('/internal/cron/retry-notifications', verifyCronAuth, cronRetryNotifications);

export default router;
