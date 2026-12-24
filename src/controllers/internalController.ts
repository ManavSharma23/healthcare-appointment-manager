import { Request, Response } from 'express';
import { prisma } from '../db/prisma';
import { env, isGoogleCalendarConfigured, isSmtpConfigured } from '../config/env';
import { expireHeldSlots } from '../services/bookingService';
import { processDueMedicationReminders } from '../services/reminderService';
import { retryFailedNotifications } from '../services/notificationService';
import { runWorkerTick } from '../services/workerService';
import { getSystemConfig } from '../services/configService';
import { formatDoctorDisplayName } from '../utils/crypto';
import { DateTime } from 'luxon';

export function healthCheck(_req: Request, res: Response) {
  return res.json({
    status: 'ok',
    service: 'PulseCare API',
    timestamp: new Date().toISOString(),
  });
}

export async function readinessCheck(_req: Request, res: Response) {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({ status: 'ready', db: 'connected', timestamp: new Date().toISOString() });
  } catch {
    return res.status(503).json({ status: 'not_ready', db: 'disconnected' });
  }
}

export async function publicConfig(_req: Request, res: Response) {
  let maintenanceMode = false;
  let holdTtlMinutes = 5;
  try {
    const cfg = await getSystemConfig();
    maintenanceMode = cfg.system_maintenance_mode;
    holdTtlMinutes = cfg.hold_ttl_minutes;
  } catch {
    // Allow landing page to load even if DB is starting up
  }

  return res.json({
    demoMode: env.DEMO_MODE,
    clinicTimezone: env.CLINIC_TIMEZONE,
    maintenanceMode,
    holdTtlMinutes,
    features: {
      aiConfigured: Boolean(env.GEMINI_API_KEY),
      emailTransport: isSmtpConfigured ? 'smtp' : 'log',
      googleCalendarEnabled: isGoogleCalendarConfigured,
    },
    // Demo credentials are only hinted when DEMO_MODE is explicitly true (never hardcoded in JS)
    demoAccounts: env.DEMO_MODE
      ? [
          { role: 'patient', email: 'patient@clinic.com', label: 'Demo Patient' },
          { role: 'doctor', email: 'doctor@clinic.com', label: 'Demo Doctor' },
          { role: 'admin', email: 'admin@clinic.com', label: 'Demo Admin' },
        ]
      : [],
  });
}

/**
 * Aggregate, non-PII analytics snapshot for the Insights workspace (admin/doctor only).
 * All numbers are computed dynamically from PostgreSQL.
 */
export async function getAnalyticsSummary(_req: Request, res: Response) {
  const tz = env.CLINIC_TIMEZONE;
  const sevenDaysAgo = DateTime.now()
    .setZone(tz)
    .minus({ days: 6 })
    .startOf('day')
    .toUTC()
    .toJSDate();

  const [appointments, symptomForms, doctors] = await Promise.all([
    prisma.appointment.findMany({
      where: { deleted_at: null },
      select: {
        slot_start: true,
        slot_end: true,
        status: true,
        doctor_id: true,
        doctor: { select: { name: true, doctor_profile: { select: { specialisation: true } } } },
      },
    }),
    prisma.symptomForm.findMany({
      select: { ai_summary: true, ai_source: true },
    }),
    prisma.user.findMany({
      where: { role: 'doctor', deleted_at: null },
      select: {
        id: true,
        name: true,
        doctor_profile: { select: { specialisation: true, is_active: true } },
      },
    }),
  ]);

  const total = appointments.length;
  const completed = appointments.filter((a) => a.status === 'completed').length;
  const cancelled = appointments.filter((a) => a.status === 'cancelled').length;
  const confirmed = appointments.filter((a) => a.status === 'confirmed').length;
  const noShow = appointments.filter((a) => a.status === 'no_show').length;

  const avgDurationMin =
    total === 0
      ? 30
      : Math.round(
          appointments.reduce(
            (acc, a) => acc + (a.slot_end.getTime() - a.slot_start.getTime()) / 60_000,
            0
          ) / total
        );

  const dailyVolume: Array<{ label: string; date: string; count: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const day = DateTime.now().setZone(tz).minus({ days: i });
    const start = day.startOf('day').toUTC().toJSDate();
    const end = day.endOf('day').toUTC().toJSDate();
    dailyVolume.push({
      label: day.toFormat('ccc'),
      date: day.toFormat('yyyy-LL-dd'),
      count: appointments.filter(
        (a) => a.slot_start >= start && a.slot_start <= end && a.slot_start >= sevenDaysAgo
      ).length,
    });
  }

  const specCounts = new Map<string, number>();
  for (const a of appointments) {
    const spec = a.doctor.doctor_profile?.specialisation || 'General Medicine';
    specCounts.set(spec, (specCounts.get(spec) || 0) + 1);
  }
  const specializationDemand = Array.from(specCounts.entries())
    .map(([specialisation, count]) => ({ specialisation, count }))
    .sort((a, b) => b.count - a.count);

  const urgency = { High: 0, Medium: 0, Low: 0 };
  const sourceCounts = { llm: 0, rules: 0, none: 0 };
  for (const f of symptomForms) {
    const s = f.ai_summary as { urgency?: string } | null;
    if (s?.urgency === 'High') urgency.High++;
    else if (s?.urgency === 'Medium') urgency.Medium++;
    else urgency.Low++;
    sourceCounts[f.ai_source] = (sourceCounts[f.ai_source] || 0) + 1;
  }

  return res.json({
    timezone: tz,
    totals: {
      total,
      confirmed,
      completed,
      cancelled,
      noShow,
      cancellationRate: total === 0 ? 0 : Number(((cancelled / total) * 100).toFixed(1)),
      completionRate: total === 0 ? 0 : Number(((completed / total) * 100).toFixed(1)),
      avgSlotMinutes: avgDurationMin,
    },
    dailyVolume,
    specializationDemand,
    triageUrgency: urgency,
    aiSources: sourceCounts,
    doctors: doctors.map((d) => ({
      id: d.id,
      name: formatDoctorDisplayName(d.name),
      specialisation: d.doctor_profile?.specialisation || 'General Medicine',
      active: d.doctor_profile?.is_active ?? true,
      appointments: appointments.filter((a) => a.doctor_id === d.id).length,
    })),
  });
}

export async function cronTick(_req: Request, res: Response) {
  const result = await runWorkerTick();
  return res.json({ message: 'Worker tick complete', ...result });
}

export async function cronExpireHolds(_req: Request, res: Response) {
  const result = await expireHeldSlots();
  return res.json({ message: 'Hold expiration complete', ...result });
}

export async function cronSendReminders(_req: Request, res: Response) {
  const count = await processDueMedicationReminders();
  return res.json({ message: `Processed ${count} due medication reminders.`, count });
}

export async function cronRetryNotifications(_req: Request, res: Response) {
  const result = await retryFailedNotifications();
  return res.json({ message: 'Notification retry cycle complete', ...result });
}
