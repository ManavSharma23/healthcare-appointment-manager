import { expireHeldSlots } from './bookingService';
import { processPendingOutboxEvents } from './outboxService';
import { handleOutboxEvent, retryFailedNotifications } from './notificationService';
import { processDueMedicationReminders } from './reminderService';
import { expireUnclaimedWaitlistOffers } from './waitlistService';

/**
 * Single idempotent worker tick invoked by:
 * - Cloud Scheduler hitting POST /internal/cron/tick
 * - Standalone worker process (`npm run worker`)
 */
export async function runWorkerTick() {
  const expiredHolds = await expireHeldSlots();
  const expiredWaitlist = await expireUnclaimedWaitlistOffers();
  const outbox = await processPendingOutboxEvents(handleOutboxEvent, 25);
  const reminders = await processDueMedicationReminders();
  const retries = await retryFailedNotifications();

  return {
    expiredHolds,
    expiredWaitlist,
    outbox,
    reminders,
    retries,
    ranAt: new Date().toISOString(),
  };
}
