import type { TenantRole } from '@shoppilot/shared-types';

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
}

export interface TenantContext {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  currency: string;
  userId: string;
  role: TenantRole;
}

export interface CustomerAuthContext {
  customerId: string;
  tenantId: string;
  email: string;
  fullName: string;
}

export interface ResolvedTenant {
  id: string;
  slug: string;
  name: string;
  industry: string;
  currency: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      tenantContext?: TenantContext;
      customerAuth?: CustomerAuthContext;
      resolvedTenant?: ResolvedTenant;
    }
  }
}
