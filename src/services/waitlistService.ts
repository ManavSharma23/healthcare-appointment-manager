import { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';
import { getSystemConfig } from './configService';
import { enqueueOutboxEvent } from './outboxService';
import { fromDbDate, toDbDate } from './slotService';

/**
 * Notifies the next waiting patient in FIFO order for a doctor + local date.
 * Sets a claim expiry window so unclaimed offers cascade automatically.
 */
export async function notifyNextWaitlistEntry(
  tx: Prisma.TransactionClient | typeof prisma,
  doctorId: string,
  dateStr: string,
  releasedAppointmentId?: string
) {
  const config = await getSystemConfig();
  const nextEntry = await tx.waitlistEntry.findFirst({
    where: {
      doctor_id: doctorId,
      preferred_date: toDbDate(dateStr),
      status: 'waiting',
    },
    orderBy: { created_at: 'asc' },
  });

  if (!nextEntry) return null;

  const claimExpiresAt = new Date(Date.now() + config.waitlist_claim_minutes * 60_000);
  const updated = await tx.waitlistEntry.update({
    where: { id: nextEntry.id },
    data: {
      status: 'notified',
      notified_at: new Date(),
      claim_expires_at: claimExpiresAt,
    },
  });

  await enqueueOutboxEvent(tx, 'waitlist.slot_opened', {
    waitlistEntryId: updated.id,
    patientId: updated.patient_id,
    doctorId,
    preferredDate: dateStr,
    releasedAppointmentId: releasedAppointmentId || null,
    claimExpiresAt: claimExpiresAt.toISOString(),
  });

  return updated;
}

/**
 * Marks a patient's notified waitlist entry for this doctor/date as claimed
 * when they successfully hold/book a slot.
 */
export async function markWaitlistClaimedIfPresent(
  tx: Prisma.TransactionClient,
  patientId: string,
  doctorId: string,
  dateStr: string,
  appointmentId: string
) {
  await tx.waitlistEntry.updateMany({
    where: {
      patient_id: patientId,
      doctor_id: doctorId,
      preferred_date: toDbDate(dateStr),
      status: { in: ['waiting', 'notified'] },
    },
    data: {
      status: 'claimed',
      claimed_appointment_id: appointmentId,
    },
  });
}

/**
 * Expires unclaimed waitlist offers past their claim window and cascades to the next waiting patient.
 */
export async function expireUnclaimedWaitlistOffers(): Promise<number> {
  const expired = await prisma.waitlistEntry.findMany({
    where: {
      status: 'notified',
      claim_expires_at: { lt: new Date() },
    },
    orderBy: { claim_expires_at: 'asc' },
    take: 50,
  });

  let cascaded = 0;
  for (const entry of expired) {
    await prisma.$transaction(async (tx) => {
      const changed = await tx.waitlistEntry.updateMany({
        where: { id: entry.id, status: 'notified' },
        data: { status: 'expired' },
      });
      if (changed.count === 1) {
        cascaded++;
        await notifyNextWaitlistEntry(tx, entry.doctor_id, fromDbDate(entry.preferred_date));
      }
    });
  }

  return cascaded;
}
