import { Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';
import { env } from '../config/env';
import { hashPassword } from '../utils/auth';
import { formatDoctorDisplayName, stripDoctorPrefix } from '../utils/crypto';
import { addDoctorLeave } from '../services/leaveService';
import { logAuditEvent } from '../utils/auditLogger';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { AppError } from '../utils/errors';

export async function createDoctor(req: AuthenticatedRequest, res: Response) {
  const {
    name,
    email,
    password,
    specialisation,
    slot_duration_min,
    working_hours,
    timezone,
    break_start,
    break_end,
  } = req.body;
  const normalizedEmail = email.trim().toLowerCase();
  const cleanName = stripDoctorPrefix(name);

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw new AppError('A user with this email already exists', 409, 'EMAIL_EXISTS');
  }

  const password_hash = await hashPassword(password);

  const doctorUser = await prisma.user.create({
    data: {
      name: cleanName,
      email: normalizedEmail,
      password_hash,
      role: 'doctor',
      timezone: timezone || env.CLINIC_TIMEZONE,
      doctor_profile: {
        create: {
          specialisation: specialisation || 'General Medicine',
          slot_duration_min: slot_duration_min || 30,
          working_hours: (working_hours || {
            start: '09:00',
            end: '17:00',
          }) as Prisma.InputJsonValue,
          timezone: timezone || env.CLINIC_TIMEZONE,
          break_start: break_start ?? '13:00',
          break_end: break_end ?? '14:00',
        },
      },
    },
    include: { doctor_profile: true },
  });

  await logAuditEvent(
    'admin',
    req.user?.email,
    'DOCTOR_CREATED',
    `Created doctor account: ${formatDoctorDisplayName(cleanName)} (${normalizedEmail})`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.status(201).json({
    message: 'Doctor created successfully',
    doctor: {
      id: doctorUser.id,
      name: formatDoctorDisplayName(doctorUser.name),
      raw_name: doctorUser.name,
      email: doctorUser.email,
      specialisation: doctorUser.doctor_profile?.specialisation,
      slot_duration_min: doctorUser.doctor_profile?.slot_duration_min,
      working_hours: doctorUser.doctor_profile?.working_hours,
      timezone: doctorUser.doctor_profile?.timezone,
      break_start: doctorUser.doctor_profile?.break_start,
      break_end: doctorUser.doctor_profile?.break_end,
    },
  });
}

export async function getAdminDoctors(req: AuthenticatedRequest, res: Response) {
  const q = ((req as unknown as { validatedQuery?: Record<string, unknown> }).validatedQuery ||
    req.query) as { page?: number; limit?: number };
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 25));

  const where: Prisma.UserWhereInput = { role: 'doctor', deleted_at: null };
  const [total, doctors] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        email: true,
        created_at: true,
        doctor_profile: true,
        _count: { select: { appointments_as_doctor: true } },
      },
      orderBy: { created_at: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const formatted = doctors.map((d) => ({
    id: d.id,
    name: formatDoctorDisplayName(d.name),
    raw_name: d.name,
    email: d.email,
    specialisation: d.doctor_profile?.specialisation || 'General Medicine',
    slot_duration_min: d.doctor_profile?.slot_duration_min || 30,
    working_hours: d.doctor_profile?.working_hours || { start: '09:00', end: '17:00' },
    timezone: d.doctor_profile?.timezone || env.CLINIC_TIMEZONE,
    break_start: d.doctor_profile?.break_start || null,
    break_end: d.doctor_profile?.break_end || null,
    is_active: d.doctor_profile?.is_active ?? true,
    appointment_count: d._count.appointments_as_doctor,
  }));

  return res.json({
    doctors: formatted,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
}

export async function toggleDoctorStatus(req: AuthenticatedRequest, res: Response) {
  const doctorId = String(req.params.id);
  const { is_active } = req.body as { is_active: boolean };

  const doctorUser = await prisma.user.findUnique({
    where: { id: doctorId },
    include: { doctor_profile: true },
  });

  if (
    !doctorUser ||
    doctorUser.role !== 'doctor' ||
    !doctorUser.doctor_profile ||
    doctorUser.deleted_at
  ) {
    throw new AppError('Doctor profile not found', 404, 'NOT_FOUND');
  }

  const updated = await prisma.doctorProfile.update({
    where: { user_id: doctorId },
    data: { is_active },
  });

  // Revoke active refresh sessions if deactivating
  if (!is_active) {
    await prisma.refreshToken.updateMany({
      where: { user_id: doctorId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  await logAuditEvent(
    'admin',
    req.user?.email,
    is_active ? 'DOCTOR_REACTIVATED' : 'DOCTOR_DEACTIVATED',
    `${is_active ? 'Reactivated' : 'Deactivated'} doctor ${formatDoctorDisplayName(doctorUser.name)} (${doctorUser.email})`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({
    message: `Doctor ${is_active ? 'reactivated' : 'deactivated'} successfully`,
    profile: updated,
  });
}

export async function hardDeleteDoctor(req: AuthenticatedRequest, res: Response) {
  const doctorId = String(req.params.id);

  const doctorUser = await prisma.user.findUnique({
    where: { id: doctorId },
    include: {
      doctor_profile: true,
      _count: { select: { appointments_as_doctor: true } },
    },
  });

  if (!doctorUser || doctorUser.role !== 'doctor' || doctorUser.deleted_at) {
    throw new AppError('Doctor user not found', 404, 'NOT_FOUND');
  }

  const appointmentCount = doctorUser._count.appointments_as_doctor;
  if (appointmentCount > 0) {
    throw new AppError(
      `Cannot delete ${formatDoctorDisplayName(doctorUser.name)} because they have ${appointmentCount} historical appointment(s). Deactivate instead to preserve clinical records.`,
      409,
      'HAS_RECORDS'
    );
  }

  await prisma.$transaction(async (tx) => {
    if (doctorUser.doctor_profile) {
      await tx.doctorLeave.deleteMany({ where: { doctor_id: doctorUser.doctor_profile.id } });
      await tx.doctorProfile.delete({ where: { user_id: doctorId } });
    }
    await tx.user.delete({ where: { id: doctorId } });
  });

  await logAuditEvent(
    'admin',
    req.user?.email,
    'DOCTOR_HARD_DELETED',
    `Deleted zero-appointment doctor account: ${formatDoctorDisplayName(doctorUser.name)} (${doctorUser.email})`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({
    message: `${formatDoctorDisplayName(doctorUser.name)} was permanently deleted.`,
  });
}

export async function updateDoctor(req: AuthenticatedRequest, res: Response) {
  const doctorId = String(req.params.id);
  const {
    name,
    specialisation,
    slot_duration_min,
    working_hours,
    timezone,
    break_start,
    break_end,
    is_active,
  } = req.body;

  const user = await prisma.user.findUnique({ where: { id: doctorId } });
  if (!user || user.role !== 'doctor' || user.deleted_at) {
    throw new AppError('Doctor not found', 404, 'NOT_FOUND');
  }

  const updatedProfile = await prisma.$transaction(async (tx) => {
    if (name) {
      await tx.user.update({
        where: { id: doctorId },
        data: { name: stripDoctorPrefix(name) },
      });
    }
    return tx.doctorProfile.update({
      where: { user_id: doctorId },
      data: {
        ...(specialisation !== undefined ? { specialisation } : {}),
        ...(slot_duration_min !== undefined ? { slot_duration_min } : {}),
        ...(working_hours !== undefined
          ? { working_hours: working_hours as Prisma.InputJsonValue }
          : {}),
        ...(timezone !== undefined ? { timezone } : {}),
        ...(break_start !== undefined ? { break_start } : {}),
        ...(break_end !== undefined ? { break_end } : {}),
        ...(is_active !== undefined ? { is_active } : {}),
      },
    });
  });

  await logAuditEvent(
    'admin',
    req.user?.email,
    'DOCTOR_UPDATED',
    `Updated doctor profile ${user.email}`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({ message: 'Doctor profile updated', profile: updatedProfile });
}

export async function setDoctorLeave(req: AuthenticatedRequest, res: Response) {
  const doctorId = String(req.params.id);
  const { date, reason } = req.body;

  const result = await addDoctorLeave(doctorId, date, reason);
  await logAuditEvent(
    'admin',
    req.user?.email,
    'DOCTOR_LEAVE_SET',
    `Set leave for doctor ${doctorId} on ${date}. ${result.cancelledAppointmentsCount} appointment(s) cancelled.`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.status(201).json({
    message: `Doctor leave set for ${date}. ${result.cancelledAppointmentsCount} affected appointment(s) cancelled and queued for notification.`,
    result,
  });
}

export async function getFailedNotifications(req: AuthenticatedRequest, res: Response) {
  const q = ((req as unknown as { validatedQuery?: Record<string, unknown> }).validatedQuery ||
    req.query) as { page?: number; limit?: number };
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(q.limit) || 25));

  const where: Prisma.NotificationWhereInput = { status: { in: ['failed', 'dead'] } };
  const [total, failedList] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.findMany({
      where,
      include: {
        user: { select: { id: true, name: true, email: true } },
        appointment: { select: { id: true, slot_start: true, status: true } },
      },
      orderBy: { created_at: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return res.json({
    failedNotifications: failedList,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
}

export async function retryNotification(req: AuthenticatedRequest, res: Response) {
  const notificationId = String(req.params.id);
  const notification = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!notification) {
    throw new AppError('Notification not found', 404, 'NOT_FOUND');
  }

  // Re-queue as pending with immediate next_retry_at so the worker picks it up
  await prisma.notification.update({
    where: { id: notificationId },
    data: {
      status: 'pending',
      retry_count: 0,
      next_retry_at: new Date(),
      error_message: null,
    },
  });

  await logAuditEvent(
    'admin',
    req.user?.email,
    'NOTIFICATION_RETRY',
    `Queued notification #${notificationId.slice(0, 8)} for manual retry.`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({ message: 'Notification queued for retry' });
}

export async function dismissNotification(req: AuthenticatedRequest, res: Response) {
  const notificationId = String(req.params.id);
  const notification = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!notification) {
    throw new AppError('Notification not found', 404, 'NOT_FOUND');
  }

  await prisma.notification.update({
    where: { id: notificationId },
    data: { status: 'skipped', next_retry_at: null },
  });

  await logAuditEvent(
    'admin',
    req.user?.email,
    'NOTIFICATION_DISMISSED',
    `Dismissed notification #${notificationId.slice(0, 8)}.`,
    { actorId: req.user?.userId, ipAddress: req.ip }
  );

  return res.json({ message: 'Notification dismissed' });
}
