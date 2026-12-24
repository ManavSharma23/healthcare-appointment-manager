import { Prisma, AppointmentStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { AppError, SlotUnavailableError } from '../utils/errors';
import { getSystemConfig } from './configService';
import { assertValidTransition } from './appointmentStateMachine';
import {
  generateDoctorSlotsForDate,
  toLocalDateString,
} from './slotService';
import { enqueueOutboxEvent } from './outboxService';
import { markWaitlistClaimedIfPresent, notifyNextWaitlistEntry } from './waitlistService';
import { toDbDate } from './slotService';

export { SlotUnavailableError } from '../utils/errors';

/**
 * Creates a transactional slot hold using DB-configured TTL, timezone-aware grid validation,
 * lead-time / horizon checks, per-patient hold caps, and partial unique index defense.
 */
export async function createSlotHold(patientId: string, doctorId: string, slotStartIso: string) {
  const config = await getSystemConfig();
  if (config.system_maintenance_mode) {
    throw new AppError(
      'Booking is temporarily paused for system maintenance. Please try again shortly.',
      503,
      'MAINTENANCE_MODE'
    );
  }

  const slotStart = new Date(slotStartIso);
  if (Number.isNaN(slotStart.getTime())) {
    throw new AppError('Invalid slotStart timestamp', 400, 'INVALID_SLOT');
  }

  const doctorProfile = await prisma.doctorProfile.findUnique({
    where: { user_id: doctorId },
    include: { user: { select: { id: true, deleted_at: true, role: true } } },
  });

  if (!doctorProfile || doctorProfile.user.role !== 'doctor' || doctorProfile.user.deleted_at) {
    throw new AppError('Doctor not found', 404, 'DOCTOR_NOT_FOUND');
  }
  if (!doctorProfile.is_active) {
    throw new SlotUnavailableError('This doctor is currently unavailable for new bookings', 409);
  }

  const timezone = doctorProfile.timezone || env.CLINIC_TIMEZONE;
  const localDateStr = toLocalDateString(slotStart, timezone);
  const now = new Date();
  const minAllowedStart = new Date(now.getTime() + config.min_lead_minutes * 60_000);
  const maxAllowedStart = new Date(
    now.getTime() + config.max_booking_horizon_days * 24 * 60 * 60_000
  );

  if (slotStart < minAllowedStart) {
    throw new AppError(
      `Slots must be booked at least ${config.min_lead_minutes} minutes in advance`,
      400,
      'SLOT_IN_PAST'
    );
  }
  if (slotStart > maxAllowedStart) {
    throw new AppError(
      `Slots cannot be booked more than ${config.max_booking_horizon_days} days in advance`,
      400,
      'SLOT_BEYOND_HORIZON'
    );
  }

  const workingHours = (doctorProfile.working_hours || {
    start: '09:00',
    end: '17:00',
  }) as { start: string; end: string };

  // Validate exact alignment with the doctor's generated slot grid (working hours + break window + DST)
  const validGrid = generateDoctorSlotsForDate({
    date: localDateStr,
    timezone,
    workingHours,
    slotDurationMin: doctorProfile.slot_duration_min || config.default_slot_duration_min,
    breakStart: doctorProfile.break_start,
    breakEnd: doctorProfile.break_end,
  });

  const matchingSlot = validGrid.find(
    (s) => new Date(s.slot_start).getTime() === slotStart.getTime()
  );
  if (!matchingSlot) {
    throw new AppError(
      'Selected time does not match an available slot in this doctor’s schedule',
      400,
      'SLOT_OFF_GRID'
    );
  }

  const slotEnd = new Date(matchingSlot.slot_end);
  const expiresAt = new Date(now.getTime() + config.hold_ttl_minutes * 60_000);

  try {
    const appointment = await prisma.$transaction(
      async (tx) => {
        // 1. Atomic leave check inside transaction
        const leave = await tx.doctorLeave.findUnique({
          where: {
            doctor_id_date: {
              doctor_id: doctorProfile.id,
              date: toDbDate(localDateStr),
            },
          },
        });
        if (leave) {
          throw new SlotUnavailableError('Doctor is on leave on this date', 409);
        }

        // 2. Release any expired holds on this exact slot (soft-cancel if symptoms exist)
        await tx.appointment.updateMany({
          where: {
            doctor_id: doctorId,
            slot_start: slotStart,
            status: 'held',
            expires_at: { lt: now },
            symptom_form: { isNot: null },
          },
          data: { status: 'cancelled', cancel_reason: 'hold_expired', expires_at: null },
        });
        await tx.appointment.deleteMany({
          where: {
            doctor_id: doctorId,
            slot_start: slotStart,
            status: 'held',
            expires_at: { lt: now },
            symptom_form: { is: null },
          },
        });

        // 3. Enforce per-patient active hold cap
        const activeHoldsCount = await tx.appointment.count({
          where: {
            patient_id: patientId,
            status: 'held',
            expires_at: { gt: now },
          },
        });
        if (activeHoldsCount >= config.max_active_holds_per_patient) {
          throw new AppError(
            `You can only hold up to ${config.max_active_holds_per_patient} slots at a time. Complete or release an existing hold first.`,
            429,
            'MAX_HOLDS_REACHED'
          );
        }

        // 4. Prevent the same patient from double-booking themselves across doctors
        const patientConflict = await tx.appointment.findFirst({
          where: {
            patient_id: patientId,
            status: { in: ['held', 'confirmed'] },
            slot_start: { lt: slotEnd },
            slot_end: { gt: slotStart },
          },
        });
        if (patientConflict) {
          throw new SlotUnavailableError(
            'You already have another appointment or active hold during this time slot',
            409
          );
        }

        // 5. Check active appointment on this doctor's slot
        const activeAppt = await tx.appointment.findFirst({
          where: {
            doctor_id: doctorId,
            slot_start: slotStart,
            status: { in: ['held', 'confirmed'] },
          },
        });
        if (activeAppt) {
          throw new SlotUnavailableError('Slot no longer available', 409);
        }

        // 6. Insert hold (partial unique index uniq_doc_slot provides hard DB guarantee)
        const created = await tx.appointment.create({
          data: {
            patient_id: patientId,
            doctor_id: doctorId,
            slot_start: slotStart,
            slot_end: slotEnd,
            status: 'held',
            expires_at: expiresAt,
          },
        });

        await markWaitlistClaimedIfPresent(tx, patientId, doctorId, localDateStr, created.id);
        return created;
      },
      { timeout: 15_000 }
    );

    return appointment;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    // Only translate Prisma unique constraint violation (P2002) from uniq_doc_slot into 409.
    // All other DB failures surface cleanly as 500/503 instead of masking outages.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new SlotUnavailableError('Slot no longer available', 409);
    }
    throw error;
  }
}

