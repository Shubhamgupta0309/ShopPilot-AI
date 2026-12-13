import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { prisma } from '@shoppilot/database';
import { createLogger } from '@shoppilot/utilities';
import { processDomainEventJob, type EventJobPayload } from './processor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

const logger = createLogger('notification-service');
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

export const domainEventsQueue = new Queue<EventJobPayload>('domain-events', {
  connection: connection as never,
});

const worker = new Worker<EventJobPayload>(
  'domain-events',
  async (job) => {
    logger.info('Processing domain event', { jobId: job.id, eventType: job.data.eventType });
    return processDomainEventJob(job.data);
  },
  {
    connection: connection as never,
    concurrency: 5,
  }
);

worker.on('failed', (job, err) => {
  logger.error('Domain event job failed', {
    jobId: job?.id,
    eventType: job?.data?.eventType,
    error: err.message,
  });
});

// Outbox sweeper: rescues any PENDING or retry-due FAILED events if Redis missed an enqueue
async function sweepOutbox() {
  try {
    const due = await prisma.eventLog.findMany({
      where: {
        OR: [
          { status: 'PENDING', createdAt: { lt: new Date(Date.now() - 30_000) } },
          { status: 'FAILED', nextRetryAt: { lte: new Date() } },
        ],
      },
      take: 25,
    });

    for (const ev of due) {
      await domainEventsQueue.add(
        ev.eventType,
        {
          eventLogId: ev.id,
          tenantId: ev.tenantId,
          eventType: ev.eventType,
          payload: (ev.payload ?? {}) as Record<string, unknown>,
        },
        {
          jobId: `${ev.idempotencyKey}-retry-${ev.attempts}`,
          attempts: Math.max(1, ev.maxAttempts - ev.attempts),
          backoff: { type: 'exponential', delay: 2000 },
        }
      );
    }
  } catch (err) {
    logger.warn('Outbox sweep error', { error: err instanceof Error ? err.message : String(err) });
  }
}

const sweeper = setInterval(sweepOutbox, 30_000);

logger.info('ShopPilot notification-service BullMQ worker started');

process.on('SIGTERM', async () => {
  clearInterval(sweeper);
  await worker.close();
  await domainEventsQueue.close();
  await connection.quit();
  process.exit(0);
});
