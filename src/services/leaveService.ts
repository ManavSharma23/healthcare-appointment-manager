import { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import { getDayBoundsUtc, toDbDate } from './slotService';
import { enqueueOutboxEvent } from './outboxService';

export async function addDoctorLeave(userId: string, date: string, reason?: string) {
  const doctorProfile = await prisma.doctorProfile.findUnique({
    where: { user_id: userId },
  });

  if (!doctorProfile) {
    throw new AppError('Doctor profile not found', 404, 'DOCTOR_NOT_FOUND');
  }

  const timezone = doctorProfile.timezone || env.CLINIC_TIMEZONE;
  const { start: startOfDay, end: endOfDay } = getDayBoundsUtc(date, timezone);

  try {
    return await prisma.$transaction(async (tx) => {
      const leave = await tx.doctorLeave.create({
        data: {
          doctor_id: doctorProfile.id,
          date: toDbDate(date),
          reason: reason || 'Doctor marked on leave',
        },
      });

      const affectedAppointments = await tx.appointment.findMany({
        where: {
          doctor_id: userId,
          status: { in: ['confirmed', 'held'] },
          slot_start: { gte: startOfDay, lte: endOfDay },
        },
      });

      if (affectedAppointments.length > 0) {
        await tx.appointment.updateMany({
          where: { id: { in: affectedAppointments.map((a) => a.id) } },
          data: {
            status: 'cancelled',
            expires_at: null,
            cancel_reason: reason || 'doctor_on_leave',
          },
        });

        for (const appt of affectedAppointments) {
          await enqueueOutboxEvent(tx, 'leave.conflict', {
            appointmentId: appt.id,
            patientId: appt.patient_id,
            doctorId: appt.doctor_id,
            slotStart: appt.slot_start.toISOString(),
            slotEnd: appt.slot_end.toISOString(),
            reason: reason || 'Doctor marked on leave for this date',
          });
        }
      }

      return { leave, cancelledAppointmentsCount: affectedAppointments.length };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(`Doctor already has leave scheduled for ${date}`, 409, 'DUPLICATE_LEAVE');
    }
    throw err;
  }
}
