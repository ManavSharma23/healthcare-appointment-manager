import { DateTime } from 'luxon';
import { WorkingHours } from '../types';

export interface GeneratedSlot {
  slot_start: string; // UTC ISO
  slot_end: string; // UTC ISO
  local_time: string; // HH:mm in doctor's timezone
  timezone: string;
}

export interface SlotGenerationInput {
  date: string; // YYYY-MM-DD in clinic/doctor timezone
  timezone: string; // IANA timezone, e.g. Asia/Kolkata, America/New_York
  workingHours: WorkingHours;
  slotDurationMin: number;
  breakStart?: string | null;
  breakEnd?: string | null;
}

function parseHHmm(value: string): { hour: number; minute: number } {
  const [h, m] = value.split(':').map(Number);
  return { hour: h, minute: m };
}

/**
 * Computes UTC day bounds [startUtc, endUtc] corresponding to a calendar date (YYYY-MM-DD)
 * inside the given IANA timezone (DST-safe).
 */
export function getDayBoundsUtc(date: string, timezone: string): { start: Date; end: Date } {
  const dayStart = DateTime.fromISO(date, { zone: timezone }).startOf('day');
  const dayEnd = dayStart.endOf('day');
  return {
    start: dayStart.toUTC().toJSDate(),
    end: dayEnd.toUTC().toJSDate(),
  };
}

/**
 * Formats a UTC instant as a local YYYY-MM-DD string in the given IANA timezone.
 */
export function toLocalDateString(instant: Date, timezone: string): string {
  return DateTime.fromJSDate(instant).setZone(timezone).toFormat('yyyy-LL-dd');
}

/**
 * Parses a YYYY-MM-DD string into a UTC midnight Date suitable for Prisma `@db.Date` columns.
 */
export function toDbDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export function fromDbDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Single source of truth for slot grid generation.
 * Used by BOTH GET /patients/doctors/:id/slots and POST /patients/appointments (hold creation)
 * so rules (timezone, break window, DST, grid alignment) can never drift.
 */
export function generateDoctorSlotsForDate(input: SlotGenerationInput): GeneratedSlot[] {
  const { date, timezone, workingHours, slotDurationMin, breakStart, breakEnd } = input;
  const { hour: startH, minute: startM } = parseHHmm(workingHours.start || '09:00');
  const { hour: endH, minute: endM } = parseHHmm(workingHours.end || '17:00');

  const baseDay = DateTime.fromISO(date, { zone: timezone });
  if (!baseDay.isValid) {
    return [];
  }

  let cursor = baseDay.set({ hour: startH, minute: startM, second: 0, millisecond: 0 });
  const dayEnd = baseDay.set({ hour: endH, minute: endM, second: 0, millisecond: 0 });

  let breakRange: { start: DateTime; end: DateTime } | null = null;
  if (breakStart && breakEnd && breakEnd > breakStart) {
    const bs = parseHHmm(breakStart);
    const be = parseHHmm(breakEnd);
    breakRange = {
      start: baseDay.set({ hour: bs.hour, minute: bs.minute, second: 0, millisecond: 0 }),
      end: baseDay.set({ hour: be.hour, minute: be.minute, second: 0, millisecond: 0 }),
    };
  }

  const slots: GeneratedSlot[] = [];

  while (cursor.plus({ minutes: slotDurationMin }) <= dayEnd) {
    const slotEnd = cursor.plus({ minutes: slotDurationMin });

    // Skip slots overlapping the doctor's configured break window (e.g. 13:00-14:00)
    const overlapsBreak =
      breakRange !== null && cursor < breakRange.end && slotEnd > breakRange.start;

    if (!overlapsBreak) {
      slots.push({
        slot_start: cursor.toUTC().toISO()!,
        slot_end: slotEnd.toUTC().toISO()!,
        local_time: cursor.toFormat('HH:mm'),
        timezone,
      });
    }

    cursor = slotEnd;
  }

  return slots;
}
