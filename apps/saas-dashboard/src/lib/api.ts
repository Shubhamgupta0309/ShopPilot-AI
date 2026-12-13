const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export interface WorkspaceMembership {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  currency: string;
  industry: string;
  role: 'OWNER' | 'ADMIN' | 'STAFF' | 'VIEWER';
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
}

export function formatCurrency(cents: number, currency = 'INR') {
  const symbol = currency === 'INR' ? '₹' : '$';
  return `${symbol}${(cents / 100).toLocaleString('en-IN')}`;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string | null; tenantId?: string | null } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.tenantId) {
    headers['X-Tenant-Id'] = options.tenantId;
  }

  const resp = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message ?? `Request failed (${resp.status})`);
  }
  return data as T;
}
