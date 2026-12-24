import { Response } from 'express';
import { Prisma } from '@prisma/client';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { replaceMedicationReminders } from '../services/reminderService';
import { markAppointmentNoShow } from '../services/bookingService';
import { enqueueOutboxEvent } from '../services/outboxService';
import { runWorkerTick } from '../services/workerService';
import { getDayBoundsUtc } from '../services/slotService';
import { AppError } from '../utils/errors';
import { PrescriptionItem } from '../types';

export async function getDoctorAppointments(req: AuthenticatedRequest, res: Response) {
  const doctorId = req.user!.userId;
  const q = ((req as unknown as { validatedQuery?: Record<string, unknown> }).validatedQuery ||
    req.query) as { date?: string; page?: number; limit?: number };
  const date = q.date;
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 25));

  const profile = await prisma.doctorProfile.findUnique({
    where: { user_id: doctorId },
    select: { timezone: true },
  });
  const timezone = profile?.timezone || env.CLINIC_TIMEZONE;

  const where: Prisma.AppointmentWhereInput = {
    doctor_id: doctorId,
    deleted_at: null,
  };

  if (date) {
    const { start, end } = getDayBoundsUtc(date, timezone);
    where.slot_start = { gte: start, lte: end };
  }

  const [total, appointments] = await Promise.all([
    prisma.appointment.count({ where }),
    prisma.appointment.findMany({
      where,
      include: {
        patient: {
          select: { id: true, name: true, email: true, allergies: true, conditions: true },
        },
        symptom_form: true,
        visit_note: true,
      },
      orderBy: { slot_start: 'asc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const formatted = appointments.map((a) => ({
    id: a.id,
    patient_id: a.patient_id,
    patient_name: a.patient.name,
    patient_email: a.patient.email,
    patient_allergies: Array.isArray(a.patient.allergies) ? a.patient.allergies : [],
    patient_conditions: Array.isArray(a.patient.conditions) ? a.patient.conditions : [],
    slot_start: a.slot_start,
    slot_end: a.slot_end,
    timezone,
    status: a.status,
    cancel_reason: a.cancel_reason,
    symptom_summary: a.symptom_form
      ? {
          symptoms: a.symptom_form.symptoms_text,
          ai_summary: a.symptom_form.ai_summary,
          ai_status: a.symptom_form.ai_status,
          ai_source: a.symptom_form.ai_source,
        }
      : null,
    visit_note: a.visit_note
      ? {
          notes: a.visit_note.doctor_notes,
          prescription: a.visit_note.prescription || [],
          vitals: a.visit_note.vitals || null,
          diagnosis_tags: a.visit_note.diagnosis_tags || [],
          ai_patient_summary: a.visit_note.ai_patient_summary,
          ai_follow_up: a.visit_note.ai_follow_up || [],
          ai_status: a.visit_note.ai_status,
          ai_source: a.visit_note.ai_source,
        }
      : null,
  }));

  return res.json({
    appointments: formatted,
    timezone,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
}

export async function getSymptomSummary(req: AuthenticatedRequest, res: Response) {
  const doctorId = req.user!.userId;
  const appointmentId = String(req.params.id);

  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      patient: { select: { name: true, email: true } },
      symptom_form: true,
    },
  });

  if (!appointment || appointment.deleted_at) {
    throw new AppError('Appointment not found', 404, 'NOT_FOUND');
  }
  if (appointment.doctor_id !== doctorId) {
    throw new AppError('Forbidden: you are not assigned to this appointment', 403, 'FORBIDDEN');
  }
  if (!appointment.symptom_form) {
    throw new AppError('Symptom summary not found', 404, 'NOT_FOUND');
  }

  return res.json({
    symptomForm: {
      patient_name: appointment.patient.name,
      symptoms: appointment.symptom_form.symptoms_text,
      ai_summary: appointment.symptom_form.ai_summary,
      ai_status: appointment.symptom_form.ai_status,
      ai_source: appointment.symptom_form.ai_source,
    },
  });
}

