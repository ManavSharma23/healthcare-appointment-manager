import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { DateTime } from 'luxon';

const hasTestDb = Boolean(process.env.DATABASE_URL_TEST);

describe.skipIf(!hasTestDb)(
  'PostgreSQL integration: concurrency, RBAC, IDOR, leave cascade',
  () => {
    let app: import('express').Express;
    let prisma: import('@prisma/client').PrismaClient;
    let createSlotHold: typeof import('../src/services/bookingService').createSlotHold;
    let addDoctorLeave: typeof import('../src/services/leaveService').addDoctorLeave;
    let generateSuperAdminToken: typeof import('../src/utils/auth').generateSuperAdminToken;

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.DATABASE_URL_TEST!;
      const dbMod = await import('../src/db/prisma');
      prisma = dbMod.prisma;
      app = (await import('../src/app')).app;
      const bookingMod = await import('../src/services/bookingService');
      createSlotHold = bookingMod.createSlotHold;
      addDoctorLeave = (await import('../src/services/leaveService')).addDoctorLeave;
      const authMod = await import('../src/utils/auth');
      generateSuperAdminToken = authMod.generateSuperAdminToken;
    });

    afterAll(async () => {
      if (prisma) {
        await prisma.$disconnect();
      }
    });

    it('allows strictly 1 winner across 20 parallel holds on Postgres', async () => {
      const doctor = await prisma.user.findFirstOrThrow({
        where: { role: 'doctor' },
        include: { doctor_profile: true },
      });
      const patient = await prisma.user.findFirstOrThrow({ where: { role: 'patient' } });
      const tz = doctor.doctor_profile?.timezone || 'Asia/Kolkata';

      const futureSlot = DateTime.now()
        .setZone(tz)
        .plus({ days: 7 })
        .set({ hour: 10, minute: 0, second: 0, millisecond: 0 })
        .toUTC()
        .toISO()!;

      await prisma.appointment.deleteMany({
        where: { doctor_id: doctor.id, slot_start: new Date(futureSlot) },
      });
      await prisma.appointment.deleteMany({
        where: { patient_id: patient.id, status: 'held' },
      });

      const results = await Promise.allSettled(
        Array.from({ length: 20 }, () => createSlotHold(patient.id, doctor.id, futureSlot))
      );

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(19);

      // Clean up test hold so demo DB stays tidy
      await prisma.appointment.deleteMany({
        where: { doctor_id: doctor.id, slot_start: new Date(futureSlot), status: 'held' },
      });
    }, 20_000);

    it('prevents public self-registration as admin even when role="admin" is sent', async () => {
      const email = `attacker-${Date.now()}@example.com`;
      const res = await request(app).post('/auth/register').send({
        name: 'Attacker',
        email,
        password: 'SafePassword123',
        role: 'admin',
      });
      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('patient');
      await prisma.user.delete({ where: { email } });
    });

    it('cancels confirmed appointments atomically when doctor leave is added', async () => {
      const doctor = await prisma.user.findFirstOrThrow({
        where: { role: 'doctor' },
        include: { doctor_profile: true },
      });
      const patient = await prisma.user.findFirstOrThrow({ where: { role: 'patient' } });
      const tz = doctor.doctor_profile?.timezone || 'Asia/Kolkata';

      const targetDay = DateTime.now().setZone(tz).plus({ days: 14 });
      const dateStr = targetDay.toFormat('yyyy-LL-dd');
      const slotStart = targetDay
        .set({ hour: 11, minute: 0, second: 0, millisecond: 0 })
        .toUTC()
        .toISO()!;

      await prisma.doctorLeave.deleteMany({
        where: { doctor_id: doctor.doctor_profile!.id, date: new Date(`${dateStr}T00:00:00.000Z`) },
      });
      await prisma.appointment.deleteMany({
        where: { doctor_id: doctor.id, slot_start: new Date(slotStart) },
      });
      await prisma.appointment.deleteMany({
        where: { patient_id: patient.id, status: 'held' },
      });

      const hold = await createSlotHold(patient.id, doctor.id, slotStart);
      await prisma.appointment.update({ where: { id: hold.id }, data: { status: 'confirmed' } });

      const leaveRes = await addDoctorLeave(doctor.id, dateStr, 'Conference');
      expect(leaveRes.cancelledAppointmentsCount).toBeGreaterThanOrEqual(1);

      const updated = await prisma.appointment.findUnique({ where: { id: hold.id } });
      expect(updated?.status).toBe('cancelled');
    });

    it('blocks Super Admin from suspending, demoting, or anonymising their own account', async () => {
      const admin = await prisma.user.findFirstOrThrow({ where: { role: 'admin' } });
      const sa = generateSuperAdminToken({ userId: admin.id, email: admin.email });

      const susRes = await request(app)
        .patch(`/superadmin/users/${admin.id}/status`)
        .set('Authorization', `Bearer ${sa}`)
        .send({ suspended: true });
      expect(susRes.status).toBe(400);

      const anonRes = await request(app)
        .post(`/superadmin/users/${admin.id}/anonymize`)
        .set('Authorization', `Bearer ${sa}`);
      expect(anonRes.status).toBe(400);

      const roleRes = await request(app)
        .patch(`/superadmin/users/${admin.id}/role`)
        .set('Authorization', `Bearer ${sa}`)
        .send({ role: 'patient' });
      expect(roleRes.status).toBe(400);
    });
  }
);
