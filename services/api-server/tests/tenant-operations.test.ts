import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { signJwt } from '@shoppilot/utilities';
import { env } from '../src/config/env.js';

const db = {
  tenants: new Map<string, any>(),
  users: new Map<string, any>(),
  memberships: new Map<string, any>(),
  products: new Map<string, any>(),
  variants: new Map<string, any>(),
  movements: [] as any[],
  orders: new Map<string, any>(),
  payments: new Map<string, any>(),
  shipments: new Map<string, any>(),
  shipmentEvents: [] as any[],
  events: [] as any[],
  audits: [] as any[],
};

vi.mock('@shoppilot/database', () => {
  const prismaMock: any = {
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(prismaMock) : Promise.all(arg))),
    user: {
      findUnique: vi.fn(async ({ where }: any) => db.users.get(where.id) ?? null),
    },
    tenantMembership: {
      findUnique: vi.fn(async ({ where }: any) => {
        const key = `${where.tenantId_userId.tenantId}:${where.tenantId_userId.userId}`;
        const m = db.memberships.get(key);
        return m ? { ...m, tenant: db.tenants.get(m.tenantId) } : null;
      }),
    },
    product: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => {
        const p = {
          id: `prod-${db.products.size + 1}`,
          ...data,
          variants: (data.variants?.create ?? []).map((v: any) => {
            const vr = { id: crypto.randomUUID(), ...v };
            db.variants.set(vr.id, vr);
            return vr;
          }),
        };
        db.products.set(p.id, p);
        return p;
      }),
    },
    productVariant: {
      findFirst: vi.fn(async ({ where }: any) => {
        const v = db.variants.get(where.id);
        return v && v.tenantId === where.tenantId ? v : null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const v = db.variants.get(where.id);
        Object.assign(v, data);
        return v;
      }),
    },
    inventoryMovement: {
      create: vi.fn(async ({ data }: any) => {
        db.movements.push(data);
        return data;
      }),
    },
    inventoryAlert: { updateMany: vi.fn(async () => ({ count: 0 })) },
    payment: {
      findFirst: vi.fn(async ({ where }: any) => {
        const p = db.payments.get(where.id);
        return p && p.tenantId === where.tenantId ? p : null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const p = db.payments.get(where.id);
        Object.assign(p, data);
        return p;
      }),
    },
    order: {
      findFirst: vi.fn(async ({ where }: any) => {
        const o = db.orders.get(where.id);
        return o && o.tenantId === where.tenantId ? o : null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const o = db.orders.get(where.id);
        Object.assign(o, data);
        return o;
      }),
    },
    shipment: {
      findFirst: vi.fn(async ({ where }: any) => {
        const s = db.shipments.get(where.id);
        return s && s.tenantId === where.tenantId ? s : null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const s = db.shipments.get(where.id);
        Object.assign(s, data);
        return { ...s, events: db.shipmentEvents.filter((e) => e.shipmentId === s.id) };
      }),
    },
    shipmentEvent: {
      create: vi.fn(async ({ data }: any) => {
        db.shipmentEvents.push(data);
        return data;
      }),
    },
    eventLog: {
      create: vi.fn(async ({ data }: any) => {
        const ev = { id: `ev-${db.events.length + 1}`, ...data };
        db.events.push(ev);
        return ev;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: any) => {
        db.audits.push(data);
        return data;
      }),
    },
  };
  return { prisma: prismaMock };
});

import { createApp } from '../src/app.js';

