import nodemailer from 'nodemailer';
import { DateTime } from 'luxon';
import { env, isSmtpConfigured } from '../config/env';
import { escapeHtml, formatDoctorDisplayName } from './crypto';
import { logger } from './logger';

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (!isSmtpConfigured) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

export function formatTimeForUser(isoOrDate: Date | string, timezone?: string | null): string {
  const tz = timezone || env.CLINIC_TIMEZONE;
  const dt =
    isoOrDate instanceof Date ? DateTime.fromJSDate(isoOrDate) : DateTime.fromISO(isoOrDate);
  return `${dt.setZone(tz).toFormat("ccc, dd LLL yyyy 'at' hh:mm a")} (${tz})`;
}

export function renderEmailTemplate(
  type:
    | 'appointment_confirmed'
    | 'appointment_cancelled'
    | 'leave_conflict'
    | 'waitlist_slot_opened'
    | 'reminder'
    | 'hold_expired',
  params: {
    patientName?: string;
    doctorName?: string;
    slotStart?: Date | string;
    timezone?: string | null;
    reason?: string;
    preferredDate?: string;
    medicine?: string;
    dosage?: string | null;
    frequency?: string;
  }
): { subject: string; html: string } {
  const docName = params.doctorName
    ? escapeHtml(formatDoctorDisplayName(params.doctorName))
    : 'your doctor';
  const patName = params.patientName ? escapeHtml(params.patientName) : 'Patient';
  const formattedTime = params.slotStart
    ? escapeHtml(formatTimeForUser(params.slotStart, params.timezone))
    : '';
  const safeReason = params.reason ? escapeHtml(params.reason) : 'No additional reason provided.';

  const wrap = (title: string, body: string) => `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px;color:#0f172a;">
      <h2 style="margin:0 0 12px;color:#0f766e;">${escapeHtml(title)}</h2>
      ${body}
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0 12px;" />
      <p style="font-size:12px;color:#64748b;margin:0;">PulseCare Demo Platform — Portfolio demonstration only; do not enter real medical data.</p>
    </div>`;

  switch (type) {
    case 'appointment_confirmed':
      return {
        subject: `Appointment Confirmed — ${formatDoctorDisplayName(params.doctorName || 'Clinic')}`,
        html: wrap(
          'Appointment Confirmed',
          `<p>Hi ${patName},</p><p>Your appointment with <strong>${docName}</strong> is confirmed for <strong>${formattedTime}</strong>.</p>`
        ),
      };
    case 'appointment_cancelled':
      return {
        subject: `Appointment Cancelled — ${formatDoctorDisplayName(params.doctorName || 'Clinic')}`,
        html: wrap(
          'Appointment Cancelled',
          `<p>Hi ${patName},</p><p>Your appointment with <strong>${docName}</strong> (${formattedTime}) has been cancelled.</p><p><strong>Reason:</strong> ${safeReason}</p>`
        ),
      };
    case 'leave_conflict':
      return {
        subject: `Action Needed: Appointment Reschedule — ${formatDoctorDisplayName(params.doctorName || 'Clinic')}`,
        html: wrap(
          'Doctor Leave Conflict',
          `<p>Hi ${patName},</p><p>Unfortunately <strong>${docName}</strong> is unavailable on <strong>${formattedTime}</strong>, so your appointment was cancelled.</p><p><strong>Reason:</strong> ${safeReason}</p><p>Please sign in to choose a new slot.</p>`
        ),
      };
    case 'waitlist_slot_opened':
      return {
        subject: `A slot opened on ${params.preferredDate || 'your preferred date'}`,
        html: wrap(
          'Waitlist Slot Available',
          `<p>Hi ${patName},</p><p>A slot with <strong>${docName}</strong> on <strong>${escapeHtml(params.preferredDate || '')}</strong> just opened up.</p><p>Log in soon to claim it before the offer expires.</p>`
        ),
      };
    case 'reminder':
      return {
        subject: `Medication Reminder: ${params.medicine || 'Prescription'}`,
        html: wrap(
          'Medication Reminder',
          `<p>Hi ${patName},</p><p>Reminder to take <strong>${escapeHtml(params.medicine || '')}</strong>${params.dosage ? ` (${escapeHtml(params.dosage)})` : ''} — schedule: <strong>${escapeHtml((params.frequency || 'daily').replace(/_/g, ' '))}</strong>.</p>`
        ),
      };
    case 'hold_expired':
      return {
        subject: 'Your temporary slot hold expired',
        html: wrap(
          'Slot Hold Expired',
          `<p>Hi ${patName},</p><p>Your temporary hold with <strong>${docName}</strong> (${formattedTime}) expired before confirmation and has been released.</p>`
        ),
      };
  }
}

export async function sendEmail(
  to: string,
  subject: string,
  html: string
): Promise<{ mode: 'smtp' | 'log'; messageId: string }> {
  const client = getTransporter();
  if (!client) {
    // Explicit log-only demo transport when SMTP credentials are not configured.
    const messageId = `log-${Date.now()}`;
    logger.info({ to, subject, messageId }, '[EMAIL LOG-ONLY TRANSPORT]');
    return { mode: 'log', messageId };
  }

  const info = await client.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject,
    html,
  });

  return { mode: 'smtp', messageId: info.messageId };
}
