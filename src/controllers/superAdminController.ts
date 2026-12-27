import crypto from 'node:crypto';
import { Response } from 'express';
import { Prisma, Role } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { timingSafeEqualStr } from '../utils/crypto';
import { generateSuperAdminToken, hashPassword } from '../utils/auth';
import { buildCsv } from '../utils/csv';
import { logAuditEvent } from '../utils/auditLogger';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { getSystemConfig as readDbConfig, updateSystemConfigInDb } from '../services/configService';
import { expireHeldSlots } from '../services/bookingService';
import { runWorkerTick } from '../services/workerService';
import { AppError } from '../utils/errors';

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
    actor?: string;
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
  if (q.actor) {
    where.actor_name = { contains: q.actor, mode: 'insensitive' };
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

export async function getSecurityAlerts(_req: AuthenticatedRequest, res: Response) {
  const logs = await prisma.auditLog.findMany({
    where: {
      OR: [
        { action: 'USER_REGISTERED' },
        { action: 'LOGIN_FAILED' },
        { action: 'SUPERADMIN_UNLOCK_FAILED' },
        { action: 'REFRESH_TOKEN_REUSE_DETECTED' },
      ],
    },
    orderBy: { created_at: 'desc' },
    take: 50,
  });

  const suspiciousSignups = logs.filter(
    (l) =>
      l.action === 'USER_REGISTERED' &&
      /attacker|test|fake|hack|spam/i.test(`${l.actor_name || ''} ${l.details}`)
  );
  const failedLogins = logs.filter(
    (l) =>
      l.action === 'LOGIN_FAILED' ||
      l.action === 'SUPERADMIN_UNLOCK_FAILED' ||
      l.action === 'REFRESH_TOKEN_REUSE_DETECTED'
  );

  const alerts: Array<{ severity: string; title: string; detail: string; count: number }> = [];
  if (suspiciousSignups.length > 0) {
    alerts.push({
      severity: 'warning',
      title: 'Suspicious sign-ups',
      detail: `${suspiciousSignups.length} new sign-up(s) match suspicious email patterns (e.g. "attacker-").`,
      count: suspiciousSignups.length,
    });
  }
  if (failedLogins.length > 0) {
    alerts.push({
      severity: 'danger',
      title: 'Failed auth activity',
      detail: `${failedLogins.length} failed login, unlock, or token-reuse event(s) logged.`,
      count: failedLogins.length,
    });
  }

  return res.json({ alerts, suspiciousCount: suspiciousSignups.length + failedLogins.length });
}

export async function listUsers(_req: AuthenticatedRequest, res: Response) {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      deleted_at: true,
      created_at: true,
      _count: { select: { appointments_as_patient: true, appointments_as_doctor: true } },
    },
    orderBy: { created_at: 'desc' },
    take: 100,
  });

  return res.json({
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      suspended: Boolean(u.deleted_at),
      created_at: u.created_at,
      appointments: u._count.appointments_as_patient + u._count.appointments_as_doctor,
    })),
  });
}