/**
 * Atomically confirms a held appointment and writes an outbox event for email & calendar sync.
 */
export async function confirmAppointment(appointmentId: string, patientId: string) {
  return prisma.$transaction(async (tx) => {
    const appointment = await tx.appointment.findUnique({ where: { id: appointmentId } });
    if (!appointment || appointment.deleted_at) {
      throw new AppError('Appointment not found', 404, 'NOT_FOUND');
    }
    if (appointment.patient_id !== patientId) {
      throw new AppError('Forbidden: you do not own this appointment', 403, 'FORBIDDEN');
    }

    if (appointment.status === 'confirmed') {
      return appointment;
    }

    assertValidTransition(appointment.status, 'confirmed');

    if (appointment.expires_at && appointment.expires_at < new Date()) {
      await tx.appointment.update({
        where: { id: appointmentId },
        data: { status: 'cancelled', cancel_reason: 'hold_expired', expires_at: null },
      });
      throw new SlotUnavailableError('Slot hold expired. Please re-select a slot.', 409);
    }

    const updated = await tx.appointment.updateMany({
      where: { id: appointmentId, status: 'held', patient_id: patientId },
      data: { status: 'confirmed', expires_at: null },
    });

    if (updated.count === 0) {
      throw new SlotUnavailableError('Slot hold could not be confirmed', 409);
    }

    const fresh = await tx.appointment.findUniqueOrThrow({ where: { id: appointmentId } });

    await enqueueOutboxEvent(tx, 'appointment.confirmed', {
      appointmentId: fresh.id,
      patientId: fresh.patient_id,
      doctorId: fresh.doctor_id,
      slotStart: fresh.slot_start.toISOString(),
      slotEnd: fresh.slot_end.toISOString(),
    });

    return fresh;
  });
}

/**
 * Cancels an appointment atomically with ownership check, state machine guard,
 * patient cancellation cutoff, outbox notification, and FIFO waitlist cascade.
 */
