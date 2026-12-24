import { describe, it, expect } from 'vitest';
import {
  generateDoctorSlotsForDate,
  getDayBoundsUtc,
  toLocalDateString,
} from '../src/services/slotService';
import { canTransition, assertValidTransition } from '../src/services/appointmentStateMachine';
import { buildCsv, escapeCsvCell } from '../src/utils/csv';
import {
  decryptSecret,
  encryptSecret,
  escapeHtml,
  formatDoctorDisplayName,
  stripDoctorPrefix,
  timingSafeEqualStr,
} from '../src/utils/crypto';
import { generateAppointmentIcs } from '../src/utils/googleCalendar';
import { generatePreVisitSummary } from '../src/utils/llm';
import { computeNextReminderTime } from '../src/services/reminderService';
import {
  CreateDoctorSchema,
  RegisterSchema,
  SubmitSymptomsSchema,
} from '../src/utils/validationSchemas';
import { renderEmailTemplate } from '../src/utils/email';

describe('slotService — timezone & break window logic', () => {
  it('generates Asia/Kolkata slots converted correctly to UTC and skips lunch break', () => {
    const slots = generateDoctorSlotsForDate({
      date: '2027-01-15',
      timezone: 'Asia/Kolkata',
      workingHours: { start: '09:00', end: '15:00' },
      slotDurationMin: 30,
      breakStart: '13:00',
      breakEnd: '14:00',
    });

    // 09:00 IST === 03:30 UTC
    expect(slots[0].local_time).toBe('09:00');
    expect(slots[0].slot_start).toBe('2027-01-15T03:30:00.000Z');
    expect(slots[0].timezone).toBe('Asia/Kolkata');

    // Break window 13:00-14:00 excluded
    const localTimes = slots.map((s) => s.local_time);
    expect(localTimes).not.toContain('13:00');
    expect(localTimes).not.toContain('13:30');
    expect(localTimes).toContain('12:30');
    expect(localTimes).toContain('14:00');
    expect(slots.length).toBe(10); // 6h minus 1h break = 5h = 10 x 30m slots
  });

  it('handles DST transitions accurately in America/New_York', () => {
    // Winter (EST = UTC-5) vs Summer (EDT = UTC-4)
    const winter = generateDoctorSlotsForDate({
      date: '2027-01-15',
      timezone: 'America/New_York',
      workingHours: { start: '09:00', end: '10:00' },
      slotDurationMin: 30,
    });
    const summer = generateDoctorSlotsForDate({
      date: '2027-07-15',
      timezone: 'America/New_York',
      workingHours: { start: '09:00', end: '10:00' },
      slotDurationMin: 30,
    });

    expect(winter[0].slot_start).toBe('2027-01-15T14:00:00.000Z');
    expect(summer[0].slot_start).toBe('2027-07-15T13:00:00.000Z');
  });

  it('computes UTC day bounds for IST date properly', () => {
    const bounds = getDayBoundsUtc('2027-01-15', 'Asia/Kolkata');
    expect(bounds.start.toISOString()).toBe('2027-01-14T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2027-01-15T18:29:59.999Z');
    expect(toLocalDateString(bounds.start, 'Asia/Kolkata')).toBe('2027-01-15');
  });
});

describe('appointmentStateMachine', () => {
  it('allows only valid lifecycle transitions', () => {
    expect(canTransition('held', 'confirmed')).toBe(true);
    expect(canTransition('held', 'cancelled')).toBe(true);
    expect(canTransition('confirmed', 'completed')).toBe(true);
    expect(canTransition('confirmed', 'no_show')).toBe(true);
    expect(canTransition('cancelled', 'confirmed')).toBe(false);
    expect(canTransition('completed', 'cancelled')).toBe(false);
    expect(() => assertValidTransition('completed', 'held')).toThrow(/Cannot transition/);
  });
});