export async function updateUserStatus(req: AuthenticatedRequest, res: Response) {
  const userId = String(req.params.id);
  const { suspended } = req.body as { suspended: boolean };
  if (userId === req.user?.userId) {
    throw new AppError('You cannot suspend your own account.', 400, 'SELF_ACTION');
  }

  const user = await prisma.user.update({
    where: { id: userId },
    data: { deleted_at: suspended ? new Date() : null },
  });
  if (suspended) {
    await prisma.refreshToken.updateMany({
      where: { user_id: userId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }
  await logAuditEvent(
    'superadmin',
    req.user?.email,
    suspended ? 'USER_SUSPENDED' : 'USER_RESTORED',
    `${suspended ? 'Suspended' : 'Restored'} account ${user.email}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({ message: `User ${suspended ? 'suspended' : 'restored'}.` });
}

export async function updateUserRole(req: AuthenticatedRequest, res: Response) {
  const userId = String(req.params.id);
  const { role } = req.body as { role: Role };
  if (userId === req.user?.userId && role !== 'admin') {
    throw new AppError('You cannot demote your own admin account.', 400, 'SELF_ACTION');
  }

  const user = await prisma.user.update({
    where: { id: userId },
    data: { role },
  });
  if (role === 'doctor') {
    await prisma.doctorProfile.upsert({
      where: { user_id: userId },
      create: {
        user_id: userId,
        specialisation: 'General Medicine',
        slot_duration_min: 30,
        working_hours: { start: '09:00', end: '17:00' },
        timezone: env.CLINIC_TIMEZONE,
        break_start: '13:00',
        break_end: '14:00',
      },
      update: {},
    });
  }

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'USER_ROLE_CHANGED',
    `Changed role for ${user.email} to ${role}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );
  return res.json({ message: `Role updated to ${role}.` });
}

export async function resetUserPassword(req: AuthenticatedRequest, res: Response) {
  const userId = String(req.params.id);
  const tempPassword = `${crypto.randomBytes(8).toString('base64url')}1A`;
  const password_hash = await hashPassword(tempPassword);

  const user = await prisma.user.update({
    where: { id: userId },
    data: { password_hash },
  });
  await prisma.refreshToken.updateMany({
    where: { user_id: userId, revoked_at: null },
    data: { revoked_at: new Date() },
  });

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'USER_PASSWORD_RESET',
    `Issued temporary password reset for ${user.email}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({
    message: `Temporary password issued for ${user.email}. Copy it now — it will not be shown again.`,
    tempPassword,
  });
}

export async function retryPendingOutbox(req: AuthenticatedRequest, res: Response) {
  const result = await runWorkerTick();
  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'OUTBOX_RETRIED',
    `Processed outbox tick: ${result.outbox.processed} processed, ${result.outbox.failed} failed, ${result.retries.sent} email retries sent.`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );
  return res.json({
    message: `Outbox processed: ${result.outbox.processed} sent, ${result.outbox.failed} failed.`,
    ...result,
  });
}

export async function listActiveSessions(_req: AuthenticatedRequest, res: Response) {
  const where = { revoked_at: null, expires_at: { gt: new Date() } };
  const [totalCount, sessions] = await Promise.all([
    prisma.refreshToken.count({ where }),
    prisma.refreshToken.findMany({
      where,
      include: { user: { select: { name: true, email: true, role: true } } },
      orderBy: { created_at: 'desc' },
      take: 50,
    }),
  ]);
  return res.json({
    totalCount,
    sessions: sessions.map((s) => ({
      id: s.id,
      userId: s.user_id,
      name: s.user.name,
      email: s.user.email,
      role: s.user.role,
      userAgent: s.user_agent || 'Browser session',
      createdAt: s.created_at,
      expiresAt: s.expires_at,
    })),
  });
}

export async function revokeSession(req: AuthenticatedRequest, res: Response) {
  const sessionId = String(req.params.id);
  await prisma.refreshToken.updateMany({
    where: { id: sessionId, revoked_at: null },
    data: { revoked_at: new Date() },
  });
  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'SESSION_REVOKED',
    `Revoked active session ${sessionId.slice(0, 8)}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );
  return res.json({ message: 'Session revoked.' });
}

export async function resetDemoData(req: AuthenticatedRequest, res: Response) {
  if (!env.DEMO_MODE) {
    return res.status(404).json({ error: 'Demo reset is only available in DEMO_MODE' });
  }
  const tz = env.CLINIC_TIMEZONE;
  const patient = await prisma.user.findFirst({
    where: { email: 'patient@clinic.com', role: 'patient' },
  });
  const doctors = await prisma.user.findMany({
    where: { role: 'doctor', deleted_at: null },
    orderBy: { created_at: 'asc' },
  });

  await prisma.$transaction(async (tx) => {
    await tx.outboxEvent.deleteMany();
    await tx.calendarEvent.deleteMany();
    await tx.medicationReminder.deleteMany();
    await tx.visitNote.deleteMany();
    await tx.symptomForm.deleteMany();
    await tx.notification.deleteMany();
    await tx.appointment.deleteMany();
    await tx.waitlistEntry.deleteMany();
    await tx.doctorLeave.deleteMany();

    if (patient && doctors.length >= 2) {
      const yesterday = DateTime.now()
        .setZone(tz)
        .minus({ days: 1 })
        .set({ hour: 10, minute: 0, second: 0, millisecond: 0 });
      const tomorrow = DateTime.now()
        .setZone(tz)
        .plus({ days: 1 })
        .set({ hour: 11, minute: 0, second: 0, millisecond: 0 });

      const past = await tx.appointment.create({
        data: {
          patient_id: patient.id,
          doctor_id: doctors[0].id,
          slot_start: yesterday.toUTC().toJSDate(),
          slot_end: yesterday.plus({ minutes: 30 }).toUTC().toJSDate(),
          status: 'completed',
        },
      });
      await tx.symptomForm.create({
        data: {
          appointment_id: past.id,
          symptoms_text: 'Mild intermittent palpitations after coffee over the last three days.',
          ai_status: 'failed',
          ai_source: 'rules',
          ai_summary: {
            urgency: 'Medium',
            chief_complaint: 'Intermittent palpitations possibly linked to caffeine intake.',
            questions: ['How long do the palpitations last?'],
            disclaimer: 'Generated assistance only — not a medical diagnosis.',
          },
        },
      });
      await tx.visitNote.create({
        data: {
          appointment_id: past.id,
          doctor_notes:
            'Normal sinus rhythm on exam. Advised reducing caffeine intake and tracking symptoms.',
          prescription: [
            {
              medicine: 'Magnesium Glycinate',
              dosage: '200mg',
              frequency: 'daily',
              duration: '14 days',
            },
          ],
          ai_patient_summary:
            'Exam looked normal. Cut back on caffeine, take Magnesium Glycinate 200mg daily for 14 days, and follow up if symptoms persist.',
          ai_status: 'failed',
          ai_source: 'rules',
        },
      });
      await tx.appointment.create({
        data: {
          patient_id: patient.id,
          doctor_id: doctors[1].id,
          slot_start: tomorrow.toUTC().toJSDate(),
          slot_end: tomorrow.plus({ minutes: 30 }).toUTC().toJSDate(),
          status: 'confirmed',
        },
      });
    }
  });

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'DEMO_DATA_RESET',
    'Reset demo clinical data to clean baseline',
    {
      actorId: req.user?.userId,
      ipAddress: req.ip,
    }
  );

  return res.json({ message: 'Demo data restored to clean baseline.' });
}

export async function anonymizeUser(req: AuthenticatedRequest, res: Response) {
  const userId = String(req.params.id);
  if (userId === req.user?.userId) {
    throw new AppError('You cannot anonymize your own active admin account.', 400, 'SELF_ACTION');
  }
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');

  const redactedEmail = `redacted-${userId.slice(0, 8)}@anonymized.local`;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        name: 'Redacted User',
        email: redactedEmail,
        allergies: Prisma.JsonNull,
        conditions: Prisma.JsonNull,
        deleted_at: new Date(),
      },
    });
    await tx.refreshToken.updateMany({
      where: { user_id: userId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    await tx.calendarToken.deleteMany({ where: { user_id: userId } });
    await tx.waitlistEntry.deleteMany({ where: { patient_id: userId } });
  });

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'USER_ANONYMIZED_GDPR',
    `Anonymized PII for user ${userId.slice(0, 8)} (was ${user.email})`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({ message: 'User PII anonymized and all sessions revoked.' });
}

