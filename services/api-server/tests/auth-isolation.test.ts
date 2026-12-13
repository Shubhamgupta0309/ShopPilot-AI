import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { hashPassword, signJwt } from '@shoppilot/utilities';
import { env } from '../src/config/env.js';

// In-memory store backing mocked Prisma calls for deterministic isolation tests
const mockStore = {
  users: new Map<string, any>(),
  tenants: new Map<string, any>(),
  memberships: new Map<string, any>(),
  sessions: new Map<string, any>(),
  auditLogs: [] as any[],
};

vi.mock('@shoppilot/database', () => {
  const prismaMock: any = {
    $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
    $transaction: vi.fn(async (arg: any) => {
      if (typeof arg === 'function') {
        return arg(prismaMock);
      }
      return Promise.all(arg);
    }),
    user: {
      findUnique: vi.fn(async ({ where }: any) => {
        for (const u of mockStore.users.values()) {
          if ((where.id && u.id === where.id) || (where.email && u.email === where.email)) {
            const memberships = [...mockStore.memberships.values()]
              .filter((m) => m.userId === u.id)
              .map((m) => ({ ...m, tenant: mockStore.tenants.get(m.tenantId) }));
            return { ...u, memberships };
          }
        }
        return null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const user = { id: `user-${mockStore.users.size + 1}`, isSuperAdmin: false, isActive: true, ...data };
        mockStore.users.set(user.id, user);
        return user;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const u = mockStore.users.get(where.id);
        Object.assign(u, data);
        return u;
      }),
    },
    tenant: {
      findUnique: vi.fn(async ({ where }: any) => {
        for (const t of mockStore.tenants.values()) {
          if ((where.id && t.id === where.id) || (where.slug && t.slug === where.slug)) {
            return t;
          }
        }
        return null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const tenant = { id: `tenant-${mockStore.tenants.size + 1}`, status: 'ACTIVE', currency: 'INR', ...data };
        mockStore.tenants.set(tenant.id, tenant);
        return tenant;
      }),
    },
    tenantMembership: {
      findUnique: vi.fn(async ({ where }: any) => {
        const key = `${where.tenantId_userId.tenantId}:${where.tenantId_userId.userId}`;
        const m = mockStore.memberships.get(key);
        if (!m) return null;
        return { ...m, tenant: mockStore.tenants.get(m.tenantId) };
      }),
      findMany: vi.fn(async ({ where }: any) => {
        return [...mockStore.memberships.values()]
          .filter((m) => m.userId === where.userId)
          .map((m) => ({ ...m, tenant: mockStore.tenants.get(m.tenantId) }));
      }),
      create: vi.fn(async ({ data }: any) => {
        const m = { id: `mem-${mockStore.memberships.size + 1}`, status: 'ACTIVE', ...data };
        mockStore.memberships.set(`${m.tenantId}:${m.userId}`, m);
        return m;
      }),
    },
    integrationConfig: {
      createMany: vi.fn(async () => ({ count: 3 })),
    },
    session: {
      create: vi.fn(async ({ data }: any) => {
        const s = { id: `sess-${mockStore.sessions.size + 1}`, ...data };
        mockStore.sessions.set(s.refreshTokenHash, s);
        return s;
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        const s = mockStore.sessions.get(where.refreshTokenHash);
        if (!s) return null;
        return { ...s, user: mockStore.users.get(s.userId) };
      }),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    auditLog: {
      create: vi.fn(async ({ data }: any) => {
        mockStore.auditLogs.push(data);
        return data;
      }),
    },
  };
  return { prisma: prismaMock };
});

import { createApp } from '../src/app.js';
import { requireAuth, requireRole, requireSuperAdmin, requireTenantMembership } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

describe('API Auth, Tenant Isolation & RBAC', () => {
  beforeEach(async () => {
    mockStore.users.clear();
    mockStore.tenants.clear();
    mockStore.memberships.clear();
    mockStore.sessions.clear();
    mockStore.auditLogs.length = 0;

    const pw = await hashPassword('Password123!');
    mockStore.tenants.set('t-stylekart', {
      id: 't-stylekart',
      name: 'StyleKart',
      slug: 'stylekart',
      currency: 'INR',
      industry: 'Clothing',
      status: 'ACTIVE',
    });
    mockStore.tenants.set('t-urbannest', {
      id: 't-urbannest',
      name: 'UrbanNest',
      slug: 'urbannest',
      currency: 'INR',
      industry: 'Home Decor',
      status: 'ACTIVE',
    });

    mockStore.users.set('u-owner', {
      id: 'u-owner',
      email: 'owner@stylekart.in',
      passwordHash: pw,
      fullName: 'Riya',
      isSuperAdmin: false,
      isActive: true,
    });
    mockStore.users.set('u-viewer', {
      id: 'u-viewer',
      email: 'viewer@stylekart.in',
      passwordHash: pw,
      fullName: 'Neha',
      isSuperAdmin: false,
      isActive: true,
    });
    mockStore.users.set('u-admin', {
      id: 'u-admin',
      email: 'superadmin@shoppilot.ai',
      passwordHash: pw,
      fullName: 'Aarav',
      isSuperAdmin: true,
      isActive: true,
    });

    mockStore.memberships.set('t-stylekart:u-owner', {
      id: 'm1',
      tenantId: 't-stylekart',
      userId: 'u-owner',
      role: 'OWNER',
      status: 'ACTIVE',
    });
    mockStore.memberships.set('t-stylekart:u-viewer', {
      id: 'm2',
      tenantId: 't-stylekart',
      userId: 'u-viewer',
      role: 'VIEWER',
      status: 'ACTIVE',
    });
  });

  it('registers a user + workspace and logs in with Argon2id verification', async () => {
    const app = createApp();
    const regRes = await request(app).post('/api/v1/auth/register').send({
      email: 'newowner@glowcare.in',
      password: 'StrongPassword!99',
      fullName: 'Ananya',
      workspaceName: 'GlowCare',
      workspaceSlug: 'glowcare',
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.accessToken).toBeTruthy();
    expect(regRes.body.memberships[0].role).toBe('OWNER');

    const badLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'owner@stylekart.in',
      password: 'WrongPassword',
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'owner@stylekart.in',
      password: 'Password123!',
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.memberships).toHaveLength(1);
    expect(goodLogin.body.memberships[0].tenantSlug).toBe('stylekart');
  });

  it('blocks cross-tenant X-Tenant-Id spoofing and enforces RBAC + SuperAdmin separation', async () => {
    const testApp = express();
    testApp.use(express.json());
    testApp.get(
      '/tenant/orders',
      requireAuth,
      requireTenantMembership,
      requireRole('workspace:read'),
      (req, res) => res.json({ tenantId: req.tenantContext!.tenantId })
    );
    testApp.post(
      '/tenant/refund',
      requireAuth,
      requireTenantMembership,
      requireRole('payments:refund'),
      (_req, res) => res.json({ refunded: true })
    );
    testApp.get('/admin/tenants', requireAuth, requireSuperAdmin, (_req, res) =>
      res.json({ ok: true })
    );
    testApp.use(errorHandler);

    const ownerToken = signJwt(
      { sub: 'u-owner', email: 'owner@stylekart.in', isSuperAdmin: false, type: 'user_access' },
      env.JWT_ACCESS_SECRET,
      '15m'
    );
    const viewerToken = signJwt(
      { sub: 'u-viewer', email: 'viewer@stylekart.in', isSuperAdmin: false, type: 'user_access' },
      env.JWT_ACCESS_SECRET,
      '15m'
    );
    const superToken = signJwt(
      { sub: 'u-admin', email: 'superadmin@shoppilot.ai', isSuperAdmin: true, type: 'user_access' },
      env.JWT_ACCESS_SECRET,
      '15m'
    );

    // Owner accessing their own StyleKart workspace succeeds
    const ownRes = await request(testApp)
      .get('/tenant/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Tenant-Id', 't-stylekart');
    expect(ownRes.status).toBe(200);
    expect(ownRes.body.tenantId).toBe('t-stylekart');

    // Owner spoofing UrbanNest tenant ID is blocked and audited
    const spoofRes = await request(testApp)
      .get('/tenant/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Tenant-Id', 't-urbannest');
    expect(spoofRes.status).toBe(403);
    expect(mockStore.auditLogs.some((l) => l.action === 'TENANT_ACCESS_DENIED')).toBe(true);

    // Viewer cannot issue refunds
    const viewerRefund = await request(testApp)
      .post('/tenant/refund')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('X-Tenant-Id', 't-stylekart');
    expect(viewerRefund.status).toBe(403);

    // Owner can issue refunds
    const ownerRefund = await request(testApp)
      .post('/tenant/refund')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Tenant-Id', 't-stylekart');
    expect(ownerRefund.status).toBe(200);

    // Ordinary owner cannot access Super-Admin routes
    const nonAdminRes = await request(testApp)
      .get('/admin/tenants')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(nonAdminRes.status).toBe(403);

    // Super-Admin succeeds
    const adminRes = await request(testApp)
      .get('/admin/tenants')
      .set('Authorization', `Bearer ${superToken}`);
    expect(adminRes.status).toBe(200);
  });
});
