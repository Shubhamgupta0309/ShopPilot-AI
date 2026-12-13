export const TENANT_ROLES = ['OWNER', 'ADMIN', 'STAFF', 'VIEWER'] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

export const PERMISSIONS = [
  'workspace:read',
  'orders:write',
  'products:write',
  'inventory:write',
  'payments:refund',
  'shipments:write',
  'integrations:write',
  'team:write',
  'ai:investigate',
  'ai:approve_low_risk', // cancel order, send notification, shipment update
  'ai:approve_high_risk', // refund payment, adjust inventory
  'tenant:delete',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSION_MAP: Record<TenantRole, ReadonlySet<Permission>> = {
  OWNER: new Set(PERMISSIONS),
  ADMIN: new Set(PERMISSIONS.filter((p) => p !== 'tenant:delete')),
  STAFF: new Set([
    'workspace:read',
    'orders:write',
    'products:write',
    'inventory:write',
    'shipments:write',
    'ai:investigate',
    'ai:approve_low_risk',
  ]),
  VIEWER: new Set(['workspace:read', 'ai:investigate']),
};

export function hasPermission(role: TenantRole, permission: Permission): boolean {
  return ROLE_PERMISSION_MAP[role]?.has(permission) ?? false;
}

export const AI_SENSITIVE_ACTION_PERMISSIONS: Record<string, Permission> = {
  CANCEL_ORDER: 'ai:approve_low_risk',
  SEND_NOTIFICATION: 'ai:approve_low_risk',
  UPDATE_SHIPMENT: 'ai:approve_low_risk',
  REFUND_PAYMENT: 'ai:approve_high_risk',
  ADJUST_INVENTORY: 'ai:approve_high_risk',
};
