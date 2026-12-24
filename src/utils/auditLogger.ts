import { prisma } from '../db/prisma';
import { logger } from './logger';

export interface AuditInput {
  actorId?: string | null;
  actorRole: string;
  actorName?: string | null;
  action: string;
  details: string;
  ipAddress?: string | null;
}

export async function logAuditEvent(
  actorRole: string,
  actorName: string | null | undefined,
  action: string,
  details: string,
  options?: { actorId?: string | null; ipAddress?: string | null }
) {
  try {
    return await prisma.auditLog.create({
      data: {
        actor_id: options?.actorId || null,
        actor_role: actorRole,
        actor_name: actorName || 'System',
        action,
        details,
        ip_address: options?.ipAddress || null,
      },
    });
  } catch (err) {
    logger.error({ err, action }, 'Failed to write audit log entry');
    return null;
  }
}
