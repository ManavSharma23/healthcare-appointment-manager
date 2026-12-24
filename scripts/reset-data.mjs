/**
 * reset-data.mjs
 * Deletes clinical data (appointments, notes, notifications, etc.)
 * while preserving doctor accounts and SystemConfig.
 * Refuses to run when NODE_ENV=production unless --force is explicitly passed.
 */
import { PrismaClient } from '@prisma/client';

const isProd = process.env.NODE_ENV === 'production';
const forced = process.argv.includes('--force');

if (isProd && !forced) {
  console.error('Refusing to reset data in production mode. Re-run with --force only if you are sure.');
  process.exit(1);
}

const prisma = new PrismaClient();

async function main() {
  console.log('\nResetting PulseCare clinical data (preserving doctors & SystemConfig)...\n');

  await prisma.outboxEvent.deleteMany();
  await prisma.calendarEvent.deleteMany();
  await prisma.medicationReminder.deleteMany();
  await prisma.visitNote.deleteMany();
  await prisma.symptomForm.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.appointment.deleteMany();
  await prisma.waitlistEntry.deleteMany();
  await prisma.calendarToken.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.auditLog.deleteMany();
  const removed = await prisma.user.deleteMany({
    where: { role: { in: ['patient', 'admin'] } },
  });

  console.log(`Removed ${removed.count} patient/admin account(s).`);
  console.log('Re-run `npm run db:seed` to restore demo accounts.\n');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
