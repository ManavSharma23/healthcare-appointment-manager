import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './authMiddleware';

/**
 * Requires an authenticated admin holding a short-lived signed JWT
 * with scope === 'superadmin' issued by POST /superadmin/verify.
 * Shared secret headers are intentionally no longer accepted.
 */
export function verifySuperAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: authentication required' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: admin role required' });
  }
  if (req.user.scope !== 'superadmin') {
    return res.status(403).json({
      error: 'Elevated Super Admin session required. Please unlock via /superadmin/verify.',
    });
  }
  next();
}