export async function revokeAllSessions(req: AuthenticatedRequest, res: Response) {
  const result = await prisma.refreshToken.updateMany({
    where: {
      revoked_at: null,
      user_id: { not: req.user!.userId },
    },
    data: { revoked_at: new Date() },
  });

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'ALL_SESSIONS_REVOKED',
    `Emergency kill-switch: revoked ${result.count} active refresh session(s) platform-wide.`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({
    message: `Revoked ${result.count} active session(s) across all other users.`,
    count: result.count,
  });
}

export async function listOutboxEvents(_req: AuthenticatedRequest, res: Response) {
  const events = await prisma.outboxEvent.findMany({
    orderBy: { created_at: 'desc' },
    take: 40,
  });
  return res.json({ events });
}

export async function requeueOutboxEvent(req: AuthenticatedRequest, res: Response) {
  const eventId = String(req.params.id);
  await prisma.outboxEvent.update({
    where: { id: eventId },
    data: { status: 'pending', attempts: 0, next_attempt_at: new Date(), last_error: null },
  });
  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'OUTBOX_EVENT_REQUEUED',
    `Requeued outbox event ${eventId.slice(0, 8)}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );
  return res.json({ message: 'Outbox event requeued.' });
}

export async function listLiveAppointments(_req: AuthenticatedRequest, res: Response) {
  const appointments = await prisma.appointment.findMany({
    where: { status: { in: ['held', 'confirmed'] }, deleted_at: null },
    include: {
      patient: { select: { name: true, email: true } },
      doctor: { select: { name: true } },
    },
    orderBy: { slot_start: 'asc' },
    take: 40,
  });
  return res.json({
    appointments: appointments.map((a) => ({
      id: a.id,
      status: a.status,
      slot_start: a.slot_start,
      expires_at: a.expires_at,
      patientName: a.patient.name,
      patientEmail: a.patient.email,
      doctorName: a.doctor.name,
    })),
  });
}

export async function forceCancelAppointment(req: AuthenticatedRequest, res: Response) {
  const appointmentId = String(req.params.id);
  const appt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  if (!appt) throw new AppError('Appointment not found', 404, 'NOT_FOUND');

  await prisma.appointment.update({
    where: { id: appointmentId },
    data: {
      status: 'cancelled',
      expires_at: null,
      cancel_reason: 'superadmin_override',
      cancelled_by_id: req.user!.userId,
    },
  });

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'APPOINTMENT_FORCE_CANCELLED',
    `Force-cancelled ${appt.status} appointment ${appointmentId.slice(0, 8)}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );
  return res.json({ message: 'Appointment force-cancelled.' });
}

export async function exportComplianceBundle(req: AuthenticatedRequest, res: Response) {
  const [config, userCount, apptCount, auditCount, recentAudits] = await Promise.all([
    readDbConfig(),
    prisma.user.count(),
    prisma.appointment.count(),
    prisma.auditLog.count(),
    prisma.auditLog.findMany({ orderBy: { created_at: 'desc' }, take: 250 }),
  ]);

  let dbSizeBytes: number | null = null;
  try {
    const rows = await prisma.$queryRaw<Array<{ size: bigint }>>`
      SELECT pg_database_size(current_database()) AS size;
    `;
    dbSizeBytes = rows[0] ? Number(rows[0].size) : null;
  } catch {
    dbSizeBytes = null;
  }

  await logAuditEvent(
    'superadmin',
    req.user?.email,
    'COMPLIANCE_BUNDLE_EXPORTED',
    'Exported JSON compliance & system telemetry bundle',
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="pulsecare-compliance-${Date.now()}.json"`
  );
  return res.status(200).send(
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        exportedBy: req.user?.email,
        telemetry: { dbSizeBytes, userCount, apptCount, auditCount },
        systemConfig: config,
        recentAuditTrail: recentAudits,
      },
      null,
      2
    )
  );
}
