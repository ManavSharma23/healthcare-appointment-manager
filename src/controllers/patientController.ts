import { Response } from 'express';
import { Prisma } from '@prisma/client';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { createSlotHold, confirmAppointment, cancelAppointment } from '../services/bookingService';
import { getSystemConfig } from '../services/configService';
import {
  fromDbDate,
  generateDoctorSlotsForDate,
  getDayBoundsUtc,
  toDbDate,
} from '../services/slotService';
import { enqueueOutboxEvent } from '../services/outboxService';
import { runWorkerTick } from '../services/workerService';
import { generateAppointmentIcs } from '../utils/googleCalendar';
import { formatDoctorDisplayName } from '../utils/crypto';
import { AppError } from '../utils/errors';
import { WorkingHours } from '../types';

export async function getDoctors(req: AuthenticatedRequest, res: Response) {
  const q = ((req as unknown as { validatedQuery?: Record<string, unknown> }).validatedQuery ||
    req.query) as { specialisation?: string; page?: number; limit?: number };
  const specialisation = q.specialisation;
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 20));

  const where: Prisma.UserWhereInput = {
    role: 'doctor',
    deleted_at: null,
    doctor_profile: {
      is_active: true,
      ...(specialisation
        ? { specialisation: { contains: specialisation, mode: 'insensitive' } }
        : {}),
    },
  };

  const [total, doctors] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        email: true,
        doctor_profile: true,
      },
      orderBy: { name: 'asc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const formatted = doctors.map((d) => ({
    id: d.id,
    name: formatDoctorDisplayName(d.name),
    email: d.email,
    specialisation: d.doctor_profile?.specialisation || 'General Medicine',
    slot_duration_min: d.doctor_profile?.slot_duration_min || 30,
    working_hours: (d.doctor_profile?.working_hours || {
      start: '09:00',
      end: '17:00',
    }) as unknown as WorkingHours,
    timezone: d.doctor_profile?.timezone || env.CLINIC_TIMEZONE,
    break_start: d.doctor_profile?.break_start || null,
    break_end: d.doctor_profile?.break_end || null,
  }));

  return res.json({
    doctors: formatted,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
}

export async function getDoctorSlots(req: AuthenticatedRequest, res: Response) {
  const doctorId = String(req.params.id);
  const q = ((req as unknown as { validatedQuery?: Record<string, unknown> }).validatedQuery ||
    req.query) as { date: string };
  const date = q.date;

  const doctorProfile = await prisma.doctorProfile.findUnique({
    where: { user_id: doctorId },
    include: { user: { select: { deleted_at: true } } },
  });

  if (!doctorProfile || doctorProfile.user.deleted_at || !doctorProfile.is_active) {
    return res.status(404).json({ error: 'Doctor profile not found or unavailable' });
  }

  const timezone = doctorProfile.timezone || env.CLINIC_TIMEZONE;

  const leave = await prisma.doctorLeave.findUnique({
    where: { doctor_id_date: { doctor_id: doctorProfile.id, date: toDbDate(date) } },
  });

  if (leave) {
    return res.json({
      date,
      timezone,
      on_leave: true,
      slots: [],
      message: leave.reason || 'Doctor is on leave on this date',
    });
  }

  const config = await getSystemConfig();
  const workingHours = (doctorProfile.working_hours || {
    start: '09:00',
    end: '17:00',
  }) as unknown as WorkingHours;

  const grid = generateDoctorSlotsForDate({
    date,
    timezone,
    workingHours,
    slotDurationMin: doctorProfile.slot_duration_min || config.default_slot_duration_min,
    breakStart: doctorProfile.break_start,
    breakEnd: doctorProfile.break_end,
  });

  const { start: startOfDay, end: endOfDay } = getDayBoundsUtc(date, timezone);
  const now = new Date();
  const minLead = new Date(now.getTime() + config.min_lead_minutes * 60_000);

  const existingAppointments = await prisma.appointment.findMany({
    where: {
      doctor_id: doctorId,
      status: { in: ['held', 'confirmed'] },
      slot_start: { gte: startOfDay, lte: endOfDay },
    },
    select: { slot_start: true, status: true, expires_at: true },
  });

  const slots = grid.map((slot) => {
    const startMs = new Date(slot.slot_start).getTime();
    const isBooked = existingAppointments.some(
      (a) =>
        a.slot_start.getTime() === startMs &&
        (a.status === 'confirmed' || (a.status === 'held' && a.expires_at && a.expires_at > now))
    );
    const isTooSoon = startMs < minLead.getTime();
    return {
      ...slot,
      available: !isBooked && !isTooSoon,
      reason: isBooked ? 'booked' : isTooSoon ? 'past' : null,
    };
  });

  return res.json({ date, timezone, on_leave: false, slots });
}

export async function createHold(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const { doctorId, slotStart } = req.body;
  const config = await getSystemConfig();

  const appointment = await createSlotHold(patientId, doctorId, slotStart);
  return res.status(201).json({
    message: `Slot held for ${config.hold_ttl_minutes} minutes`,
    hold_ttl_minutes: config.hold_ttl_minutes,
    appointment: {
      id: appointment.id,
      status: appointment.status,
      expires_at: appointment.expires_at,
      slot_start: appointment.slot_start,
      slot_end: appointment.slot_end,
    },
  });
}

export async function confirm(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const appointmentId = String(req.params.id);

  const appointment = await confirmAppointment(appointmentId, patientId);
  if (env.DEMO_MODE) {
    // Process outbox immediately in single-process demo mode so summaries/emails appear right away
    void runWorkerTick().catch(() => {});
  }
  return res.json({ message: 'Appointment confirmed successfully', appointment });
}

export async function cancel(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const appointmentId = String(req.params.id);
  const { reason } = req.body || {};

  const appointment = await cancelAppointment(appointmentId, patientId, req.user!.role, reason);
  return res.json({ message: 'Appointment cancelled', appointment });
}

export async function submitSymptoms(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const appointmentId = String(req.params.id);
  const { symptoms } = req.body;

  const appointment = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  if (!appointment || appointment.deleted_at) {
    throw new AppError('Appointment not found', 404, 'NOT_FOUND');
  }
  if (appointment.patient_id !== patientId) {
    throw new AppError('Forbidden: you do not own this appointment', 403, 'FORBIDDEN');
  }
  if (appointment.status === 'cancelled') {
    throw new AppError('Cannot submit symptoms for a cancelled appointment', 409, 'INVALID_STATE');
  }

  // Save immediately and enqueue AI triage asynchronously via the transactional outbox
  const symptomForm = await prisma.$transaction(async (tx) => {
    const saved = await tx.symptomForm.upsert({
      where: { appointment_id: appointmentId },
      create: {
        appointment_id: appointmentId,
        symptoms_text: symptoms,
        ai_status: 'pending',
        ai_source: 'none',
      },
      update: {
        symptoms_text: symptoms,
        ai_status: 'pending',
        ai_source: 'none',
      },
    });
    await enqueueOutboxEvent(tx, 'ai.pre_visit_summary', { appointmentId });
    return saved;
  });

  if (env.DEMO_MODE) {
    await runWorkerTick().catch(() => {});
    const updated = await prisma.symptomForm.findUnique({ where: { id: symptomForm.id } });
    if (updated) {
      return res.status(200).json({
        message: 'Symptoms saved and triage summary generated.',
        symptomForm: {
          id: updated.id,
          symptoms_text: updated.symptoms_text,
          ai_summary: updated.ai_summary,
          ai_status: updated.ai_status,
          ai_source: updated.ai_source,
        },
      });
    }
  }

  return res.status(202).json({
    message: 'Symptoms saved. Pre-visit summary is being generated.',
    symptomForm: {
      id: symptomForm.id,
      symptoms_text: symptomForm.symptoms_text,
      ai_summary: symptomForm.ai_summary,
      ai_status: symptomForm.ai_status,
      ai_source: symptomForm.ai_source,
    },
  });
}

export async function getAppointmentSummary(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const appointmentId = String(req.params.id);

  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      doctor: { select: { name: true, email: true, doctor_profile: true } },
      symptom_form: true,
      visit_note: true,
      calendar_events: true,
    },
  });

  if (!appointment || appointment.deleted_at) {
    throw new AppError('Appointment not found', 404, 'NOT_FOUND');
  }
  if (appointment.patient_id !== patientId) {
    throw new AppError('Forbidden: you do not own this appointment', 403, 'FORBIDDEN');
  }

  return res.json({
    appointment: {
      id: appointment.id,
      status: appointment.status,
      slot_start: appointment.slot_start,
      slot_end: appointment.slot_end,
      timezone: appointment.doctor.doctor_profile?.timezone || env.CLINIC_TIMEZONE,
      doctor_name: formatDoctorDisplayName(appointment.doctor.name),
      specialisation: appointment.doctor.doctor_profile?.specialisation,
      cancel_reason: appointment.cancel_reason,
      symptom_form: appointment.symptom_form
        ? {
            symptoms: appointment.symptom_form.symptoms_text,
            ai_summary: appointment.symptom_form.ai_summary,
            ai_status: appointment.symptom_form.ai_status,
            ai_source: appointment.symptom_form.ai_source,
          }
        : null,
      visit_note: appointment.visit_note
        ? {
            doctor_notes: appointment.visit_note.doctor_notes,
            prescription: appointment.visit_note.prescription || [],
            ai_patient_summary: appointment.visit_note.ai_patient_summary,
            ai_follow_up: appointment.visit_note.ai_follow_up || [],
            ai_status: appointment.visit_note.ai_status,
            ai_source: appointment.visit_note.ai_source,
          }
        : null,
      calendar_sync: appointment.calendar_events[0]
        ? {
            patient_synced: appointment.calendar_events[0].patient_synced,
            doctor_synced: appointment.calendar_events[0].doctor_synced,
            sync_status: appointment.calendar_events[0].sync_status,
          }
        : null,
    },
  });
}

