import { Prisma, ReminderFrequency } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { PrescriptionItem } from '../types';
import { renderEmailTemplate, sendEmail } from '../utils/email';
import { logger } from '../utils/logger';

function parseDurationDays(duration: string): number | null {
  const m = duration
    .trim()
    .toLowerCase()
    .match(/(\d+)\s*(day|days|d|week|weeks|w|month|months|m)\b/);
  if (!m) return null;
  const qty = Number(m[1]);
  const unit = m[2];
  if (unit.startsWith('w')) return qty * 7;
  if (unit.startsWith('m')) return qty * 30;
  return qty;
}

export function computeNextReminderTime(
  from: Date,
  frequency: ReminderFrequency,
  timezone: string
): Date | null {
  const dt = DateTime.fromJSDate(from).setZone(timezone);
  switch (frequency) {
    case 'once':
      return null;
    case 'daily':
      return dt.plus({ days: 1 }).toUTC().toJSDate();
    case 'twice_daily':
      return dt.plus({ hours: 12 }).toUTC().toJSDate();
    case 'three_times_daily':
      return dt.plus({ hours: 8 }).toUTC().toJSDate();
    case 'weekly':
      return dt.plus({ weeks: 1 }).toUTC().toJSDate();
    case 'as_needed':
      return null;
  }
}

/**
 * Replaces medication reminders for an appointment atomically so re-submitting notes
 * never creates duplicate reminders.
 */
export async function replaceMedicationReminders(
  tx: Prisma.TransactionClient,
  appointmentId: string,
  prescription: PrescriptionItem[],
  patientTimezone?: string | null
) {
  await tx.medicationReminder.deleteMany({ where: { appointment_id: appointmentId } });

  if (!prescription.length) return;

  const tz = patientTimezone || env.CLINIC_TIMEZONE;
  const now = DateTime.now().setZone(tz);

  const data = prescription.map((item) => {
    const durationDays = parseDurationDays(item.duration);
    const endsAt = durationDays
      ? now.plus({ days: durationDays }).endOf('day').toUTC().toJSDate()
      : null;
    const firstSend =
      item.frequency === 'as_needed'
        ? now.plus({ days: 365 }).toUTC().toJSDate()
        : (computeNextReminderTime(now.toUTC().toJSDate(), item.frequency, tz) ??
          now.plus({ hours: 1 }).toUTC().toJSDate());

    return {
      appointment_id: appointmentId,
      medicine: item.medicine,
      dosage: item.dosage,
      frequency: item.frequency as ReminderFrequency,
      duration_days: durationDays,
      ends_at: endsAt,
      next_send_at: firstSend,
      status: item.frequency === 'as_needed' ? ('done' as const) : ('active' as const),
    };
  });

  await tx.medicationReminder.createMany({ data });
}

export async function processDueMedicationReminders(): Promise<number> {
  const now = new Date();
  const due = await prisma.medicationReminder.findMany({
    where: {
      status: 'active',
      next_send_at: { lte: now },
    },
    include: {
      appointment: {
        include: {
          patient: { select: { id: true, name: true, email: true, timezone: true } },
        },
      },
    },
    take: 50,
  });

  let processed = 0;

  for (const rem of due) {
    const patient = rem.appointment.patient;
    const tz = patient.timezone || env.CLINIC_TIMEZONE;

    if (rem.ends_at && rem.ends_at <= now) {
      await prisma.medicationReminder.update({
        where: { id: rem.id },
        data: { status: 'done' },
      });
      continue;
    }

    const { subject, html } = renderEmailTemplate('reminder', {
      patientName: patient.name,
      medicine: rem.medicine,
      dosage: rem.dosage,
      frequency: rem.frequency,
      timezone: tz,
    });

    try {
      await sendEmail(patient.email, subject, html);
      await prisma.notification.create({
        data: {
          user_id: patient.id,
          appointment_id: rem.appointment_id,
          type: 'reminder',
          channel: 'email',
          status: 'sent',
          subject,
          body_html: html,
          sent_at: now,
          payload: { medicine: rem.medicine, dosage: rem.dosage, frequency: rem.frequency },
        },
      });

      const nextSend = computeNextReminderTime(now, rem.frequency, tz);
      const isDone = !nextSend || (rem.ends_at !== null && nextSend > rem.ends_at);

      await prisma.medicationReminder.update({
        where: { id: rem.id },
        data: {
          last_sent_at: now,
          next_send_at: nextSend || now,
          status: isDone ? 'done' : 'active',
        },
      });
      processed++;
    } catch (err) {
      logger.error({ err, reminderId: rem.id }, 'Failed to send medication reminder');
      await prisma.medicationReminder.update({
        where: { id: rem.id },
        data: { status: 'failed' },
      });
    }
  }

  return processed;
}
