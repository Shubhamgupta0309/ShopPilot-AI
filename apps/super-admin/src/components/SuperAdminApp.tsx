'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  Building2,
  Users,
  Activity,
  AlertOctagon,
  Bot,
  ScrollText,
  LogOut,
  Plus,
  RefreshCw,
} from 'lucide-react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

type AdminTab = 'overview' | 'tenants' | 'users' | 'health' | 'errors' | 'ai' | 'audit';

async function adminFetch<T>(path: string, token: string | null, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message ?? `Request failed (${resp.status})`);
  }
  return data as T;
}

export default function SuperAdminApp() {
  const [token, setToken] = useState<string | null>(null);
  const [adminUser, setAdminUser] = useState<{ email: string; fullName: string } | null>(null);
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [overview, setOverview] = useState<any>(null);
  const [tenants, setTenants] = useState<any[]>([]);
  const [newTenant, setNewTenant] = useState({ name: '', slug: '', industry: 'Retail', currency: 'INR' });
  const [users, setUsers] = useState<any[]>([]);
  const [health, setHealth] = useState<any>(null);
  const [errorsData, setErrorsData] = useState<any>(null);
  const [aiRuns, setAiRuns] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    const t = localStorage.getItem('shoppilot_admin_token');
    const u = localStorage.getItem('shoppilot_admin_user');
    if (t && u) {
      setToken(t);
      setAdminUser(JSON.parse(u));
    }
  }, []);

  const loadData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      if (tab === 'overview') {
        const d = await adminFetch('/admin/overview', token);
        setOverview(d);
      } else if (tab === 'tenants') {
        const d = await adminFetch<{ tenants: any[] }>('/admin/tenants', token);
        setTenants(d.tenants);
      } else if (tab === 'users') {
        const d = await adminFetch<{ users: any[] }>('/admin/users', token);
        setUsers(d.users);
      } else if (tab === 'health') {
        const d = await adminFetch('/admin/health', token);
        setHealth(d);
      } else if (tab === 'errors') {
        const d = await adminFetch('/admin/integrations/errors', token);
        setErrorsData(d);
      } else if (tab === 'ai') {
        const d = await adminFetch<{ runs: any[] }>('/admin/ai-runs', token);
        setAiRuns(d.runs);
      } else if (tab === 'audit') {
        const d = await adminFetch<{ logs: any[] }>('/admin/audit-logs', token);
        setAuditLogs(d.logs);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load platform data');
    } finally {
      setLoading(false);
    }
  }, [token, tab]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const data = await adminFetch<{
        user: { email: string; fullName: string; isSuperAdmin: boolean };
        accessToken: string;
      }>('/auth/login', null, {
        method: 'POST',
        body: JSON.stringify(loginForm),
      });

      if (!data.user.isSuperAdmin) {
        setAuthError('Access denied: This account does not have Super-Admin privileges.');
        return;
      }

      localStorage.setItem('shoppilot_admin_token', data.accessToken);
      localStorage.setItem('shoppilot_admin_user', JSON.stringify(data.user));
      setToken(data.accessToken);
      setAdminUser(data.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  if (!token || !adminUser) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-zinc-950">
        <div className="max-w-md w-full rounded-2xl border border-zinc-800 bg-zinc-900 p-8 space-y-5 shadow-2xl">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-emerald-400" />
            <div>
              <div className="text-xs font-bold uppercase tracking-widest text-emerald-400">
                ShopPilot Platform Ops
              </div>
              <h1 className="text-xl font-bold text-white">Super-Admin Console</h1>
            </div>
          </div>

          {authError && (
            <div className="rounded-lg bg-red-950/60 border border-red-800 p-3 text-xs text-red-300">
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-3 text-sm">
            <input
              required
              type="email"
              placeholder="Super-Admin Email"
              value={loginForm.email}
              onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-white"
            />
            <input
              required
              type="password"
              placeholder="Password"
              value={loginForm.password}
              onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-white"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2.5 font-semibold text-white"
            >
              Sign In to Platform Ops
            </button>
          </form>

          <button
            type="button"
            onClick={() =>
              setLoginForm({ email: 'superadmin@shoppilot.ai', password: 'ShopPilot@123' })
            }
            className="text-xs text-emerald-400 hover:underline"
          >
            Fill Demo Super-Admin (superadmin@shoppilot.ai)
          </button>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Platform Overview', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'tenants', label: 'Tenants', icon: <Building2 className="w-4 h-4" /> },
    { id: 'users', label: 'Users & Roles', icon: <Users className="w-4 h-4" /> },
    { id: 'health', label: 'System Health', icon: <Activity className="w-4 h-4" /> },
    { id: 'errors', label: 'Integration Errors', icon: <AlertOctagon className="w-4 h-4" /> },
    { id: 'ai', label: 'AI Execution Monitor', icon: <Bot className="w-4 h-4" /> },
    { id: 'audit', label: 'Audit Logs', icon: <ScrollText className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-zinc-950 text-zinc-100">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-emerald-600 px-4 py-3 text-sm font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      <aside className="w-full md:w-64 border-r border-zinc-800 bg-zinc-900 p-4 flex flex-col justify-between shrink-0">
        <div className="space-y-6">
          <div className="px-2">
            <div className="text-xs font-bold uppercase tracking-widest text-emerald-400">
              ShopPilot AI
            </div>
            <div className="text-lg font-bold text-white">Super-Admin</div>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium ${
                  tab === item.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="border-t border-zinc-800 pt-4 flex items-center justify-between text-xs">
          <div>
            <div className="font-semibold text-white">{adminUser.fullName}</div>
            <div className="text-zinc-400">{adminUser.email}</div>
          </div>
          <button
            onClick={() => {
              localStorage.removeItem('shoppilot_admin_token');
              localStorage.removeItem('shoppilot_admin_user');
              setToken(null);
              setAdminUser(null);
            }}
            className="p-2 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      <main className="flex-1 p-6 lg:p-8 space-y-6 overflow-x-hidden">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold capitalize">{tab.replace('-', ' ')}</h1>
          <button
            onClick={loadData}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {tab === 'overview' && overview && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Tenants', value: overview.stats.totalTenants },
              { label: 'Active Tenants', value: overview.stats.activeTenants },
              { label: 'Platform Users', value: overview.stats.totalUsers },
              { label: 'Total Orders', value: overview.stats.totalOrders },
              {
                label: 'Platform GMV',
                value: `₹${(overview.stats.platformGmvCents / 100).toLocaleString('en-IN')}`,
              },
              { label: 'AI Agent Runs', value: overview.stats.totalAiRuns },
              { label: 'Dead-Letter Events', value: overview.stats.deadLetterEvents },
              { label: 'Failed Webhooks', value: overview.stats.failedWebhooks },
            ].map((stat) => (
              <div key={stat.label} className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
                <div className="text-xs text-zinc-400">{stat.label}</div>
                <div className="text-2xl font-bold text-white mt-1">{stat.value}</div>
              </div>
            ))}
          </div>
        )}

        {tab === 'tenants' && (
          <div className="space-y-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await adminFetch('/admin/tenants', token, {
                    method: 'POST',
                    body: JSON.stringify(newTenant),
                  });
                  notify(`Tenant ${newTenant.name} provisioned`);
                  setNewTenant({ name: '', slug: '', industry: 'Retail', currency: 'INR' });
                  loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Provisioning failed');
                }
              }}
              className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs"
            >
              <input
                required
                placeholder="Business Name"
                value={newTenant.name}
                onChange={(e) => setNewTenant({ ...newTenant, name: e.target.value })}
                className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2"
              />
              <input
                required
                placeholder="slug (lowercase)"
                value={newTenant.slug}
                onChange={(e) => setNewTenant({ ...newTenant, slug: e.target.value })}
                className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2"
              />
              <input
                required
                placeholder="Industry"
                value={newTenant.industry}
                onChange={(e) => setNewTenant({ ...newTenant, industry: e.target.value })}
                className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2"
              />
              <button
                type="submit"
                className="rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold px-4 py-2 flex items-center justify-center gap-1"
              >
                <Plus className="w-4 h-4" /> Provision Tenant
              </button>
            </form>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-950 text-zinc-400 uppercase">
                  <tr>
                    <th className="px-4 py-3">Tenant</th>
                    <th className="px-4 py-3">Industry</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Orders / Products / AI Runs</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800">
                  {tenants.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-3 font-semibold text-white">
                        {t.name} <span className="text-zinc-500 font-mono">({t.slug})</span>
                      </td>
                      <td className="px-4 py-3">{t.industry}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold ${
                            t.status === 'ACTIVE'
                              ? 'bg-emerald-950 text-emerald-400'
                              : 'bg-red-950 text-red-400'
                          }`}
                        >
                          {t.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-zinc-400">
                        {t._count?.orders ?? 0} orders · {t._count?.products ?? 0} products ·{' '}
                        {t._count?.aiAgentRuns ?? 0} AI runs
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={async () => {
                            await adminFetch(`/admin/tenants/${t.id}`, token, {
                              method: 'PATCH',
                              body: JSON.stringify({
                                status: t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                              }),
                            });
                            notify(`Updated ${t.name} status`);
                            loadData();
                          }}
                          className="text-emerald-400 hover:underline"
                        >
                          {t.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-zinc-400 uppercase">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Scope</th>
                  <th className="px-4 py-3">Memberships</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">{u.fullName}</div>
                      <div className="text-zinc-400">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      {u.isSuperAdmin ? (
                        <span className="text-emerald-400 font-semibold">SUPER_ADMIN</span>
                      ) : (
                        'TENANT_USER'
                      )}
                    </td>
                    <td className="px-4 py-3 text-zinc-300">
                      {u.memberships?.map((m: any) => `${m.tenant.name}:${m.role}`).join(', ') || '—'}
                    </td>
                    <td className="px-4 py-3">{u.isActive ? 'ACTIVE' : 'DISABLED'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'health' && health && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 space-y-3 text-sm">
              <h3 className="font-semibold">Core Services</h3>
              {Object.entries(health.services).map(([svc, info]: [string, any]) => (
                <div key={svc} className="flex justify-between border-b border-zinc-800 pb-2">
                  <span className="capitalize">{svc}</span>
                  <span className={info.status === 'up' ? 'text-emerald-400' : 'text-amber-400'}>
                    {info.status} ({info.providerMode ?? info.message})
                  </span>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 space-y-3 text-sm">
              <h3 className="font-semibold">Event Outbox &amp; Queue Depth</h3>
              <div className="flex justify-between">
                <span>Pending Events</span>
                <span>{health.queues.pendingEvents}</span>
              </div>
              <div className="flex justify-between">
                <span>Failed (Retrying)</span>
                <span>{health.queues.failedEvents}</span>
              </div>
              <div className="flex justify-between">
                <span>Dead-Letter Events</span>
                <span className="text-red-400">{health.queues.deadLetterEvents}</span>
              </div>
            </div>
          </div>
        )}

        {tab === 'errors' && errorsData && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 space-y-2">
              <h3 className="font-semibold text-sm">
                Degraded Integrations ({errorsData.degradedConfigs.length}) · Failed Webhooks (
                {errorsData.failedWebhooks.length}) · Dead Events ({errorsData.deadEvents.length})
              </h3>
              {errorsData.deadEvents.map((ev: any) => (
                <div key={ev.id} className="border-t border-zinc-800 pt-2 text-red-300">
                  [{ev.tenant?.name}] {ev.eventType}: {ev.lastError}
                </div>
              ))}
              {errorsData.failedWebhooks.map((w: any) => (
                <div key={w.id} className="border-t border-zinc-800 pt-2 text-amber-300">
                  [{w.tenant?.name}] Webhook {w.provider} ({w.eventType}): {w.errorMessage}
                </div>
              ))}
              {errorsData.degradedConfigs.length === 0 &&
                errorsData.failedWebhooks.length === 0 &&
                errorsData.deadEvents.length === 0 && (
                  <p className="text-zinc-400">No integration or outbox errors detected.</p>
                )}
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-zinc-400 uppercase">
                <tr>
                  <th className="px-4 py-3">Tenant</th>
                  <th className="px-4 py-3">Prompt</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {aiRuns.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-semibold">{r.tenant?.name}</td>
                    <td className="px-4 py-3 max-w-md truncate">{r.prompt}</td>
                    <td className="px-4 py-3">{r.providerMode}</td>
                    <td className="px-4 py-3">{r.status}</td>
                    <td className="px-4 py-3">{r.latencyMs}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'audit' && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-zinc-400 uppercase">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Actor Type</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Tenant</th>
                  <th className="px-4 py-3">Resource</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5 text-zinc-400">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono">{l.actorType}</td>
                    <td className="px-4 py-2.5 font-semibold text-white">{l.action}</td>
                    <td className="px-4 py-2.5">{l.tenant?.name ?? 'PLATFORM'}</td>
                    <td className="px-4 py-2.5 text-zinc-400">
                      {l.resourceType} {l.resourceId ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
