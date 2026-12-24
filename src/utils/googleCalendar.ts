import { google } from 'googleapis';
import { DateTime } from 'luxon';
import { env, isGoogleCalendarConfigured } from '../config/env';
import { decryptSecret, formatDoctorDisplayName } from './crypto';
import { logger } from './logger';

export function getOAuth2Client() {
  if (!isGoogleCalendarConfigured) {
    throw new Error('Google Calendar OAuth is not configured');
  }
  return new google.auth.OAuth2(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    env.GOOGLE_REDIRECT_URI
  );
}

export function generateAuthUrl(state: string): string {
  const oauth2Client = getOAuth2Client();
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://www.googleapis.com/auth/calendar.events'],
    state,
  });
}

export async function createGoogleCalendarEventForUser(
  encryptedAccessToken: string,
  encryptedRefreshToken: string | null,
  eventData: {
    summary: string;
    description: string;
    startISO: string;
    endISO: string;
    timezone: string;
  }
): Promise<string | null> {
  if (!isGoogleCalendarConfigured || !encryptedAccessToken) {
    return null;
  }

  const oauth2Client = getOAuth2Client();
  oauth2Client.setCredentials({
    access_token: decryptSecret(encryptedAccessToken),
    refresh_token: encryptedRefreshToken ? decryptSecret(encryptedRefreshToken) : undefined,
  });

  const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
  const res = await calendar.events.insert({
    calendarId: 'primary',
    requestBody: {
      summary: eventData.summary,
      description: eventData.description,
      start: { dateTime: eventData.startISO, timeZone: eventData.timezone },
      end: { dateTime: eventData.endISO, timeZone: eventData.timezone },
    },
  });

  return res.data.id || null;
}

export async function deleteGoogleCalendarEventForUser(
  encryptedAccessToken: string,
  encryptedRefreshToken: string | null,
  eventId: string
): Promise<boolean> {
  if (!isGoogleCalendarConfigured || !encryptedAccessToken || !eventId) {
    return false;
  }

  try {
    const oauth2Client = getOAuth2Client();
    oauth2Client.setCredentials({
      access_token: decryptSecret(encryptedAccessToken),
      refresh_token: encryptedRefreshToken ? decryptSecret(encryptedRefreshToken) : undefined,
    });

    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
    await calendar.events.delete({
      calendarId: 'primary',
      eventId,
    });
    return true;
  } catch (err) {
    logger.warn({ err, eventId }, 'Failed to delete Google Calendar event');
    return false;
  }
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * Generates a dependency-free RFC 5545 .ics calendar invite download.
 */
export function generateAppointmentIcs(params: {
  appointmentId: string;
  doctorName: string;
  patientName: string;
  specialisation?: string;
  slotStart: Date;
  slotEnd: Date;
}): string {
  const fmt = (d: Date) => DateTime.fromJSDate(d).toUTC().toFormat("yyyyLLdd'T'HHmmss'Z'");
  const title = `Appointment with ${formatDoctorDisplayName(params.doctorName)}`;
  const description = params.specialisation
    ? `${params.specialisation} consultation booked via PulseCare for ${params.patientName}.`
    : `Consultation booked via PulseCare for ${params.patientName}.`;

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PulseCare//Clinical Appointment Manager//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${params.appointmentId}@pulsecare.local`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(params.slotStart)}`,
    `DTEND:${fmt(params.slotEnd)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