describe('Tenant Operations APIs (Products, Inventory, Refunds, Shipments)', () => {
  let ownerToken = '';
  let staffToken = '';

  beforeEach(() => {
    db.tenants.clear();
    db.users.clear();
    db.memberships.clear();
    db.products.clear();
    db.variants.clear();
    db.orders.clear();
    db.payments.clear();
    db.shipments.clear();
    db.movements.length = 0;
    db.shipmentEvents.length = 0;
    db.events.length = 0;
    db.audits.length = 0;

    db.tenants.set('t-sk', { id: 't-sk', slug: 'stylekart', name: 'StyleKart', currency: 'INR', status: 'ACTIVE' });
    db.users.set('u-owner', { id: 'u-owner', email: 'owner@stylekart.in', fullName: 'Riya', isSuperAdmin: false, isActive: true });
    db.users.set('u-staff', { id: 'u-staff', email: 'staff@stylekart.in', fullName: 'Kabir', isSuperAdmin: false, isActive: true });
    db.memberships.set('t-sk:u-owner', { id: 'm1', tenantId: 't-sk', userId: 'u-owner', role: 'OWNER', status: 'ACTIVE' });
    db.memberships.set('t-sk:u-staff', { id: 'm2', tenantId: 't-sk', userId: 'u-staff', role: 'STAFF', status: 'ACTIVE' });

    ownerToken = signJwt({ sub: 'u-owner', email: 'owner@stylekart.in', isSuperAdmin: false, type: 'user_access' }, env.JWT_ACCESS_SECRET, '15m');
    staffToken = signJwt({ sub: 'u-staff', email: 'staff@stylekart.in', isSuperAdmin: false, type: 'user_access' }, env.JWT_ACCESS_SECRET, '15m');

    db.orders.set('ord-1', {
      id: 'ord-1',
      tenantId: 't-sk',
      orderNumber: 'ORD-1024',
      status: 'CONFIRMED',
      paymentStatus: 'PAID',
      customer: { email: 'rahul@example.com' },
    });
    db.payments.set('pay-1', {
      id: 'pay-1',
      tenantId: 't-sk',
      orderId: 'ord-1',
      provider: 'MOCK_PAY',
      providerPaymentId: 'pay_mock_1',
      status: 'SUCCEEDED',
      amountCents: 249900,
      order: db.orders.get('ord-1'),
    });
    db.shipments.set('ship-1', {
      id: 'ship-1',
      tenantId: 't-sk',
      orderId: 'ord-1',
      status: 'IN_TRANSIT',
      order: db.orders.get('ord-1'),
    });
  });

  it('creates product + variants and adjusts inventory with movement log', async () => {
    const app = createApp();
    const createRes = await request(app)
      .post('/api/v1/tenant/products')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('X-Tenant-Id', 't-sk')
      .send({
        name: 'Merino Crew Sweater',
        slug: 'merino-crew-sweater',
        description: 'Fine gauge merino wool knit',
        basePriceCents: 399900,
        variants: [
          { sku: 'SK-MCN-NVY-M', size: 'M', color: 'Navy', priceCents: 399900, stockQuantity: 10, lowStockThreshold: 3 },
        ],
      });
    expect(createRes.status).toBe(201);
    const variantId = createRes.body.product.variants[0].id;

    const adjRes = await request(app)
      .post('/api/v1/tenant/inventory/adjustments')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('X-Tenant-Id', 't-sk')
      .send({
        variantId,
        quantityDelta: -8,
        type: 'ADJUSTMENT',
        reason: 'Damaged batch write-off',
      });
    expect(adjRes.status).toBe(200);
    expect(adjRes.body.variant.stockQuantity).toBe(2);
    expect(db.events.some((e) => e.eventType === 'inventory.low_stock')).toBe(true);
  });

  it('enforces refund RBAC and simulates shipment delay', async () => {
    const app = createApp();
    const staffRefund = await request(app)
      .post('/api/v1/tenant/payments/pay-1/refund')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('X-Tenant-Id', 't-sk')
      .send({ reason: 'Test' });
    expect(staffRefund.status).toBe(403);

    const ownerRefund = await request(app)
      .post('/api/v1/tenant/payments/pay-1/refund')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Tenant-Id', 't-sk')
      .send({ reason: 'Customer requested refund' });
    expect(ownerRefund.status).toBe(200);
    expect(ownerRefund.body.payment.status).toBe('REFUNDED');

    const delayRes = await request(app)
      .post('/api/v1/tenant/shipments/ship-1/simulate-event')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('X-Tenant-Id', 't-sk')
      .send({
        status: 'DELAYED',
        location: 'Mumbai Hub',
        description: 'Monsoon transit backlog',
      });
    expect(delayRes.status).toBe(200);
    expect(delayRes.body.shipment.status).toBe('DELAYED');
    expect(db.events.some((e) => e.eventType === 'shipment.delayed')).toBe(true);
  });
});
