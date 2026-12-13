import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { signJwt } from '@shoppilot/utilities';
import { env } from '../src/config/env.js';

const adminDb = {
  users: new Map<string, any>(),
  tenants: new Map<string, any>(),
  audits: [] as any[],
};

vi.mock('@shoppilot/database', () => {
  const prismaMock: any = {
    $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(prismaMock) : Promise.all(arg))),
    user: {
      findUnique: vi.fn(async ({ where }: any) => adminDb.users.get(where.id) ?? null),
      count: vi.fn(async () => adminDb.users.size),
    },
    tenant: {
      findUnique: vi.fn(async ({ where }: any) => {
        for (const t of adminDb.tenants.values()) {
          if (t.slug === where.slug || t.id === where.id) return t;
        }
        return null;
      }),
      findMany: vi.fn(async () => [...adminDb.tenants.values()]),
      count: vi.fn(async () => adminDb.tenants.size),
      create: vi.fn(async ({ data }: any) => {
        const t = { id: `t-${adminDb.tenants.size + 1}`, status: 'ACTIVE', ...data };
        adminDb.tenants.set(t.id, t);
        return t;
      }),
    },
    integrationConfig: {
      createMany: vi.fn(async () => ({ count: 3 })),
      findMany: vi.fn(async () => []),
    },
    order: { count: vi.fn(async () => 5), aggregate: vi.fn(async () => ({ _sum: { totalCents: 120000 } })) },
    aiAgentRun: { count: vi.fn(async () => 2), findMany: vi.fn(async () => []) },
    eventLog: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
    webhookEvent: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
    auditLog: {
      create: vi.fn(async ({ data }: any) => {
        adminDb.audits.push(data);
        return data;
      }),
      findMany: vi.fn(async () => adminDb.audits),
    },
  };
  return { prisma: prismaMock };
});

import { createApp } from '../src/app.js';

describe('Super-Admin API separation & platform management', () => {
  let ownerToken = '';
  let superToken = '';

  beforeEach(() => {
    adminDb.users.clear();
    adminDb.tenants.clear();
    adminDb.audits.length = 0;

    adminDb.users.set('u-owner', { id: 'u-owner', email: 'owner@stylekart.in', fullName: 'Riya', isSuperAdmin: false, isActive: true });
    adminDb.users.set('u-super', { id: 'u-super', email: 'superadmin@shoppilot.ai', fullName: 'Aarav', isSuperAdmin: true, isActive: true });
    adminDb.tenants.set('t-sk', { id: 't-sk', name: 'StyleKart', slug: 'stylekart', status: 'ACTIVE' });

    ownerToken = signJwt({ sub: 'u-owner', email: 'owner@stylekart.in', isSuperAdmin: false, type: 'user_access' }, env.JWT_ACCESS_SECRET, '15m');
    superToken = signJwt({ sub: 'u-super', email: 'superadmin@shoppilot.ai', isSuperAdmin: true, type: 'user_access' }, env.JWT_ACCESS_SECRET, '15m');
  });

  it('rejects ordinary business owners from /admin/* and allows Super-Admin provisioning', async () => {
    const app = createApp();

    const denied = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(denied.status).toBe(403);

    const overview = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${superToken}`);
    expect(overview.status).toBe(200);
    expect(overview.body.stats.totalTenants).toBe(1);

    const created = await request(app)
      .post('/api/v1/admin/tenants')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: 'NovaWear', slug: 'novawear', industry: 'Fashion', currency: 'INR' });
    expect(created.status).toBe(201);
    expect(adminDb.audits.some((a) => a.actorType === 'SUPER_ADMIN' && a.action === 'TENANT_CREATED')).toBe(true);
  });
});
