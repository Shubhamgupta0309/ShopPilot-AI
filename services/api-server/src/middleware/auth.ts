import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '@shoppilot/database';
import { hasPermission, type Permission, type TenantRole } from '@shoppilot/shared-types';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  verifyJwt,
  type CustomerAccessTokenPayload,
  type UserAccessTokenPayload,
} from '@shoppilot/utilities';
import { env } from '../config/env.js';

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  return header.slice(7).trim();
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedError('Missing Bearer access token');
    }
    const payload = verifyJwt<UserAccessTokenPayload>(token, env.JWT_ACCESS_SECRET);
    if (payload.type !== 'user_access') {
      throw new UnauthorizedError('Invalid token type');
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, fullName: true, isSuperAdmin: true, isActive: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedError('User account inactive or missing');
    }

    req.authUser = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      isSuperAdmin: user.isSuperAdmin,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireTenantMembership(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.authUser) {
      throw new UnauthorizedError('Authentication required');
    }

    const tenantIdHeader = req.headers['x-tenant-id'];
    const tenantId = typeof tenantIdHeader === 'string' ? tenantIdHeader.trim() : '';

    if (!tenantId) {
      throw new ValidationError('Missing X-Tenant-Id header');
    }

    const membership = await prisma.tenantMembership.findUnique({
      where: {
        tenantId_userId: {
          tenantId,
          userId: req.authUser.id,
        },
      },
      include: {
        tenant: {
          select: { id: true, slug: true, name: true, currency: true, status: true },
        },
      },
    });

    if (!membership || membership.status !== 'ACTIVE' || membership.tenant.status !== 'ACTIVE') {
      await prisma.auditLog
        .create({
          data: {
            tenantId: membership?.tenantId ?? null,
            actorUserId: req.authUser.id,
            actorType: 'USER',
            action: 'TENANT_ACCESS_DENIED',
            resourceType: 'Tenant',
            resourceId: tenantId,
            ipAddress: req.ip ?? null,
            metadata: { path: req.originalUrl, method: req.method },
          },
        })
        .catch(() => {});

      throw new ForbiddenError('You do not have active access to this tenant workspace');
    }

    req.tenantContext = {
      tenantId: membership.tenant.id,
      tenantSlug: membership.tenant.slug,
      tenantName: membership.tenant.name,
      currency: membership.tenant.currency,
      userId: req.authUser.id,
      role: membership.role as TenantRole,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.tenantContext) {
      next(new UnauthorizedError('Tenant context missing'));
      return;
    }
    if (!hasPermission(req.tenantContext.role, permission)) {
      next(
        new ForbiddenError(
          `Role ${req.tenantContext.role} lacks required permission: ${permission}`
        )
      );
      return;
    }
    next();
  };
}

export function requireSuperAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.authUser) {
    next(new UnauthorizedError('Authentication required'));
    return;
  }
  if (!req.authUser.isSuperAdmin) {
    next(new ForbiddenError('Super-Admin access required'));
    return;
  }
  next();
}

export async function resolveStorefrontTenant(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawSlug = req.params.tenantSlug;
    const slug = Array.isArray(rawSlug) ? rawSlug[0] : rawSlug;
    if (!slug) {
      throw new ValidationError('Missing tenant slug');
    }

    const tenant = await prisma.tenant.findUnique({
      where: { slug },
      select: { id: true, slug: true, name: true, industry: true, currency: true, status: true },
    });

    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new NotFoundError('Storefront not found');
    }

    req.resolvedTenant = {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      industry: tenant.industry,
      currency: tenant.currency,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireCustomerAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.resolvedTenant) {
      throw new NotFoundError('Storefront not resolved');
    }
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedError('Customer authentication required');
    }

    const payload = verifyJwt<CustomerAccessTokenPayload>(token, env.JWT_CUSTOMER_SECRET);
    if (payload.type !== 'customer_access' || payload.tenantId !== req.resolvedTenant.id) {
      throw new ForbiddenError('Customer token does not belong to this store');
    }

    const customer = await prisma.customer.findFirst({
      where: {
        id: payload.sub,
        tenantId: req.resolvedTenant.id,
        isActive: true,
      },
      select: { id: true, tenantId: true, email: true, fullName: true },
    });

    if (!customer) {
      throw new UnauthorizedError('Customer account not found');
    }

    req.customerAuth = {
      customerId: customer.id,
      tenantId: customer.tenantId,
      email: customer.email,
      fullName: customer.fullName,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalCustomerAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token || !req.resolvedTenant) {
    next();
    return;
  }
  try {
    const payload = verifyJwt<CustomerAccessTokenPayload>(token, env.JWT_CUSTOMER_SECRET);
    if (payload.type === 'customer_access' && payload.tenantId === req.resolvedTenant.id) {
      const customer = await prisma.customer.findFirst({
        where: { id: payload.sub, tenantId: req.resolvedTenant.id, isActive: true },
        select: { id: true, tenantId: true, email: true, fullName: true },
      });
      if (customer) {
        req.customerAuth = {
          customerId: customer.id,
          tenantId: customer.tenantId,
          email: customer.email,
          fullName: customer.fullName,
        };
      }
    }
  } catch {
    // Ignore expired optional customer tokens on public cart reads
  }
  next();
}

export function requireInternalToken(req: Request, _res: Response, next: NextFunction): void {
  const tokenHeader = req.headers['x-internal-service-token'];
  const token = typeof tokenHeader === 'string' ? tokenHeader : '';
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(env.INTERNAL_SERVICE_TOKEN, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    next(new UnauthorizedError('Invalid internal service token'));
    return;
  }
  next();
}
