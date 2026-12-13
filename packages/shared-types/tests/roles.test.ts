import { describe, it, expect } from 'vitest';
import { hasPermission, AI_SENSITIVE_ACTION_PERMISSIONS } from '../src/roles.js';

describe('RBAC permissions matrix', () => {
  it('grants OWNER all permissions including tenant deletion', () => {
    expect(hasPermission('OWNER', 'tenant:delete')).toBe(true);
    expect(hasPermission('OWNER', 'ai:approve_high_risk')).toBe(true);
    expect(hasPermission('OWNER', 'payments:refund')).toBe(true);
  });

  it('prevents ADMIN from deleting tenant while allowing high-risk approvals', () => {
    expect(hasPermission('ADMIN', 'tenant:delete')).toBe(false);
    expect(hasPermission('ADMIN', 'ai:approve_high_risk')).toBe(true);
    expect(hasPermission('ADMIN', 'integrations:write')).toBe(true);
  });

  it('restricts STAFF from refunds, integrations, and high-risk AI approvals', () => {
    expect(hasPermission('STAFF', 'orders:write')).toBe(true);
    expect(hasPermission('STAFF', 'ai:approve_low_risk')).toBe(true);
    expect(hasPermission('STAFF', 'ai:approve_high_risk')).toBe(false);
    expect(hasPermission('STAFF', 'payments:refund')).toBe(false);
    expect(hasPermission('STAFF', 'integrations:write')).toBe(false);
  });

  it('restricts VIEWER to read-only workspace and AI investigation', () => {
    expect(hasPermission('VIEWER', 'workspace:read')).toBe(true);
    expect(hasPermission('VIEWER', 'ai:investigate')).toBe(true);
    expect(hasPermission('VIEWER', 'orders:write')).toBe(false);
    expect(hasPermission('VIEWER', 'ai:approve_low_risk')).toBe(false);
  });

  it('maps sensitive AI actions to the right permission tier', () => {
    expect(AI_SENSITIVE_ACTION_PERMISSIONS['REFUND_PAYMENT']).toBe('ai:approve_high_risk');
    expect(AI_SENSITIVE_ACTION_PERMISSIONS['CANCEL_ORDER']).toBe('ai:approve_low_risk');
  });
});