export async function cancelAppointment(
  appointmentId: string,
  userId: string,
  userRole: string,
  reason?: string
) {
  const config = await getSystemConfig();

  return prisma.$transaction(async (tx) => {
    const appointment = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { doctor: { include: { doctor_profile: true } } },
    });

    if (!appointment || appointment.deleted_at) {
      throw new AppError('Appointment not found', 404, 'NOT_FOUND');
    }

    const isOwner =
      appointment.patient_id === userId ||
      appointment.doctor_id === userId ||
      userRole === 'admin';
    if (!isOwner) {
      throw new AppError('Forbidden: not allowed to cancel this appointment', 403, 'FORBIDDEN');
    }

    // Idempotent cancellation for already-cancelled appointments
    if (appointment.status === 'cancelled') {
      return appointment;
    }

    assertValidTransition(appointment.status, 'cancelled');

    // Enforce cancellation cutoff window for patients on confirmed appointments
    if (
      userRole === 'patient' &&
      appointment.status === 'confirmed' &&
      config.cancellation_cutoff_minutes > 0
    ) {
      const minutesUntil = DateTime.fromJSDate(appointment.slot_start).diffNow('minutes').minutes;
      if (minutesUntil < config.cancellation_cutoff_minutes) {
        throw new AppError(
          `Confirmed appointments must be cancelled at least ${config.cancellation_cutoff_minutes} minutes before the slot.`,
          409,
          'CANCELLATION_CUTOFF_PASSED'
        );
      }
    }

    const guard = await tx.appointment.updateMany({
      where: { id: appointmentId, status: { in: ['held', 'confirmed'] } },
      data: {
        status: 'cancelled',
        expires_at: null,
        cancel_reason: reason || (userRole === 'patient' ? 'cancelled_by_patient' : 'cancelled_by_clinic'),
        cancelled_by_id: userId,
      },
    });

    if (guard.count === 0) {
      throw new AppError('Appointment could not be cancelled in its current state', 409);
    }

    const fresh = await tx.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
    const doctorTz = appointment.doctor.doctor_profile?.timezone || env.CLINIC_TIMEZONE;
    const localDateStr = toLocalDateString(fresh.slot_start, doctorTz);

    // Only emit notification / waitlist cascade when a confirmed appointment is released
    if (appointment.status === 'confirmed') {
      await enqueueOutboxEvent(tx, 'appointment.cancelled', {
        appointmentId: fresh.id,
        patientId: fresh.patient_id,
        doctorId: fresh.doctor_id,
        slotStart: fresh.slot_start.toISOString(),
        slotEnd: fresh.slot_end.toISOString(),
        reason: fresh.cancel_reason || 'Cancelled',
      });

      await notifyNextWaitlistEntry(tx, fresh.doctor_id, localDateStr, fresh.id);
    }

    return fresh;
  });
}

/**
 * Transitions expired holds safely without losing clinical data:
 * - Holds WITH a symptom form are soft-cancelled (reason: "hold_expired").
 * - Empty abandoned holds (no symptom form, no visit note, no reminders) are deleted.
 */
export async function expireHeldSlots(): Promise<{ cancelled: number; deleted: number }> {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const softCancelled = await tx.appointment.updateMany({
      where: {
        status: 'held',
        expires_at: { lt: now },
        OR: [
          { symptom_form: { isNot: null } },
          { visit_note: { isNot: null } },
          { notifications: { some: {} } },
        ],
      },
      data: {
        status: 'cancelled',
        cancel_reason: 'hold_expired',
        expires_at: null,
      },
    });

    const deleted = await tx.appointment.deleteMany({
      where: {
        status: 'held',
        expires_at: { lt: now },
        symptom_form: { is: null },
        visit_note: { is: null },
        notifications: { none: {} },
      },
    });

    return { cancelled: softCancelled.count, deleted: deleted.count };
  });
}

export async function markAppointmentNoShow(appointmentId: string, doctorId: string, role: string) {
  const appt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  if (!appt || appt.deleted_at) {
    throw new AppError('Appointment not found', 404, 'NOT_FOUND');
  }
  if (role !== 'admin' && appt.doctor_id !== doctorId) {
    throw new AppError('Forbidden', 403, 'FORBIDDEN');
  }
  assertValidTransition(appt.status as AppointmentStatus, 'no_show');
  return prisma.appointment.update({
    where: { id: appointmentId },
    data: { status: 'no_show' },
  });
}
