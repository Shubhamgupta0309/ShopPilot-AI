import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { signJwt } from '@shoppilot/utilities';
import { env } from '../src/config/env.js';

const aiStore = {
  tenants: new Map<string, any>(),
  users: new Map<string, any>(),
  memberships: new Map<string, any>(),
  approvals: new Map<string, any>(),
  payments: new Map<string, any>(),
  orders: new Map<string, any>(),
  audits: [] as any[],
  events: [] as any[],
};

vi.mock('@shoppilot/database', () => {
  const prismaMock: any = {
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(prismaMock) : Promise.all(arg))),
    user: {
      findUnique: vi.fn(async ({ where }: any) => aiStore.users.get(where.id) ?? null),
    },
    tenantMembership: {
      findUnique: vi.fn(async ({ where }: any) => {
        const m = aiStore.memberships.get(`${where.tenantId_userId.tenantId}:${where.tenantId_userId.userId}`);
        return m ? { ...m, tenant: aiStore.tenants.get(m.tenantId) } : null;
      }),
    },
    aiApprovalRequest: {
      findFirst: vi.fn(async ({ where }: any) => {
        const a = aiStore.approvals.get(where.id);
        return a && a.tenantId === where.tenantId ? a : null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const a = aiStore.approvals.get(where.id);
        Object.assign(a, data);
        return a;
      }),
    },
    payment: {
      findFirst: vi.fn(async ({ where }: any) => {
        const p = aiStore.payments.get(where.id);
        return p && p.tenantId === where.tenantId ? p : null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const p = aiStore.payments.get(where.id);
        Object.assign(p, data);
        return p;
      }),
    },
    order: {
      update: vi.fn(async ({ where, data }: any) => {
        const o = aiStore.orders.get(where.id);
        Object.assign(o, data);
        return o;
      }),
    },
    eventLog: {
      create: vi.fn(async ({ data }: any) => {
        aiStore.events.push(data);
        return data;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: any) => {
        aiStore.audits.push(data);
        return data;
      }),
    },
  };
  return { prisma: prismaMock };
});

import { createApp } from '../src/app.js';

describe('AI Human-in-the-Loop Approval RBAC & Execution', () => {
  let ownerToken = '';
  let staffToken = '';
  let viewerToken = '';

  beforeEach(() => {
    aiStore.tenants.clear();
    aiStore.users.clear();
    aiStore.memberships.clear();
    aiStore.approvals.clear();
    aiStore.payments.clear();
    aiStore.orders.clear();
    aiStore.audits.length = 0;
    aiStore.events.length = 0;

    aiStore.tenants.set('t-sk', { id: 't-sk', slug: 'stylekart', name: 'StyleKart', currency: 'INR', status: 'ACTIVE' });
    aiStore.users.set('u-owner', { id: 'u-owner', email: 'owner@stylekart.in', fullName: 'Riya', isSuperAdmin: false, isActive: true });
    aiStore.users.set('u-staff', { id: 'u-staff', email: 'staff@stylekart.in', fullName: 'Kabir', isSuperAdmin: false, isActive: true });
    aiStore.users.set('u-viewer', { id: 'u-viewer', email: 'viewer@stylekart.in', fullName: 'Neha', isSuperAdmin: false, isActive: true });

    aiStore.memberships.set('t-sk:u-owner', { id: 'm1', tenantId: 't-sk', userId: 'u-owner', role: 'OWNER', status: 'ACTIVE' });
    aiStore.memberships.set('t-sk:u-staff', { id: 'm2', tenantId: 't-sk', userId: 'u-staff', role: 'STAFF', status: 'ACTIVE' });
    aiStore.memberships.set('t-sk:u-viewer', { id: 'm3', tenantId: 't-sk', userId: 'u-viewer', role: 'VIEWER', status: 'ACTIVE' });

    ownerToken = signJwt({ sub: 'u-owner', email: 'owner@stylekart.in', isSuperAdmin: false, type: 'user_access' }, env.JWT_ACCESS_SECRET, '15m');
    staffToken = signJwt({ sub: 'u-staff', email: 'staff@stylekart.in', isSuperAdmin: false, type: 'user_access' }, env.JWT_ACCESS_SECRET, '15m');
    viewerToken = signJwt({ sub: 'u-viewer', email: 'viewer@stylekart.in', isSuperAdmin: false, type: 'user_access' }, env.JWT_ACCESS_SECRET, '15m');

    aiStore.orders.set('ord-1', { id: 'ord-1', orderNumber: 'ORD-1024', paymentStatus: 'PAID', customer: { email: 'rahul@example.com' } });
    aiStore.payments.set('pay-1', {
      id: 'pay-1',
      tenantId: 't-sk',
      orderId: 'ord-1',
      provider: 'MOCK_PAY',
      providerPaymentId: 'pay_mock_1024',
      status: 'SUCCEEDED',
      amountCents: 349900,
      order: aiStore.orders.get('ord-1'),
    });
    aiStore.approvals.set('app-refund', {
      id: 'app-refund',
      tenantId: 't-sk',
      actionType: 'REFUND_PAYMENT',
      targetType: 'Payment',
      targetId: 'pay-1',
      payload: {},
      rationale: 'Shipment delayed >72h, customer requested refund',
      status: 'PENDING',
    });
  });

  it('blocks VIEWER and STAFF from approving high-risk REFUND_PAYMENT and allows OWNER', async () => {
    const app = createApp();

    const viewerRes = await request(app)
      .post('/api/v1/tenant/ai/approvals/app-refund/approve')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Tenant-Id', 't-sk');
    expect(viewerRes.status).toBe(403);

    const staffRes = await request(app)
      .post('/api/v1/tenant/ai/approvals/app-refund/approve')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('X-Tenant-Id', 't-sk');
    expect(staffRes.status).toBe(403);

    const ownerRes = await request(app)
      .post('/api/v1/tenant/ai/approvals/app-refund/approve')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Tenant-Id', 't-sk');
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.approval.status).toBe('EXECUTED');
    expect(aiStore.payments.get('pay-1').status).toBe('REFUNDED');
    expect(aiStore.audits.some((a) => a.actorType === 'AI_APPROVED')).toBe(true);
  });
});