export async function submitNotes(req: AuthenticatedRequest, res: Response) {
  const doctorId = req.user!.userId;
  const appointmentId = String(req.params.id);
  const {
    doctor_notes,
    prescription = [],
    vitals,
    diagnosis_tags = [],
    edited_ai_summary,
  } = req.body as {
    doctor_notes: string;
    prescription?: PrescriptionItem[];
    vitals?: { bp?: string; pulse?: string; temp?: string; spo2?: string };
    diagnosis_tags?: string[];
    edited_ai_summary?: string;
  };

  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: { patient: { select: { timezone: true } } },
  });

  if (!appointment || appointment.deleted_at) {
    throw new AppError('Appointment not found', 404, 'NOT_FOUND');
  }
  if (appointment.doctor_id !== doctorId) {
    throw new AppError('Forbidden: you are not assigned to this appointment', 403, 'FORBIDDEN');
  }
  if (appointment.status !== 'confirmed' && appointment.status !== 'completed') {
    throw new AppError(
      'Clinical notes can only be submitted for confirmed or completed appointments',
      409,
      'INVALID_STATE'
    );
  }

  // Save notes, mark completed, replace reminders, and enqueue async AI summary in ONE atomic transaction
  const visitNote = await prisma.$transaction(async (tx) => {
    const saved = await tx.visitNote.upsert({
      where: { appointment_id: appointmentId },
      create: {
        appointment_id: appointmentId,
        doctor_notes,
        prescription: prescription as unknown as Prisma.InputJsonValue,
        vitals: (vitals ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        diagnosis_tags: diagnosis_tags as unknown as Prisma.InputJsonValue,
        ai_patient_summary: edited_ai_summary || null,
        ai_status: edited_ai_summary ? 'success' : 'pending',
        ai_source: edited_ai_summary ? 'none' : 'none',
      },
      update: {
        doctor_notes,
        prescription: prescription as unknown as Prisma.InputJsonValue,
        ...(vitals !== undefined ? { vitals: vitals as Prisma.InputJsonValue } : {}),
        ...(diagnosis_tags !== undefined
          ? { diagnosis_tags: diagnosis_tags as unknown as Prisma.InputJsonValue }
          : {}),
        ...(edited_ai_summary !== undefined
          ? { ai_patient_summary: edited_ai_summary, ai_status: 'success' as const }
          : { ai_status: 'pending' as const }),
      },
    });

    if (appointment.status === 'confirmed') {
      await tx.appointment.update({
        where: { id: appointmentId },
        data: { status: 'completed' },
      });
    }

    await replaceMedicationReminders(tx, appointmentId, prescription, appointment.patient.timezone);

    if (!edited_ai_summary) {
      await enqueueOutboxEvent(tx, 'ai.post_visit_summary', { appointmentId });
    }

    return saved;
  });

  if (env.DEMO_MODE && !edited_ai_summary) {
    await runWorkerTick().catch(() => {});
    const updated = await prisma.visitNote.findUnique({ where: { id: visitNote.id } });
    if (updated) {
      return res.json({
        message: 'Clinical notes and patient-friendly summary saved.',
        visitNote: {
          id: updated.id,
          doctor_notes: updated.doctor_notes,
          prescription: updated.prescription || [],
          ai_patient_summary: updated.ai_patient_summary,
          ai_status: updated.ai_status,
          ai_source: updated.ai_source,
        },
      });
    }
  }

  return res.json({
    message: edited_ai_summary
      ? 'Clinical notes and summary saved.'
      : 'Clinical notes saved. Patient-friendly summary is generating asynchronously.',
    visitNote: {
      id: visitNote.id,
      doctor_notes: visitNote.doctor_notes,
      prescription: visitNote.prescription || [],
      ai_patient_summary: visitNote.ai_patient_summary,
      ai_status: visitNote.ai_status,
      ai_source: visitNote.ai_source,
    },
  });
}

export async function markNoShow(req: AuthenticatedRequest, res: Response) {
  const doctorId = req.user!.userId;
  const appointmentId = String(req.params.id);
  const updated = await markAppointmentNoShow(appointmentId, doctorId, req.user!.role);
  return res.json({ message: 'Appointment marked as no-show', appointment: updated });
}
