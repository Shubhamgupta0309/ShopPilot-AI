import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockDb = {
  eventLogs: new Map<string, any>(),
  notifications: [] as any[],
  alerts: [] as any[],
  shipments: [] as any[],
};

vi.mock('@shoppilot/database', () => ({
  prisma: {
    eventLog: {
      findFirst: vi.fn(async ({ where }: any) => {
        const ev = mockDb.eventLogs.get(where.id);
        return ev && ev.tenantId === where.tenantId ? ev : null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const ev = mockDb.eventLogs.get(where.id);
        Object.assign(ev, data);
        return ev;
      }),
    },
    integrationConfig: {
      findFirst: vi.fn(async () => null),
    },
    shipment: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => {
        mockDb.shipments.push(data);
        return data;
      }),
    },
    notificationLog: {
      create: vi.fn(async ({ data }: any) => {
        mockDb.notifications.push(data);
        return data;
      }),
    },
    inventoryAlert: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => {
        mockDb.alerts.push(data);
        return data;
      }),
    },
  },
}));

import { processDomainEventJob } from '../src/processor.js';

describe('Domain event processor idempotency & retries', () => {
  beforeEach(() => {
    mockDb.eventLogs.clear();
    mockDb.notifications.length = 0;
    mockDb.alerts.length = 0;
    mockDb.shipments.length = 0;
  });

  it('processes payment.succeeded once and skips duplicate deliveries idempotently', async () => {
    mockDb.eventLogs.set('ev-1', {
      id: 'ev-1',
      tenantId: 't-stylekart',
      eventType: 'payment.succeeded',
      idempotencyKey: 'pay-1',
      status: 'PENDING',
      attempts: 0,
      maxAttempts: 5,
      payload: {
        orderId: 'ord-1',
        orderNumber: 'ORD-2001',
        customerEmail: 'rahul@example.com',
      },
    });

    const first = await processDomainEventJob({
      eventLogId: 'ev-1',
      tenantId: 't-stylekart',
      eventType: 'payment.succeeded',
      payload: {},
    });
    expect(first.skipped).toBe(false);
    expect(mockDb.shipments).toHaveLength(1);
    expect(mockDb.notifications).toHaveLength(1);
    expect(mockDb.eventLogs.get('ev-1').status).toBe('COMPLETED');

    // Duplicate delivery must be skipped without creating duplicate shipments or emails
    const second = await processDomainEventJob({
      eventLogId: 'ev-1',
      tenantId: 't-stylekart',
      eventType: 'payment.succeeded',
      payload: {},
    });
    expect(second.skipped).toBe(true);
    expect(mockDb.shipments).toHaveLength(1);
    expect(mockDb.notifications).toHaveLength(1);
  });

  it('transitions failing event to DEAD_LETTER after maxAttempts', async () => {
    const { prisma } = await import('@shoppilot/database');
    (prisma.inventoryAlert.create as any).mockRejectedValueOnce(new Error('DB transient error'));

    mockDb.eventLogs.set('ev-2', {
      id: 'ev-2',
      tenantId: 't-stylekart',
      eventType: 'inventory.low_stock',
      idempotencyKey: 'low-2',
      status: 'FAILED',
      attempts: 4,
      maxAttempts: 5,
      payload: { variantId: 'var-1', threshold: 5, currentStock: 2 },
    });

    await expect(
      processDomainEventJob({
        eventLogId: 'ev-2',
        tenantId: 't-stylekart',
        eventType: 'inventory.low_stock',
        payload: {},
      })
    ).rejects.toThrow('DB transient error');

    expect(mockDb.eventLogs.get('ev-2').status).toBe('DEAD_LETTER');
    expect(mockDb.eventLogs.get('ev-2').attempts).toBe(5);
  });
});
