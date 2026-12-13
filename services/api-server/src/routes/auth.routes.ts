import crypto from 'node:crypto';
import { Router } from 'express';
import { prisma } from '@shoppilot/database';
import { loginSchema, registerUserSchema } from '@shoppilot/shared-types';
import {
  ConflictError,
  hashPassword,
  hashToken,
  signJwt,
  UnauthorizedError,
  verifyPassword,
  type UserAccessTokenPayload,
} from '@shoppilot/utilities';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

function issueTokens(user: { id: string; email: string; isSuperAdmin: boolean }) {
  const payload: UserAccessTokenPayload = {
    sub: user.id,
    email: user.email,
    isSuperAdmin: user.isSuperAdmin,
    type: 'user_access',
  };
  const accessToken = signJwt(payload, env.JWT_ACCESS_SECRET, env.JWT_ACCESS_TTL as never);
  const refreshToken = crypto.randomBytes(48).toString('hex');
  return { accessToken, refreshToken };
}

authRouter.post('/register', async (req, res, next) => {
  try {
    const body = registerUserSchema.parse(req.body);
    const email = body.email.toLowerCase();

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictError('An account with this email already exists');
    }

    if (body.workspaceSlug) {
      const slugTaken = await prisma.tenant.findUnique({ where: { slug: body.workspaceSlug } });
      if (slugTaken) {
        throw new ConflictError('Workspace slug is already in use');
      }
    }

    const passwordHash = await hashPassword(body.password);

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          fullName: body.fullName,
        },
        select: { id: true, email: true, fullName: true, isSuperAdmin: true },
      });

      let tenant = null;
      if (body.workspaceName && body.workspaceSlug) {
        tenant = await tx.tenant.create({
          data: {
            name: body.workspaceName,
            slug: body.workspaceSlug,
            industry: body.industry ?? 'General Retail',
            currency: 'INR',
          },
        });

        await tx.tenantMembership.create({
          data: {
            tenantId: tenant.id,
            userId: user.id,
            role: 'OWNER',
            status: 'ACTIVE',
          },
        });

        await tx.integrationConfig.createMany({
          data: [
            { tenantId: tenant.id, type: 'PAYMENT', provider: 'MOCK_PAY', isEnabled: true, isSimulated: true },
            { tenantId: tenant.id, type: 'SHIPPING', provider: 'MOCK_SHIP', isEnabled: true, isSimulated: true },
            { tenantId: tenant.id, type: 'NOTIFICATION', provider: 'MOCK_NOTIF', isEnabled: true, isSimulated: true },
          ],
        });
      }

      const { accessToken, refreshToken } = issueTokens(user);
      await tx.session.create({
        data: {
          userId: user.id,
          refreshTokenHash: hashToken(refreshToken),
          userAgent: req.headers['user-agent'] ?? null,
          ipAddress: req.ip ?? null,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: tenant?.id ?? null,
          actorUserId: user.id,
          actorType: 'USER',
          action: 'USER_REGISTERED',
          resourceType: 'User',
          resourceId: user.id,
          ipAddress: req.ip ?? null,
        },
      });

      return { user, tenant, accessToken, refreshToken };
    });

    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 3600 * 1000,
    });

    res.status(201).json({
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      memberships: result.tenant
        ? [
            {
              tenantId: result.tenant.id,
              tenantName: result.tenant.name,
              tenantSlug: result.tenant.slug,
              currency: result.tenant.currency,
              role: 'OWNER',
            },
          ]
        : [],
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const email = body.email.toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        memberships: {
          where: { status: 'ACTIVE', tenant: { status: 'ACTIVE' } },
          include: {
            tenant: { select: { id: true, name: true, slug: true, currency: true, industry: true } },
          },
        },
      },
    });

    if (!user || !user.isActive || !(await verifyPassword(user.passwordHash, body.password))) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const { accessToken, refreshToken } = issueTokens(user);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      }),
      prisma.session.create({
        data: {
          userId: user.id,
          refreshTokenHash: hashToken(refreshToken),
          userAgent: req.headers['user-agent'] ?? null,
          ipAddress: req.ip ?? null,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      }),
    ]);

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 3600 * 1000,
    });

    res.json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isSuperAdmin: user.isSuperAdmin,
      },
      accessToken,
      refreshToken,
      memberships: user.memberships.map((m) => ({
        tenantId: m.tenant.id,
        tenantName: m.tenant.name,
        tenantSlug: m.tenant.slug,
        currency: m.tenant.currency,
        industry: m.tenant.industry,
        role: m.role,
      })),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const rawToken =
      (req.cookies?.refreshToken as string | undefined) ??
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);

    if (!rawToken) {
      throw new UnauthorizedError('Missing refresh token');
    }

    const session = await prisma.session.findUnique({
      where: { refreshTokenHash: hashToken(rawToken) },
      include: { user: true },
    });

    if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) {
      throw new UnauthorizedError('Refresh session expired or revoked');
    }

    const { accessToken, refreshToken } = issueTokens(session.user);

    await prisma.$transaction([
      prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      }),
      prisma.session.create({
        data: {
          userId: session.user.id,
          refreshTokenHash: hashToken(refreshToken),
          userAgent: req.headers['user-agent'] ?? null,
          ipAddress: req.ip ?? null,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      }),
    ]);

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 3600 * 1000,
    });

    res.json({ accessToken, refreshToken });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const rawToken =
      (req.cookies?.refreshToken as string | undefined) ??
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);

    if (rawToken) {
      await prisma.session.updateMany({
        where: { refreshTokenHash: hashToken(rawToken), userId: req.authUser!.id },
        data: { revokedAt: new Date() },
      });
    }

    res.clearCookie('refreshToken');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const memberships = await prisma.tenantMembership.findMany({
      where: { userId: req.authUser!.id, status: 'ACTIVE', tenant: { status: 'ACTIVE' } },
      include: {
        tenant: { select: { id: true, name: true, slug: true, currency: true, industry: true } },
      },
    });

    res.json({
      user: req.authUser,
      memberships: memberships.map((m) => ({
        tenantId: m.tenant.id,
        tenantName: m.tenant.name,
        tenantSlug: m.tenant.slug,
        currency: m.tenant.currency,
        industry: m.tenant.industry,
        role: m.role,
      })),
    });
  } catch (err) {
    next(err);
  }
});