describe('security utils — crypto, CSV, HTML escaping, names', () => {
  it('round-trips AES-256-GCM secrets', () => {
    const encrypted = encryptSecret('oauth-secret-access-token');
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain('oauth-secret-access-token');
    expect(decryptSecret(encrypted)).toBe('oauth-secret-access-token');
  });

  it('performs timing-safe string equality', () => {
    expect(timingSafeEqualStr('abc123', 'abc123')).toBe(true);
    expect(timingSafeEqualStr('abc123', 'abc124')).toBe(false);
    expect(timingSafeEqualStr('short', 'much-longer-string')).toBe(false);
  });

  it('neutralizes CSV formula injection and escapes quotes', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(escapeCsvCell('+cmd|"/c calc"')).toBe('"\'+cmd|""/c calc"""');
    expect(escapeCsvCell('@evil')).toBe('"\'@evil"');
    const csv = buildCsv(['A', 'B'], [['ok', '-1+1']]);
    expect(csv).toBe('"A","B"\n"ok","\' -1+1"'.replace("' -1+1", "'-1+1"));
  });

  it('escapes HTML and avoids duplicate Dr. prefixes', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'
    );
    expect(formatDoctorDisplayName('Dr. Sarah Jenkins')).toBe('Dr. Sarah Jenkins');
    expect(formatDoctorDisplayName('Sarah Jenkins')).toBe('Dr. Sarah Jenkins');
    expect(stripDoctorPrefix('Dr. Sarah Jenkins')).toBe('Sarah Jenkins');
  });
});

describe('validationSchemas', () => {
  it('strips role field on public registration and rejects weak passwords', () => {
    const ok = RegisterSchema.safeParse({
      name: 'Alice',
      email: '  Alice@Example.COM ',
      password: 'StrongPassword1',
      role: 'admin',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.email).toBe('alice@example.com');
      expect((ok.data as Record<string, unknown>).role).toBeUndefined();
    }

    const weak = RegisterSchema.safeParse({
      name: 'Bob',
      email: 'bob@example.com',
      password: 'short',
    });
    expect(weak.success).toBe(false);
  });

  it('rejects invalid working hours where end <= start', () => {
    const bad = CreateDoctorSchema.safeParse({
      name: 'Dr Test',
      email: 't@clinic.com',
      password: 'ValidPassword1',
      specialisation: 'Cardiology',
      working_hours: { start: '17:00', end: '09:00' },
    });
    expect(bad.success).toBe(false);
  });

  it('rejects overly short symptom text', () => {
    expect(SubmitSymptomsSchema.safeParse({ symptoms: 'hi' }).success).toBe(false);
  });
});

describe('LLM fallback, email templates, ICS, reminders', () => {
  it('flags red-flag symptoms as High urgency with rules source when LLM key absent', async () => {
    const res = await generatePreVisitSummary(
      'I have sudden severe chest pain and shortness of breath'
    );
    expect(res.source).toBe('rules');
    expect(res.data.urgency).toBe('High');
    expect(res.data.disclaimer).toContain('not a medical diagnosis');
  });

  it('does not falsely match "ahead" as "headache"', async () => {
    const res = await generatePreVisitSummary('Booking ahead for a routine annual wellness visit');
    expect(res.source).toBe('rules');
    expect(res.data.urgency).toBe('Low');
  });

  it('renders HTML-escaped emails without double Dr. prefix', () => {
    const tpl = renderEmailTemplate('appointment_confirmed', {
      patientName: '<b>Eve</b>',
      doctorName: 'Dr. Sarah Jenkins',
      slotStart: '2027-01-15T03:30:00.000Z',
      timezone: 'Asia/Kolkata',
    });
    expect(tpl.subject).toBe('Appointment Confirmed — Dr. Sarah Jenkins');
    expect(tpl.html).not.toContain('Dr. Dr.');
    expect(tpl.html).not.toContain('<b>Eve</b>');
    expect(tpl.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
  });

  it('generates valid RFC 5545 .ics calendar payload', () => {
    const ics = generateAppointmentIcs({
      appointmentId: '12345678-1234-1234-1234-123456789012',
      doctorName: 'Dr. Sarah Jenkins',
      patientName: 'Jane Doe',
      specialisation: 'Cardiology',
      slotStart: new Date('2027-01-15T03:30:00.000Z'),
      slotEnd: new Date('2027-01-15T04:00:00.000Z'),
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:Appointment with Dr. Sarah Jenkins');
    expect(ics).toContain('DTSTART:20270115T033000Z');
  });

  it('computes reminder schedule accurately', () => {
    const base = new Date('2027-01-15T03:30:00.000Z');
    expect(computeNextReminderTime(base, 'once', 'Asia/Kolkata')).toBeNull();
    expect(computeNextReminderTime(base, 'daily', 'Asia/Kolkata')?.toISOString()).toBe(
      '2027-01-16T03:30:00.000Z'
    );
    expect(computeNextReminderTime(base, 'twice_daily', 'Asia/Kolkata')?.toISOString()).toBe(
      '2027-01-15T15:30:00.000Z'
    );
  });
});
