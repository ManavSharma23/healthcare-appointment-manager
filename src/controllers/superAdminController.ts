import { Response } from 'express';
import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { timingSafeEqualStr } from '../utils/crypto';
import { generateSuperAdminToken } from '../utils/auth';
import { buildCsv } from '../utils/csv';
import { logAuditEvent } from '../utils/auditLogger';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { getSystemConfig as readDbConfig, updateSystemConfigInDb } from '../services/configService';
import { expireHeldSlots } from '../services/bookingService';

export async function verifySuperAdminKey(req: AuthenticatedRequest, res: Response) {
  const { key } = req.body as { key: string };

  if (!timingSafeEqualStr(key, env.SUPERADMIN_ACCESS_KEY)) {
    await logAuditEvent(
      'admin',
      req.user?.email,
      'SUPERADMIN_UNLOCK_FAILED',
      'Invalid Super Admin access key attempt',
      { actorId: req.user?.userId, ipAddress: req.ip }
    );
    return res.status(401).json({ error: 'Invalid Super Admin access key' });
  }

  const superAdminToken = generateSuperAdminToken({
    userId: req.user!.userId,
    email: req.user!.email,
  });

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'SUPERADMIN_UNLOCKED',
    'Elevated Super Admin JWT session issued (15 minutes)',
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({
    success: true,
    superAdminToken,
    message: 'Super Admin access granted for 15 minutes.',
    expiresInSeconds: 900,
  });
}

/**
 * 1-click Super Admin unlock available strictly in DEMO_MODE for already-authenticated admins.
 */
export async function demoUnlockSuperAdmin(req: AuthenticatedRequest, res: Response) {
  if (!env.DEMO_MODE) {
    return res.status(404).json({ error: 'Demo unlock is disabled in this environment' });
  }

  const superAdminToken = generateSuperAdminToken({
    userId: req.user!.userId,
    email: req.user!.email,
  });

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'SUPERADMIN_DEMO_UNLOCKED',
    'Elevated Super Admin demo session issued (15 minutes)',
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({
    success: true,
    superAdminToken,
    message: 'Demo Super Admin session unlocked for 15 minutes.',
    expiresInSeconds: 900,
  });
}

export async function purgeExpiredHolds(req: AuthenticatedRequest, res: Response) {
  const result = await expireHeldSlots();
  const total = result.cancelled + result.deleted;

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'EXPIRED_HOLDS_PURGED',
    `Cleaned up ${total} expired hold(s) (${result.cancelled} soft-cancelled preserving clinical forms, ${result.deleted} empty holds removed).`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({
    message: `Cleanup complete: ${result.cancelled} soft-cancelled, ${result.deleted} empty hold(s) removed.`,
    purgedCount: total,
    ...result,
  });
}

