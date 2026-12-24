import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { DateTime } from 'luxon';
import { PrismaClient, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';

dotenv.config();

const prisma = new PrismaClient();
const tz = process.env.CLINIC_TIMEZONE || 'Asia/Kolkata';

async function main() {
  const rawSeedPassword =
    process.env.SEED_PASSWORD?.trim() ||
    (process.env.NODE_ENV === 'production'
      ? ''
      : crypto.randomBytes(12).toString('base64url') + '1A');

  if (!rawSeedPassword) {
    throw new Error('SEED_PASSWORD must be set when running seed in production.');
  }

  if (!process.env.SEED_PASSWORD) {
    console.log(`\n[SEED] Generated one-time dev/demo password: ${rawSeedPassword}\n`);
  }

  const passwordHash = await bcrypt.hash(rawSeedPassword, 12);

  // Ensure default SystemConfig row exists
  await prisma.systemConfig.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      hold_ttl_minutes: 5,
      default_slot_duration_min: 30,
      min_lead_minutes: 30,
      max_booking_horizon_days: 60,
      cancellation_cutoff_minutes: 120,
      max_active_holds_per_patient: 2,
      waitlist_claim_minutes: 15,
      max_retry_attempts: 3,
      system_maintenance_mode: false,
    },
    update: {},
  });

  // Admin
  const admin = await prisma.user.upsert({
    where: { email: 'admin@clinic.com' },
    create: {
      name: 'System Admin',
      email: 'admin@clinic.com',
      password_hash: passwordHash,
      role: Role.admin,
      timezone: tz,
    },
    update: {},
  });

  // Doctors (names stored cleanly WITHOUT 'Dr.' prefix; UI/API adds prefix at presentation)
  const doctorsSeed = [
    {
      name: 'Sarah Jenkins',
      email: 'doctor@clinic.com',
      specialisation: 'Cardiology',
      slot_duration_min: 30,
      working_hours: { start: '09:00', end: '17:00' },
      break_start: '13:00',
      break_end: '14:00',
    },
    {
      name: 'Arjun Mehta',
      email: 'mehta@clinic.com',
      specialisation: 'General Medicine',
      slot_duration_min: 30,
      working_hours: { start: '10:00', end: '18:00' },
      break_start: '13:30',
      break_end: '14:30',
    },
    {
      name: 'Elena Rostova',
      email: 'rostova@clinic.com',
      specialisation: 'Dermatology',
      slot_duration_min: 20,
      working_hours: { start: '09:00', end: '15:00' },
      break_start: '12:00',
      break_end: '12:30',
    },
    {
      name: 'Marcus Lin',
      email: 'lin@clinic.com',
      specialisation: 'Neurology',
      slot_duration_min: 30,
      working_hours: { start: '09:30', end: '17:30' },
      break_start: '13:00',
      break_end: '14:00',
    },
  ];

  const seededDoctors = [];
  for (const d of doctorsSeed) {
    const user = await prisma.user.upsert({
      where: { email: d.email },
      create: {
        name: d.name,
        email: d.email,
        password_hash: passwordHash,
        role: Role.doctor,
        timezone: tz,
        doctor_profile: {
          create: {
            specialisation: d.specialisation,
            slot_duration_min: d.slot_duration_min,
            working_hours: d.working_hours,
            timezone: tz,
            break_start: d.break_start,
            break_end: d.break_end,
            is_active: true,
          },
        },
      },
      update: {},
    });
    seededDoctors.push(user);
  }

  // Demo Patient
  const patient = await prisma.user.upsert({
    where: { email: 'patient@clinic.com' },
    create: {
      name: 'Jane Doe',
      email: 'patient@clinic.com',
      password_hash: passwordHash,
      role: Role.patient,
      timezone: tz,
    },
    update: {},
  });

  // Seed sample realistic appointments only if none exist yet
  const apptCount = await prisma.appointment.count();
  if (apptCount === 0 && seededDoctors.length >= 2) {
    const yesterday = DateTime.now().setZone(tz).minus({ days: 1 }).set({ hour: 10, minute: 0, second: 0, millisecond: 0 });
    const tomorrow = DateTime.now().setZone(tz).plus({ days: 1 }).set({ hour: 11, minute: 0, second: 0, millisecond: 0 });

    const pastAppt = await prisma.appointment.create({
      data: {
        patient_id: patient.id,
        doctor_id: seededDoctors[0].id,
        slot_start: yesterday.toUTC().toJSDate(),
        slot_end: yesterday.plus({ minutes: 30 }).toUTC().toJSDate(),
        status: 'completed',
      },
    });

    await prisma.symptomForm.create({
      data: {
        appointment_id: pastAppt.id,
        symptoms_text: 'Mild intermittent palpitations after coffee over the last three days.',
        ai_status: 'failed',
        ai_source: 'rules',
        ai_summary: {
          urgency: 'Medium',
          chief_complaint: 'Intermittent palpitations possibly linked to caffeine intake.',
          questions: [
            'How long do the palpitations last?',
            'Are they accompanied by dizziness or chest discomfort?',
          ],
          disclaimer: 'Generated assistance only — not a medical diagnosis.',
        },
      },
    });

    await prisma.visitNote.create({
      data: {
        appointment_id: pastAppt.id,
        doctor_notes: 'Normal sinus rhythm on exam. Advised reducing caffeine intake and tracking symptoms.',
        prescription: [
          { medicine: 'Magnesium Glycinate', dosage: '200mg', frequency: 'daily', duration: '14 days' },
        ],
        ai_patient_summary: 'Exam looked normal. Cut back on caffeine, take Magnesium Glycinate 200mg daily for 14 days, and follow up if symptoms persist.',
        ai_follow_up: ['Limit caffeine for two weeks', 'Book follow-up if dizziness occurs'],
        ai_status: 'failed',
        ai_source: 'rules',
      },
    });

    await prisma.appointment.create({
      data: {
        patient_id: patient.id,
        doctor_id: seededDoctors[1].id,
        slot_start: tomorrow.toUTC().toJSDate(),
        slot_end: tomorrow.plus({ minutes: 30 }).toUTC().toJSDate(),
        status: 'confirmed',
      },
    });

    await prisma.auditLog.create({
      data: {
        actor_id: admin.id,
        actor_role: 'system',
        actor_name: 'Seed Script',
        action: 'SYSTEM_SEEDED',
        details: 'Initialized demo database with 4 doctors, 1 admin, 1 patient, and 2 sample appointments.',
      },
    });
  }

  console.log('[SEED] Completed cleanly.');
  console.log(`  Admin:   admin@clinic.com`);
  console.log(`  Doctor:  doctor@clinic.com (and mehta@, rostova@, lin@)`);
  console.log(`  Patient: patient@clinic.com`);
}

main()
  .catch((err) => {
    console.error('[SEED ERROR]:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
