import crypto from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Prisma } from '@shoppilot/database';
import type { DomainEventType } from '@shoppilot/shared-types';
import { createLogger } from '@shoppilot/utilities';
import { env } from '../config/env.js';

const logger = createLogger('api-server:eventBus');

let queueInstance: Queue | null = null;

function getQueue(): Queue | null {
  if (env.NODE_ENV === 'test') {
    return null;
  }
  if (!queueInstance) {
    try {
      const connection = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        lazyConnect: true,
      });
      connection.on('error', () => {
        // Outbox table guarantees events are retained for sweeper when Redis is offline
      });
      queueInstance = new Queue('domain-events', { connection: connection as never });
    } catch {
      return null;
    }
  }
  return queueInstance;
}

export interface EmittedEventRecord {
  id: string;
  tenantId: string;
  eventType: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
}

/**
 * Persists a domain event inside the active database transaction (Outbox pattern).
 */
export async function recordOutboxEvent(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    eventType: DomainEventType;
    aggregateType: string;
    aggregateId: string;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
  }
): Promise<EmittedEventRecord> {
  const idempotencyKey =
    input.idempotencyKey ?? `${input.eventType}:${input.aggregateId}:${crypto.randomUUID()}`;

  const created = await tx.eventLog.create({
    data: {
      tenantId: input.tenantId,
      eventType: input.eventType,
      idempotencyKey,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: input.payload as Prisma.InputJsonValue,
      status: 'PENDING',
    },
  });

  return {
    id: created.id,
    tenantId: created.tenantId,
    eventType: created.eventType,
    idempotencyKey: created.idempotencyKey,
    payload: input.payload,
  };
}

/**
 * Best-effort push to BullMQ after DB transaction commits.
 * If Redis is unavailable, EventLog stays PENDING for the worker sweeper.
 */
export async function dispatchOutboxEvents(events: EmittedEventRecord[]): Promise<void> {
  const queue = getQueue();
  if (!queue || events.length === 0) {
    return;
  }
  for (const ev of events) {
    try {
      await queue.add(
        ev.eventType,
        {
          eventLogId: ev.id,
          tenantId: ev.tenantId,
          eventType: ev.eventType,
          payload: ev.payload,
        },
        {
          jobId: ev.idempotencyKey,
          attempts: 5,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 200,
        }
      );
    } catch (err) {
      logger.warn('Failed to enqueue domain event to Redis (retained in EventLog outbox)', {
        eventLogId: ev.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