export async function getAuditLogs(req: AuthenticatedRequest, res: Response) {
  const q = ((req as unknown as { validatedQuery?: Record<string, unknown> }).validatedQuery ||
    req.query) as {
    query?: string;
    action?: string;
    role?: string;
    startDate?: string;
    endDate?: string;
    sort?: 'asc' | 'desc';
    page?: number;
    limit?: number;
    exportFormat?: 'csv';
  };

  const where: Prisma.AuditLogWhereInput = {};
  if (q.action) {
    where.action = { contains: q.action, mode: 'insensitive' };
  }
  if (q.role) {
    where.actor_role = q.role;
  }
  if (q.startDate || q.endDate) {
    where.created_at = {};
    if (q.startDate) where.created_at.gte = new Date(`${q.startDate}T00:00:00.000Z`);
    if (q.endDate) where.created_at.lte = new Date(`${q.endDate}T23:59:59.999Z`);
  }
  if (q.query) {
    where.OR = [
      { details: { contains: q.query, mode: 'insensitive' } },
      { action: { contains: q.query, mode: 'insensitive' } },
      { actor_name: { contains: q.query, mode: 'insensitive' } },
    ];
  }

  const sortOrder = q.sort === 'asc' ? 'asc' : 'desc';

  if (q.exportFormat === 'csv') {
    const allLogs = await prisma.auditLog.findMany({
      where,
      orderBy: { created_at: sortOrder },
      take: 5000,
    });

    const csv = buildCsv(
      ['ID', 'Timestamp', 'Actor Role', 'Actor Name', 'Action', 'IP Address', 'Details'],
      allLogs.map((l) => [
        l.id,
        l.created_at.toISOString(),
        l.actor_role,
        l.actor_name || '',
        l.action,
        l.ip_address || '',
        l.details,
      ])
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="pulsecare-audit-logs-${Date.now()}.csv"`
    );
    return res.status(200).send(csv);
  }

  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 15));

  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { created_at: sortOrder },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return res.json({
    logs,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
}

export async function getSystemOverview(_req: AuthenticatedRequest, res: Response) {
  const now = new Date();
  const tz = env.CLINIC_TIMEZONE;
  const sevenDaysAgo = DateTime.now()
    .setZone(tz)
    .minus({ days: 6 })
    .startOf('day')
    .toUTC()
    .toJSDate();

  const [
    totalDoctors,
    activeDoctors,
    activeHolds,
    expiredHolds,
    pendingNotifications,
    failedNotifications,
    deadNotifications,
    outboxPending,
    confirmedAppointments,
    completedAppointments,
    cancelledAppointments,
    totalAppointments,
    recentAppointments,
  ] = await Promise.all([
    prisma.user.count({ where: { role: 'doctor', deleted_at: null } }),
    prisma.doctorProfile.count({ where: { is_active: true, user: { deleted_at: null } } }),
    prisma.appointment.count({ where: { status: 'held', expires_at: { gt: now } } }),
    prisma.appointment.count({ where: { status: 'held', expires_at: { lt: now } } }),
    prisma.notification.count({ where: { status: 'pending' } }),
    prisma.notification.count({ where: { status: 'failed' } }),
    prisma.notification.count({ where: { status: 'dead' } }),
    prisma.outboxEvent.count({ where: { status: { in: ['pending', 'failed'] } } }),
    prisma.appointment.count({ where: { status: 'confirmed' } }),
    prisma.appointment.count({ where: { status: 'completed' } }),
    prisma.appointment.count({ where: { status: 'cancelled' } }),
    prisma.appointment.count({ where: { deleted_at: null } }),
    prisma.appointment.findMany({
      where: { slot_start: { gte: sevenDaysAgo }, deleted_at: null },
      select: { slot_start: true },
    }),
  ]);

  const chartLabels: string[] = [];
  const chartValues: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const day = DateTime.now().setZone(tz).minus({ days: i });
    const start = day.startOf('day').toUTC().toJSDate();
    const end = day.endOf('day').toUTC().toJSDate();
    chartLabels.push(day.toFormat('ccc'));
    chartValues.push(
      recentAppointments.filter((a) => a.slot_start >= start && a.slot_start <= end).length
    );
  }

  const backlogCount = pendingNotifications + failedNotifications + deadNotifications;
  const cancellationRate =
    totalAppointments === 0
      ? 0
      : Number(((cancelledAppointments / totalAppointments) * 100).toFixed(1));
  const completionRate =
    totalAppointments === 0
      ? 0
      : Number(((completedAppointments / totalAppointments) * 100).toFixed(1));

  return res.json({
    dbStatus: deadNotifications > 0 || failedNotifications > 2 ? 'Watch' : 'Healthy',
    dbDetail: `${totalDoctors} doctors • ${activeDoctors} active`,
    timezone: tz,
    activeHolds,
    expiredHolds,
    backlogCount,
    pendingNotifications,
    failedNotifications,
    deadNotifications,
    outboxPending,
    confirmedAppointments,
    completedAppointments,
    cancelledAppointments,
    totalAppointments,
    cancellationRate,
    completionRate,
    uptimeSeconds: Math.floor(process.uptime()),
    chartLabels,
    chartValues,
  });
}

export async function getSecurityFeed(_req: AuthenticatedRequest, res: Response) {
  const logs = await prisma.auditLog.findMany({
    orderBy: { created_at: 'desc' },
    take: 8,
  });

  const events = logs.map((log) => {
    const label = log.action.replace(/_/g, ' ').toLowerCase();
    let type: 'info' | 'warning' | 'danger' | 'success' = 'info';
    if (/FAILED|DELETE|REUSE/.test(log.action)) type = 'danger';
    else if (/CONFIG|LOCK|UNLOCK|DEACTIVATED/.test(log.action)) type = 'warning';
    else if (/PURGED|RESOLVED|CREATED|REACTIVATED/.test(log.action)) type = 'success';

    return {
      type,
      time: log.created_at.toISOString(),
      title: label.charAt(0).toUpperCase() + label.slice(1),
      detail: log.details,
      actor: log.actor_name || log.actor_role,
    };
  });

  return res.json({ events });
}

export async function getSystemConfig(_req: AuthenticatedRequest, res: Response) {
  const config = await readDbConfig();
  return res.json({ config });
}

export async function updateSystemConfig(req: AuthenticatedRequest, res: Response) {
  const updated = await updateSystemConfigInDb(req.body);
  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'SYSTEM_CONFIG_UPDATED',
    `Updated persisted system config: ${JSON.stringify(req.body)}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({ message: 'System configuration saved to database', config: updated });
}