export async function downloadAppointmentIcs(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const appointmentId = String(req.params.id);

  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      doctor: { select: { name: true, doctor_profile: { select: { specialisation: true } } } },
      patient: { select: { name: true } },
    },
  });

  if (!appointment || appointment.deleted_at) {
    throw new AppError('Appointment not found', 404, 'NOT_FOUND');
  }
  if (appointment.patient_id !== patientId) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN');
  }

  const ics = generateAppointmentIcs({
    appointmentId: appointment.id,
    doctorName: appointment.doctor.name,
    patientName: appointment.patient.name,
    specialisation: appointment.doctor.doctor_profile?.specialisation,
    slotStart: appointment.slot_start,
    slotEnd: appointment.slot_end,
  });

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="pulsecare-appointment-${appointment.id.slice(0, 8)}.ics"`
  );
  return res.status(200).send(ics);
}

export async function getPatientAppointments(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const q = ((req as unknown as { validatedQuery?: Record<string, unknown> }).validatedQuery ||
    req.query) as { page?: number; limit?: number };
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 20));

  const where: Prisma.AppointmentWhereInput = { patient_id: patientId, deleted_at: null };

  const [total, appointments] = await Promise.all([
    prisma.appointment.count({ where }),
    prisma.appointment.findMany({
      where,
      include: {
        doctor: { select: { id: true, name: true, doctor_profile: true } },
        symptom_form: true,
        visit_note: true,
        medication_reminders: true,
      },
      orderBy: { slot_start: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const formatted = appointments.map((a) => ({
    id: a.id,
    doctor_id: a.doctor_id,
    doctor_name: formatDoctorDisplayName(a.doctor.name),
    specialisation: a.doctor.doctor_profile?.specialisation || 'General Medicine',
    timezone: a.doctor.doctor_profile?.timezone || env.CLINIC_TIMEZONE,
    slot_start: a.slot_start,
    slot_end: a.slot_end,
    status: a.status,
    expires_at: a.expires_at,
    cancel_reason: a.cancel_reason,
    rating: a.rating,
    feedback: a.feedback,
    symptom_form: a.symptom_form
      ? {
          symptoms: a.symptom_form.symptoms_text,
          ai_summary: a.symptom_form.ai_summary,
          ai_status: a.symptom_form.ai_status,
          ai_source: a.symptom_form.ai_source,
        }
      : null,
    visit_note: a.visit_note
      ? {
          doctor_notes: a.visit_note.doctor_notes,
          prescription: a.visit_note.prescription || [],
          vitals: a.visit_note.vitals || null,
          diagnosis_tags: a.visit_note.diagnosis_tags || [],
          ai_patient_summary: a.visit_note.ai_patient_summary,
          ai_follow_up: a.visit_note.ai_follow_up || [],
          ai_status: a.visit_note.ai_status,
          ai_source: a.visit_note.ai_source,
        }
      : null,
    reminders: a.medication_reminders,
  }));

  return res.json({
    appointments: formatted,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
}

export async function joinWaitlist(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const doctorId = String(req.params.id);
  const { preferred_date } = req.body;

  const doctor = await prisma.user.findUnique({
    where: { id: doctorId },
    include: { doctor_profile: true },
  });
  if (
    !doctor ||
    doctor.role !== 'doctor' ||
    doctor.deleted_at ||
    !doctor.doctor_profile?.is_active
  ) {
    throw new AppError('Doctor not found or unavailable', 404, 'DOCTOR_NOT_FOUND');
  }

  const dbDate = toDbDate(preferred_date);
  const entry = await prisma.waitlistEntry.upsert({
    where: {
      patient_id_doctor_id_preferred_date: {
        patient_id: patientId,
        doctor_id: doctorId,
        preferred_date: dbDate,
      },
    },
    create: {
      patient_id: patientId,
      doctor_id: doctorId,
      preferred_date: dbDate,
      status: 'waiting',
    },
    update: {
      status: 'waiting',
      notified_at: null,
      claim_expires_at: null,
    },
  });

  return res.status(201).json({
    message: 'Added to waitlist. You will be notified if a slot opens on this date.',
    waitlist: {
      ...entry,
      preferred_date: fromDbDate(entry.preferred_date),
    },
  });
}

export async function getMyWaitlist(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const entries = await prisma.waitlistEntry.findMany({
    where: { patient_id: patientId, status: { in: ['waiting', 'notified'] } },
    include: {
      doctor: { select: { name: true, doctor_profile: { select: { specialisation: true } } } },
    },
    orderBy: { created_at: 'desc' },
  });

  return res.json({
    waitlist: entries.map((e) => ({
      id: e.id,
      doctor_id: e.doctor_id,
      doctor_name: formatDoctorDisplayName(e.doctor.name),
      specialisation: e.doctor.doctor_profile?.specialisation,
      preferred_date: fromDbDate(e.preferred_date),
      status: e.status,
      claim_expires_at: e.claim_expires_at,
    })),
  });
}

export async function leaveWaitlist(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const entryId = String(req.params.id);

  const entry = await prisma.waitlistEntry.findUnique({ where: { id: entryId } });
  if (!entry) {
    throw new AppError('Waitlist entry not found', 404, 'NOT_FOUND');
  }
  if (entry.patient_id !== patientId) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN');
  }

  await prisma.waitlistEntry.update({
    where: { id: entryId },
    data: { status: 'cancelled' },
  });

  return res.json({ message: 'Removed from waitlist' });
}

export async function getPatientProfile(req: AuthenticatedRequest, res: Response) {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: { allergies: true, conditions: true, timezone: true },
  });
  return res.json({
    allergies: Array.isArray(user?.allergies) ? user.allergies : [],
    conditions: Array.isArray(user?.conditions) ? user.conditions : [],
    timezone: user?.timezone || env.CLINIC_TIMEZONE,
  });
}

export async function updatePatientProfile(req: AuthenticatedRequest, res: Response) {
  const { allergies, conditions } = req.body as { allergies: string[]; conditions: string[] };
  const updated = await prisma.user.update({
    where: { id: req.user!.userId },
    data: {
      allergies: allergies as Prisma.InputJsonValue,
      conditions: conditions as Prisma.InputJsonValue,
    },
    select: { allergies: true, conditions: true },
  });
  return res.json({
    message: 'Health profile updated.',
    allergies: updated.allergies || [],
    conditions: updated.conditions || [],
  });
}

export async function submitAppointmentFeedback(req: AuthenticatedRequest, res: Response) {
  const patientId = req.user!.userId;
  const appointmentId = String(req.params.id);
  const { rating, feedback } = req.body as { rating: number; feedback?: string };

  const appt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  if (!appt || appt.deleted_at) throw new AppError('Appointment not found', 404, 'NOT_FOUND');
  if (appt.patient_id !== patientId) throw new AppError('Forbidden', 403, 'FORBIDDEN');
  if (appt.status !== 'completed') {
    throw new AppError('Only completed visits can be rated.', 409, 'INVALID_STATE');
  }

  const updated = await prisma.appointment.update({
    where: { id: appointmentId },
    data: { rating, feedback: feedback || null },
    select: { id: true, rating: true, feedback: true },
  });
  return res.json({ message: 'Thank you for your feedback!', appointment: updated });
}

export async function getMyNotifications(req: AuthenticatedRequest, res: Response) {
  const items = await prisma.notification.findMany({
    where: { user_id: req.user!.userId },
    orderBy: { created_at: 'desc' },
    take: 25,
    select: {
      id: true,
      type: true,
      subject: true,
      status: true,
      read_at: true,
      created_at: true,
    },
  });
  const unreadCount = items.filter((i) => !i.read_at).length;
  return res.json({ notifications: items, unreadCount });
}

export async function markNotificationRead(req: AuthenticatedRequest, res: Response) {
  const notifId = String(req.params.id);
  await prisma.notification.updateMany({
    where: { id: notifId, user_id: req.user!.userId, read_at: null },
    data: { read_at: new Date() },
  });
  return res.json({ message: 'Marked as read' });
}

export async function markAllNotificationsRead(req: AuthenticatedRequest, res: Response) {
  await prisma.notification.updateMany({
    where: { user_id: req.user!.userId, read_at: null },
    data: { read_at: new Date() },
  });
  return res.json({ message: 'All notifications marked as read' });
}
