import { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma';
import { logger } from '../utils/logger';

export type OutboxEventType =
  | 'appointment.confirmed'
  | 'appointment.cancelled'
  | 'leave.conflict'
  | 'visit.completed'
  | 'waitlist.slot_opened'
  | 'ai.pre_visit_summary'
  | 'ai.post_visit_summary';

/**
 * Enqueue a domain side-effect inside the caller's Prisma transaction.
 * Guarantees at-least-once delivery even if the web process crashes right after commit.
 */
export async function enqueueOutboxEvent(
  tx: Prisma.TransactionClient | typeof prisma,
  type: OutboxEventType,
  payload: Record<string, unknown>,
  maxAttempts = 5
) {
  return tx.outboxEvent.create({
    data: {
      type,
      payload: payload as Prisma.InputJsonValue,
      status: 'pending',
      attempts: 0,
      max_attempts: maxAttempts,
      next_attempt_at: new Date(),
    },
  });
}

export type OutboxHandler = (type: string, payload: Record<string, unknown>) => Promise<void>;

/**
 * Claims pending outbox events atomically using PostgreSQL FOR UPDATE SKIP LOCKED
 * so concurrent Cloud Run instances or workers never double-process an event.
 */
export async function processPendingOutboxEvents(
  handler: OutboxHandler,
  batchSize = 20
): Promise<{ processed: number; failed: number }> {
  const claimed = await prisma.$queryRaw<
    Array<{ id: string; type: string; payload: unknown; attempts: number; max_attempts: number }>
  >`
    WITH picked AS (
      SELECT "id"
      FROM "OutboxEvent"
      WHERE "status" IN ('pending', 'failed')
        AND "next_attempt_at" <= NOW()
      ORDER BY "created_at" ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "OutboxEvent" AS o
    SET "status" = 'processing',
        "locked_at" = NOW(),
        "attempts" = o."attempts" + 1
    FROM picked
    WHERE o."id" = picked."id"
    RETURNING o."id", o."type", o."payload", o."attempts", o."max_attempts";
  `;

  let processed = 0;
  let failed = 0;

  for (const evt of claimed) {
    try {
      await handler(evt.type, (evt.payload ?? {}) as Record<string, unknown>);
      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: {
          status: 'processed',
          processed_at: new Date(),
          locked_at: null,
          last_error: null,
        },
      });
      processed++;
    } catch (err) {
      failed++;
      const message = err instanceof Error ? err.message : String(err);
      const isDead = evt.attempts >= evt.max_attempts;
      const backoffMin = Math.min(60, Math.pow(2, evt.attempts));
      logger.error({ err, outboxId: evt.id, type: evt.type, isDead }, 'Outbox event failed');
      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: {
          status: isDead ? 'dead' : 'failed',
          locked_at: null,
          last_error: message.slice(0, 1000),
          next_attempt_at: isDead ? new Date() : new Date(Date.now() + backoffMin * 60_000),
        },
      });
    }
  }

  return { processed, failed };
}
