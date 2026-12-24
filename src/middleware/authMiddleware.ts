import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/auth';
import { prisma } from '../db/prisma';
import { UserRole } from '../types';

export interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    email: string;
    role: UserRole;
    scope?: 'access' | 'superadmin';
  };
}

export async function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: missing or invalid authorization header' });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: missing bearer token' });
  }

  let decoded;
  try {
    decoded = verifyAccessToken(token);
  } catch {
    return res.status(401).json({ error: 'Unauthorized: token invalid or expired' });
  }

  // Always verify account status and role against the DB so revocations/deactivations take effect immediately.
  const user = await prisma.user.findUnique({
    where: { id: decoded.userId },
    select: {
      id: true,
      email: true,
      role: true,
      deleted_at: true,
      doctor_profile: { select: { is_active: true } },
    },
  });

  if (!user || user.deleted_at) {
    return res.status(401).json({ error: 'Unauthorized: account no longer active' });
  }

  if (user.role === 'doctor' && user.doctor_profile && !user.doctor_profile.is_active) {
    return res.status(403).json({ error: 'Forbidden: doctor account is deactivated' });
  }

  req.user = {
    userId: user.id,
    email: user.email,
    role: user.role as UserRole,
    scope: decoded.scope,
  };
  next();
}

export function authorizeRoles(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: role '${req.user.role}' is not allowed to access this route`,
      });
    }
    next();
  };
}
