import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { prisma } from '../db/prisma';
import { env, isGoogleCalendarConfigured, isSmtpConfigured } from '../config/env';
import { expireHeldSlots } from '../services/bookingService';
import { processDueMedicationReminders } from '../services/reminderService';
import { retryFailedNotifications } from '../services/notificationService';
import { runWorkerTick } from '../services/workerService';
import { getSystemConfig } from '../services/configService';
import { formatDoctorDisplayName } from '../utils/crypto';
import { buildCsv } from '../utils/csv';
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
  let announcementText: string | null = null;
  try {
    const cfg = await getSystemConfig();
    maintenanceMode = cfg.system_maintenance_mode;
    holdTtlMinutes = cfg.hold_ttl_minutes;
    announcementText = cfg.announcement_text;
  } catch {
    // Allow landing page to load even if DB is starting up
  }

  return res.json({
    demoMode: env.DEMO_MODE,
    clinicTimezone: env.CLINIC_TIMEZONE,
    maintenanceMode,
    holdTtlMinutes,
    announcementText,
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
 * Supports ?days=7|30 and ?format=csv. All numbers are computed dynamically from PostgreSQL.
 */
export async function getAnalyticsSummary(req: AuthenticatedRequest, res: Response) {
  const tz = env.CLINIC_TIMEZONE;
  const days = Number(req.query.days) === 30 ? 30 : 7;
  const nowInTz = DateTime.now().setZone(tz);
  const rangeStartDt = nowInTz.minus({ days: days - 1 }).startOf('day');
  const rangeStart = rangeStartDt.toUTC().toJSDate();
  const rangeEnd = nowInTz.endOf('day').toUTC().toJSDate();

  const isDoctor = req.user?.role === 'doctor';
  const doctorScope = isDoctor && req.user?.userId ? { doctor_id: req.user.userId } : {};
  const windowWhere = {
    deleted_at: null,
    slot_start: { gte: rangeStart, lte: rangeEnd },
    ...doctorScope,
  };

  const [appointments, symptomForms, heldAttention, doctors] = await Promise.all([
    prisma.appointment.findMany({
      where: windowWhere,
      select: {
        id: true,
        slot_start: true,
        slot_end: true,
        status: true,
        doctor_id: true,
        patient: { select: { name: true } },
        doctor: { select: { name: true, doctor_profile: { select: { specialisation: true } } } },
      },
      orderBy: { slot_start: 'asc' },
    }),
    prisma.symptomForm.findMany({
      where: { appointment: windowWhere },
      select: { ai_summary: true, ai_source: true },
    }),
    prisma.appointment.findMany({
      where: { deleted_at: null, status: 'held', ...doctorScope },
      select: {
        id: true,
        slot_start: true,
        patient: { select: { name: true } },
        doctor: { select: { name: true } },
      },
      orderBy: { slot_start: 'asc' },
      take: 5,
    }),
    prisma.user.findMany({
      where: {
        role: 'doctor',
        deleted_at: null,
        ...(isDoctor && req.user?.userId ? { id: req.user.userId } : {}),
      },
      select: {
        id: true,
        name: true,
        doctor_profile: { select: { specialisation: true, is_active: true } },
      },
    }),
  ]);

  if (req.query.format === 'csv') {
    const csv = buildCsv(
      ['ID', 'Date', 'Time', 'Timezone', 'Status', 'Doctor', 'Specialisation', 'DurationMin'],
      appointments.map((a) => {
        const dt = DateTime.fromJSDate(a.slot_start).setZone(tz);
        const dur = Math.round((a.slot_end.getTime() - a.slot_start.getTime()) / 60_000);
        return [
          a.id,
          dt.toFormat('yyyy-LL-dd'),
          dt.toFormat('HH:mm'),
          tz,
          a.status,
          formatDoctorDisplayName(a.doctor.name),
          a.doctor.doctor_profile?.specialisation || 'General Medicine',
          dur,
        ];
      })
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="pulsecare-insights-${days}d-${nowInTz.toFormat('yyyy-LL-dd')}.csv"`
    );
    return res.status(200).send(csv);
  }

  const total = appointments.length;
  const completed = appointments.filter((a) => a.status === 'completed').length;
  const cancelled = appointments.filter((a) => a.status === 'cancelled').length;
  const confirmed = appointments.filter((a) => a.status === 'confirmed').length;
  const held = appointments.filter((a) => a.status === 'held').length;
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

  const dailyVolume: Array<{ label: string; subLabel: string; date: string; count: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = nowInTz.minus({ days: i });
    const start = day.startOf('day').toUTC().toJSDate();
    const end = day.endOf('day').toUTC().toJSDate();
    dailyVolume.push({
      label: days === 7 ? day.toFormat('ccc d') : day.toFormat('d MMM'),
      subLabel: day.toFormat('ccc'),
      date: day.toFormat('yyyy-LL-dd'),
      count: appointments.filter((a) => a.slot_start >= start && a.slot_start <= end).length,
    });
  }

  const rangeLabel = `${rangeStartDt.toFormat('d MMM')}–${nowInTz.toFormat('d MMM')}`;
  const rangeFullLabel = `${rangeStartDt.toFormat('d MMM')} to ${nowInTz.toFormat('d MMM yyyy')}`;

  const specCounts = new Map<string, number>();
  const timeCounts = new Map<string, number>();
  for (const a of appointments) {
    const spec = a.doctor.doctor_profile?.specialisation || 'General Medicine';
    specCounts.set(spec, (specCounts.get(spec) || 0) + 1);
    const localTime = DateTime.fromJSDate(a.slot_start).setZone(tz).toFormat('HH:mm');
    timeCounts.set(localTime, (timeCounts.get(localTime) || 0) + 1);
  }
  const specializationDemand = Array.from(specCounts.entries())
    .map(([specialisation, count]) => ({ specialisation, count }))
    .sort((a, b) => b.count - a.count);

  const busiestTimes = Array.from(timeCounts.entries())
    .map(([time, count]) => ({ time, count }))
    .sort((a, b) => b.count - a.count || a.time.localeCompare(b.time))
    .slice(0, 5);

  const urgency = { High: 0, Medium: 0, Low: 0 };
  const sourceCounts = { llm: 0, rules: 0, none: 0 };
  for (const f of symptomForms) {
    const s = f.ai_summary as { urgency?: string } | null;
    if (s?.urgency === 'High') urgency.High++;
    else if (s?.urgency === 'Medium') urgency.Medium++;
    else urgency.Low++;
    sourceCounts[f.ai_source] = (sourceCounts[f.ai_source] || 0) + 1;
  }

  const attention = heldAttention.map((a) => {
    const dt = DateTime.fromJSDate(a.slot_start).setZone(tz);
    return {
      id: a.id,
      patientName: a.patient.name,
      doctorName: formatDoctorDisplayName(a.doctor.name),
      date: dt.toFormat('yyyy-LL-dd'),
      displayTime: `${dt.toFormat('d MMM')} at ${dt.toFormat('HH:mm')}`,
    };
  });

  return res.json({
    timezone: tz,
    scopedToDoctor: isDoctor,
    days,
    rangeLabel,
    rangeFullLabel,
    totals: {
      total,
      confirmed,
      completed,
      held,
      cancelled,
      noShow,
      cancellationRate: total === 0 ? 0 : Number(((cancelled / total) * 100).toFixed(0)),
      completionRate: total === 0 ? 0 : Number(((completed / total) * 100).toFixed(0)),
      avgSlotMinutes: avgDurationMin,
    },
    statusBreakdown: { completed, confirmed, held, cancelled, noShow },
    dailyVolume,
    specializationDemand,
    busiestTimes,
    triageUrgency: urgency,
    aiSources: sourceCounts,
    attention,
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
