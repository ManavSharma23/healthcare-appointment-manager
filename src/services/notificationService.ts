import { NotificationType, Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';
import { env, isGoogleCalendarConfigured } from '../config/env';
import { renderEmailTemplate, sendEmail } from '../utils/email';
import {
  createGoogleCalendarEventForUser,
  deleteGoogleCalendarEventForUser,
} from '../utils/googleCalendar';
import { generatePostVisitSummary, generatePreVisitSummary } from '../utils/llm';
import { formatDoctorDisplayName } from '../utils/crypto';
import { logger } from '../utils/logger';
import { getSystemConfig } from './configService';
import { PrescriptionItem } from '../types';

async function deliverAndRecordEmail(params: {
  userId: string;
  toEmail: string;
  appointmentId?: string | null;
  type: NotificationType;
  subject: string;
  html: string;
  payload: Record<string, unknown>;
}) {
  const notif = await prisma.notification.create({
    data: {
      user_id: params.userId,
      appointment_id: params.appointmentId || null,
      type: params.type,
      channel: 'email',
      status: 'pending',
      subject: params.subject,
      body_html: params.html,
      payload: params.payload as Prisma.InputJsonValue,
    },
  });

  try {
    await sendEmail(params.toEmail, params.subject, params.html);
    await prisma.notification.update({
      where: { id: notif.id },
      data: { status: 'sent', sent_at: new Date(), error_message: null },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err, notificationId: notif.id }, 'Email dispatch failed — scheduled for retry');
    await prisma.notification.update({
      where: { id: notif.id },
      data: {
        status: 'failed',
        retry_count: 1,
        error_message: message.slice(0, 500),
        next_retry_at: new Date(Date.now() + 60_000),
      },
    });
  }
}

export async function handleOutboxEvent(
  eventType: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (eventType === 'ai.pre_visit_summary') {
    const appointmentId = String(payload.appointmentId);
    const form = await prisma.symptomForm.findUnique({ where: { appointment_id: appointmentId } });
    if (!form) return;
    const { data, status, source } = await generatePreVisitSummary(form.symptoms_text);
    await prisma.symptomForm.update({
      where: { id: form.id },
      data: {
        ai_summary: data as unknown as Prisma.InputJsonValue,
        ai_status: status,
        ai_source: source,
      },
    });
    return;
  }

  if (eventType === 'ai.post_visit_summary') {
    const appointmentId = String(payload.appointmentId);
    const note = await prisma.visitNote.findUnique({ where: { appointment_id: appointmentId } });
    if (!note) return;
    const rx = Array.isArray(note.prescription)
      ? (note.prescription as unknown as PrescriptionItem[])
      : [];
    const { data, status, source } = await generatePostVisitSummary(note.doctor_notes, rx);
    await prisma.visitNote.update({
      where: { id: note.id },
      data: {
        ai_patient_summary: data.patient_summary,
        ai_follow_up: data.follow_up_steps as unknown as Prisma.InputJsonValue,
        ai_status: status,
        ai_source: source,
      },
    });
    return;
  }

  const appointmentId = payload.appointmentId ? String(payload.appointmentId) : undefined;
  const patientId = payload.patientId ? String(payload.patientId) : undefined;
  const doctorId = payload.doctorId ? String(payload.doctorId) : undefined;

  const patient = patientId
    ? await prisma.user.findUnique({
        where: { id: patientId },
        select: { id: true, name: true, email: true, timezone: true },
      })
    : null;
  const doctor = doctorId
    ? await prisma.user.findUnique({
        where: { id: doctorId },
        include: { doctor_profile: true },
      })
    : null;

  if (!patient) return;

  const tz = patient.timezone || doctor?.doctor_profile?.timezone || env.CLINIC_TIMEZONE;

  if (eventType === 'appointment.confirmed' && appointmentId) {
    const slotStart = String(payload.slotStart);
    const slotEnd = String(payload.slotEnd);

    const { subject, html } = renderEmailTemplate('appointment_confirmed', {
      patientName: patient.name,
      doctorName: doctor?.name,
      slotStart,
      timezone: tz,
    });

    await deliverAndRecordEmail({
      userId: patient.id,
      toEmail: patient.email,
      appointmentId,
      type: 'appointment_confirmed',
      subject,
      html,
      payload: { to: patient.email, doctorName: doctor?.name, slotStart, slotEnd },
    });

    // Truthful Google Calendar sync (records "skipped" if OAuth is not configured/connected)
    if (!isGoogleCalendarConfigured) {
      await prisma.calendarEvent.upsert({
        where: { appointment_id: appointmentId },
        create: {
          appointment_id: appointmentId,
          patient_synced: false,
          doctor_synced: false,
          sync_status: 'skipped',
        },
        update: { sync_status: 'skipped' },
      });
      return;
    }

    const [patientToken, doctorToken] = await Promise.all([
      prisma.calendarToken.findUnique({ where: { user_id: patient.id } }),
      doctor ? prisma.calendarToken.findUnique({ where: { user_id: doctor.id } }) : null,
    ]);

    const summary = `Consultation with ${formatDoctorDisplayName(doctor?.name || 'Doctor')}`;
    let patientEventId: string | null = null;
    let doctorEventId: string | null = null;

    if (patientToken) {
      patientEventId = await createGoogleCalendarEventForUser(
        patientToken.access_token,
        patientToken.refresh_token,
        {
          summary,
          description: 'Confirmed PulseCare appointment.',
          startISO: slotStart,
          endISO: slotEnd,
          timezone: tz,
        }
      );
    }

    if (doctorToken) {
      doctorEventId = await createGoogleCalendarEventForUser(
        doctorToken.access_token,
        doctorToken.refresh_token,
        {
          summary: `Patient Visit: ${patient.name}`,
          description: 'Confirmed PulseCare appointment.',
          startISO: slotStart,
          endISO: slotEnd,
          timezone: doctor?.doctor_profile?.timezone || tz,
        }
      );
    }

    const syncStatus =
      patientEventId && doctorEventId
        ? 'synced'
        : patientEventId || doctorEventId
          ? 'partial'
          : 'skipped';

    await prisma.calendarEvent.upsert({
      where: { appointment_id: appointmentId },
      create: {
        appointment_id: appointmentId,
        google_event_id: patientEventId || doctorEventId,
        patient_event_id: patientEventId,
        doctor_event_id: doctorEventId,
        patient_synced: Boolean(patientEventId),
        doctor_synced: Boolean(doctorEventId),
        sync_status: syncStatus,
      },
      update: {
        google_event_id: patientEventId || doctorEventId,
        patient_event_id: patientEventId,
        doctor_event_id: doctorEventId,
        patient_synced: Boolean(patientEventId),
        doctor_synced: Boolean(doctorEventId),
        sync_status: syncStatus,
      },
    });
    return;
  }

  if (
    (eventType === 'appointment.cancelled' || eventType === 'leave.conflict') &&
    appointmentId
  ) {
    const type: NotificationType =
      eventType === 'leave.conflict' ? 'leave_conflict' : 'appointment_cancelled';
    const { subject, html } = renderEmailTemplate(type, {
      patientName: patient.name,
      doctorName: doctor?.name,
      slotStart: String(payload.slotStart || ''),
      timezone: tz,
      reason: String(payload.reason || 'Cancelled by clinic'),
    });

    await deliverAndRecordEmail({
      userId: patient.id,
      toEmail: patient.email,
      appointmentId,
      type,
      subject,
      html,
      payload,
    });

    // Remove associated Google Calendar events if present
    const calEvent = await prisma.calendarEvent.findUnique({
      where: { appointment_id: appointmentId },
    });
    if (calEvent && calEvent.sync_status !== 'deleted') {
      const [patientToken, doctorToken] = await Promise.all([
        calEvent.patient_event_id
          ? prisma.calendarToken.findUnique({ where: { user_id: patient.id } })
          : null,
        calEvent.doctor_event_id && doctor
          ? prisma.calendarToken.findUnique({ where: { user_id: doctor.id } })
          : null,
      ]);

      if (calEvent.patient_event_id && patientToken) {
        await deleteGoogleCalendarEventForUser(
          patientToken.access_token,
          patientToken.refresh_token,
          calEvent.patient_event_id
        );
      }
      if (calEvent.doctor_event_id && doctorToken) {
        await deleteGoogleCalendarEventForUser(
          doctorToken.access_token,
          doctorToken.refresh_token,
          calEvent.doctor_event_id
        );
      }
      await prisma.calendarEvent.update({
        where: { id: calEvent.id },
        data: { sync_status: 'deleted', patient_synced: false, doctor_synced: false },
      });
    }
    return;
  }

  if (eventType === 'waitlist.slot_opened') {
    const preferredDate = String(payload.preferredDate || '');
    const { subject, html } = renderEmailTemplate('waitlist_slot_opened', {
      patientName: patient.name,
      doctorName: doctor?.name,
      preferredDate,
      timezone: tz,
    });

    await deliverAndRecordEmail({
      userId: patient.id,
      toEmail: patient.email,
      appointmentId: payload.releasedAppointmentId
        ? String(payload.releasedAppointmentId)
        : null,
      type: 'waitlist_slot_opened',
      subject,
      html,
      payload,
    });
  }
}

/**
 * Retries both:
 * - failed notifications whose exponential backoff window has elapsed, AND
 * - pending notifications manually re-queued by an admin (retry_count = 0, next_retry_at <= now).
 * Re-sends the ORIGINAL stored subject and HTML body, and transitions to terminal `dead` state
 * once max_retry_attempts is exhausted.
 */
export async function retryFailedNotifications(): Promise<{
  sent: number;
  failed: number;
  dead: number;
}> {
  const config = await getSystemConfig();
  const maxAttempts = config.max_retry_attempts;
  const now = new Date();

  const candidates = await prisma.notification.findMany({
    where: {
      channel: 'email',
      status: { in: ['pending', 'failed'] },
      next_retry_at: { lte: now },
      retry_count: { lt: maxAttempts },
    },
    include: {
      user: { select: { email: true } },
    },
    take: 50,
  });

  let sent = 0;
  let failed = 0;
  let dead = 0;

  for (const notif of candidates) {
    const payload = (notif.payload ?? {}) as Record<string, unknown>;
    const to = typeof payload.to === 'string' ? payload.to : notif.user.email;
    const subject = notif.subject || 'PulseCare Notification';
    const html = notif.body_html || '<p>Your appointment status has been updated.</p>';

    try {
      await sendEmail(to, subject, html);
      await prisma.notification.update({
        where: { id: notif.id },
        data: { status: 'sent', sent_at: new Date(), next_retry_at: null, error_message: null },
      });
      sent++;
    } catch (err) {
      const nextCount = notif.retry_count + 1;
      const isDead = nextCount >= maxAttempts;
      const backoffMinutes = nextCount === 1 ? 1 : nextCount === 2 ? 5 : 15;
      const message = err instanceof Error ? err.message : String(err);

      await prisma.notification.update({
        where: { id: notif.id },
        data: {
          retry_count: nextCount,
          status: isDead ? 'dead' : 'failed',
          error_message: message.slice(0, 500),
          next_retry_at: isDead ? null : new Date(Date.now() + backoffMinutes * 60_000),
        },
      });
      if (isDead) dead++;
      else failed++;
    }
  }

  return { sent, failed, dead };
}
