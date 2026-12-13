import { Router } from 'express';
import { z } from 'zod';
import { Redis } from 'ioredis';
import { prisma, type Prisma } from '@shoppilot/database';
import { ConflictError, NotFoundError } from '@shoppilot/utilities';
import { env } from '../config/env.js';
import { requireAuth, requireSuperAdmin } from '../middleware/auth.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireSuperAdmin);

adminRouter.get('/overview', async (_req, res, next) => {
  try {
    const [
      totalTenants,
      activeTenants,
      totalUsers,
      totalOrders,
      gmvAgg,
      totalAiRuns,
      deadLetterEvents,
      failedWebhooks,
    ] = await Promise.all([
      prisma.tenant.count(),
      prisma.tenant.count({ where: { status: 'ACTIVE' } }),
      prisma.user.count(),
      prisma.order.count(),
      prisma.order.aggregate({ where: { paymentStatus: 'PAID' }, _sum: { totalCents: true } }),
      prisma.aiAgentRun.count(),
      prisma.eventLog.count({ where: { status: 'DEAD_LETTER' } }),
      prisma.webhookEvent.count({ where: { status: 'FAILED' } }),
    ]);

    res.json({
      stats: {
        totalTenants,
        activeTenants,
        totalUsers,
        totalOrders,
        platformGmvCents: gmvAgg._sum.totalCents ?? 0,
        totalAiRuns,
        deadLetterEvents,
        failedWebhooks,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/tenants', async (_req, res, next) => {
  try {
    const tenants = await prisma.tenant.findMany({
      include: {
        _count: {
          select: {
            memberships: true,
            products: true,
            orders: true,
            customers: true,
            aiAgentRuns: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ tenants });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/tenants', async (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().min(2).max(80),
        slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/),
        industry: z.string().min(2).max(80),
        currency: z.string().min(3).max(5).default('INR'),
      })
      .parse(req.body);

    const existing = await prisma.tenant.findUnique({ where: { slug: body.slug } });
    if (existing) throw new ConflictError('Tenant slug already exists');

    const tenant = await prisma.$transaction(async (tx) => {
      const t = await tx.tenant.create({
        data: {
          name: body.name,
          slug: body.slug,
          industry: body.industry,
          currency: body.currency,
        },
      });
      await tx.integrationConfig.createMany({
        data: [
          { tenantId: t.id, type: 'PAYMENT', provider: 'MOCK_PAY', isEnabled: true, isSimulated: true },
          { tenantId: t.id, type: 'SHIPPING', provider: 'MOCK_SHIP', isEnabled: true, isSimulated: true },
          { tenantId: t.id, type: 'NOTIFICATION', provider: 'MOCK_NOTIF', isEnabled: true, isSimulated: true },
        ],
      });
      await tx.auditLog.create({
        data: {
          tenantId: t.id,
          actorUserId: req.authUser!.id,
          actorType: 'SUPER_ADMIN',
          action: 'TENANT_CREATED',
          resourceType: 'Tenant',
          resourceId: t.id,
          metadata: { slug: t.slug },
        },
      });
      return t;
    });

    res.status(201).json({ tenant });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/tenants/:id', async (req, res, next) => {
  try {
    const body = z
      .object({
        status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
        aiConfig: z.record(z.unknown()).optional(),
      })
      .parse(req.body);

    const existing = await prisma.tenant.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) throw new NotFoundError('Tenant not found');

    const updated = await prisma.$transaction(async (tx) => {
      const t = await tx.tenant.update({
        where: { id: existing.id },
        data: {
          ...(body.status ? { status: body.status } : {}),
          ...(body.aiConfig ? { aiConfig: body.aiConfig as Prisma.InputJsonValue } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: t.id,
          actorUserId: req.authUser!.id,
          actorType: 'SUPER_ADMIN',
          action: 'TENANT_UPDATED',
          resourceType: 'Tenant',
          resourceId: t.id,
          metadata: body as Prisma.InputJsonValue,
        },
      });
      return t;
    });
    res.json({ tenant: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/users', async (_req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        fullName: true,
        isSuperAdmin: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        memberships: {
          include: { tenant: { select: { id: true, name: true, slug: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:id', async (req, res, next) => {
  try {
    const body = z.object({ isActive: z.boolean() }).parse(req.body);
    const updated = await prisma.user.update({
      where: { id: String(req.params.id) },
      data: { isActive: body.isActive },
      select: { id: true, email: true, fullName: true, isActive: true, isSuperAdmin: true },
    });
    await prisma.auditLog.create({
      data: {
        actorUserId: req.authUser!.id,
        actorType: 'SUPER_ADMIN',
        action: 'USER_STATUS_UPDATED',
        resourceType: 'User',
        resourceId: updated.id,
        metadata: { isActive: body.isActive },
      },
    });
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/health', async (_req, res) => {
  let postgres = { status: 'down', message: '' };
  try {
    await prisma.$queryRaw`SELECT 1`;
    postgres = { status: 'up', message: 'Connected' };
  } catch (err) {
    postgres = { status: 'down', message: err instanceof Error ? err.message : 'Unreachable' };
  }

  let redis = { status: 'down', message: '' };
  if (env.NODE_ENV !== 'test') {
    const client = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    try {
      await client.connect();
      const pong = await client.ping();
      redis = { status: pong === 'PONG' ? 'up' : 'degraded', message: pong };
    } catch (err) {
      redis = { status: 'down', message: err instanceof Error ? err.message : 'Unreachable' };
    } finally {
      client.disconnect();
    }
  } else {
    redis = { status: 'test_skipped', message: 'Test mode' };
  }

  let aiAgent = { status: 'down', providerMode: 'UNKNOWN' };
  try {
    const resp = await fetch(`${env.AI_AGENT_URL}/internal/ai/health`);
    if (resp.ok) {
      const data = (await resp.json()) as { providerMode?: string };
      aiAgent = { status: 'up', providerMode: data.providerMode ?? 'LOCAL_MOCK' };
    }
  } catch {
    aiAgent = { status: 'down', providerMode: 'UNREACHABLE' };
  }

  const [pendingEvents, failedEvents, deadLetterEvents] = await Promise.all([
    prisma.eventLog.count({ where: { status: 'PENDING' } }),
    prisma.eventLog.count({ where: { status: 'FAILED' } }),
    prisma.eventLog.count({ where: { status: 'DEAD_LETTER' } }),
  ]);

  res.json({
    services: { postgres, redis, aiAgent },
    queues: { pendingEvents, failedEvents, deadLetterEvents },
    timestamp: new Date().toISOString(),
  });
});

adminRouter.get('/integrations/errors', async (_req, res, next) => {
  try {
    const [degradedConfigs, failedWebhooks, deadEvents] = await Promise.all([
      prisma.integrationConfig.findMany({
        where: { healthStatus: { not: 'HEALTHY' } },
        include: { tenant: { select: { name: true, slug: true } } },
      }),
      prisma.webhookEvent.findMany({
        where: { status: 'FAILED' },
        include: { tenant: { select: { name: true, slug: true } } },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      prisma.eventLog.findMany({
        where: { status: { in: ['FAILED', 'DEAD_LETTER'] } },
        include: { tenant: { select: { name: true, slug: true } } },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);

    res.json({ degradedConfigs, failedWebhooks, deadEvents });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/ai-runs', async (_req, res, next) => {
  try {
    const runs = await prisma.aiAgentRun.findMany({
      include: {
        tenant: { select: { name: true, slug: true } },
        user: { select: { email: true, fullName: true } },
        _count: { select: { toolExecutions: true, approvalRequests: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ runs });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-logs', async (_req, res, next) => {
  try {
    const logs = await prisma.auditLog.findMany({
      include: {
        tenant: { select: { name: true, slug: true } },
        actorUser: { select: { email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 80,
    });
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});
