'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Boxes,
  Users,
  CreditCard,
  Truck,
  BarChart3,
  Bot,
  Plug,
  LogOut,
  Search,
  Plus,
  RefreshCw,
  AlertTriangle,
  Building2,
} from 'lucide-react';
import {
  apiRequest,
  formatCurrency,
  type AuthUser,
  type WorkspaceMembership,
} from '../lib/api';
import AiAssistantPanel from './AiAssistantPanel';

type NavTab =
  | 'overview'
  | 'orders'
  | 'products'
  | 'inventory'
  | 'customers'
  | 'payments'
  | 'shipping'
  | 'analytics'
  | 'ai'
  | 'integrations';

export default function DashboardApp() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [memberships, setMemberships] = useState<WorkspaceMembership[]>([]);
  const [activeTenant, setActiveTenant] = useState<WorkspaceMembership | null>(null);

  // Login / Register state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authForm, setAuthForm] = useState({
    email: '',
    password: '',
    fullName: '',
    workspaceName: '',
    workspaceSlug: '',
  });
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<NavTab>('overview');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Domain states
  const [overview, setOverview] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);

  const [products, setProducts] = useState<any[]>([]);
  const [showNewProduct, setShowNewProduct] = useState(false);
  const [newProductForm, setNewProductForm] = useState({
    name: '',
    slug: '',
    description: '',
    priceInr: '1499',
    sku: '',
    size: 'M',
    color: 'Black',
    stock: '20',
  });

  const [inventory, setInventory] = useState<{ variants: any[]; alerts: any[] }>({
    variants: [],
    alerts: [],
  });
  const [movements, setMovements] = useState<any[]>([]);
  const [adjForm, setAdjForm] = useState({ variantId: '', quantityDelta: '10', reason: '' });

  const [customers, setCustomers] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [shipments, setShipments] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [team, setTeam] = useState<any[]>([]);
  const [inviteForm, setInviteForm] = useState({ email: '', fullName: '', role: 'STAFF' });

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    const savedToken = localStorage.getItem('shoppilot_dash_token');
    const savedUser = localStorage.getItem('shoppilot_dash_user');
    const savedMembers = localStorage.getItem('shoppilot_dash_memberships');
    const savedTenantId = localStorage.getItem('shoppilot_dash_tenant');
    if (savedToken && savedUser && savedMembers) {
      const parsedMembers: WorkspaceMembership[] = JSON.parse(savedMembers);
      setToken(savedToken);
      setUser(JSON.parse(savedUser));
      setMemberships(parsedMembers);
      setActiveTenant(
        parsedMembers.find((m) => m.tenantId === savedTenantId) ?? parsedMembers[0] ?? null
      );
    }
  }, []);

  const loadTabData = useCallback(async () => {
    if (!token || !activeTenant) return;
    setLoading(true);
    const tid = activeTenant.tenantId;
    try {
      if (tab === 'overview') {
        const data = await apiRequest('/tenant/overview', { token, tenantId: tid });
        setOverview(data);
      } else if (tab === 'orders') {
        const data = await apiRequest<{ orders: any[] }>(
          `/tenant/orders?q=${encodeURIComponent(orderSearch)}&status=${encodeURIComponent(orderStatusFilter)}`,
          { token, tenantId: tid }
        );
        setOrders(data.orders);
      } else if (tab === 'products') {
        const data = await apiRequest<{ products: any[] }>('/tenant/products', {
          token,
          tenantId: tid,
        });
        setProducts(data.products);
      } else if (tab === 'inventory') {
        const [inv, mov] = await Promise.all([
          apiRequest<{ variants: any[]; alerts: any[] }>('/tenant/inventory', {
            token,
            tenantId: tid,
          }),
          apiRequest<{ movements: any[] }>('/tenant/inventory/movements', {
            token,
            tenantId: tid,
          }),
        ]);
        setInventory(inv);
        setMovements(mov.movements);
        if (inv.variants[0] && !adjForm.variantId) {
          setAdjForm((f) => ({ ...f, variantId: inv.variants[0].id }));
        }
      } else if (tab === 'customers') {
        const data = await apiRequest<{ customers: any[] }>('/tenant/customers', {
          token,
          tenantId: tid,
        });
        setCustomers(data.customers);
      } else if (tab === 'payments') {
        const data = await apiRequest<{ payments: any[] }>('/tenant/payments', {
          token,
          tenantId: tid,
        });
        setPayments(data.payments);
      } else if (tab === 'shipping') {
        const data = await apiRequest<{ shipments: any[] }>('/tenant/shipments', {
          token,
          tenantId: tid,
        });
        setShipments(data.shipments);
      } else if (tab === 'analytics') {
        const data = await apiRequest('/tenant/analytics', { token, tenantId: tid });
        setAnalytics(data);
      } else if (tab === 'integrations') {
        const [intRes, whRes, evRes] = await Promise.all([
          apiRequest<{ integrations: any[] }>('/tenant/integrations', { token, tenantId: tid }),
          apiRequest<{ webhooks: any[] }>('/tenant/webhooks', { token, tenantId: tid }),
          apiRequest<{ events: any[] }>('/tenant/events', { token, tenantId: tid }),
        ]);
        setIntegrations(intRes.integrations);
        setWebhooks(whRes.webhooks);
        setEvents(evRes.events);
        if (activeTenant.role === 'OWNER' || activeTenant.role === 'ADMIN') {
          const teamRes = await apiRequest<{ members: any[] }>('/tenant/team', {
            token,
            tenantId: tid,
          });
          setTeam(teamRes.members);
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load workspace data');
    } finally {
      setLoading(false);
    }
  }, [token, activeTenant, tab, orderSearch, orderStatusFilter, adjForm.variantId]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const endpoint = authMode === 'login' ? '/auth/login' : '/auth/register';
      const data = await apiRequest<{
        user: AuthUser;
        accessToken: string;
        memberships: WorkspaceMembership[];
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(authForm),
      });

      localStorage.setItem('shoppilot_dash_token', data.accessToken);
      localStorage.setItem('shoppilot_dash_user', JSON.stringify(data.user));
      localStorage.setItem('shoppilot_dash_memberships', JSON.stringify(data.memberships));
      if (data.memberships[0]) {
        localStorage.setItem('shoppilot_dash_tenant', data.memberships[0].tenantId);
      }
      setToken(data.accessToken);
      setUser(data.user);
      setMemberships(data.memberships);
      setActiveTenant(data.memberships[0] ?? null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('shoppilot_dash_token');
    localStorage.removeItem('shoppilot_dash_user');
    localStorage.removeItem('shoppilot_dash_memberships');
    localStorage.removeItem('shoppilot_dash_tenant');
    setToken(null);
    setUser(null);
    setMemberships([]);
    setActiveTenant(null);
  };

  if (!token || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950">
        <div className="max-w-md w-full rounded-2xl bg-white p-8 shadow-2xl space-y-5">
          <div>
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-600">
              ShopPilot AI
            </span>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">
              {authMode === 'login' ? 'Business Workspace Sign In' : 'Create Business Workspace'}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Manage orders, inventory, payments, shipments, and your AI Operations Agent.
            </p>
          </div>

          {authError && (
            <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
              {authError}
            </div>
          )}

          <form onSubmit={handleAuth} className="space-y-3 text-sm">
            {authMode === 'register' && (
              <>
                <input
                  required
                  placeholder="Full Name"
                  value={authForm.fullName}
                  onChange={(e) => setAuthForm({ ...authForm, fullName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
                <input
                  required
                  placeholder="Store / Business Name (e.g., NovaCraft)"
                  value={authForm.workspaceName}
                  onChange={(e) => setAuthForm({ ...authForm, workspaceName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
                <input
                  required
                  placeholder="Workspace Slug (e.g., novacraft)"
                  value={authForm.workspaceSlug}
                  onChange={(e) => setAuthForm({ ...authForm, workspaceSlug: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </>
            )}
            <input
              required
              type="email"
              placeholder="Work Email"
              value={authForm.email}
              onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <input
              required
              type="password"
              placeholder="Password"
              value={authForm.password}
              onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 py-2.5 font-semibold text-white"
            >
              {authMode === 'login' ? 'Sign In to Dashboard' : 'Create Workspace'}
            </button>
          </form>

          <div className="border-t border-slate-200 pt-3 space-y-2 text-xs">
            <div className="font-semibold text-slate-500">Quick-Fill Demo Accounts (Password: ShopPilot@123)</div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'StyleKart Owner', email: 'owner@stylekart.in' },
                { label: 'StyleKart Staff', email: 'staff@stylekart.in' },
                { label: 'StyleKart Viewer', email: 'viewer@stylekart.in' },
                { label: 'UrbanNest Owner', email: 'owner@urbannest.in' },
                { label: 'GlowCare Owner', email: 'owner@glowcare.in' },
              ].map((preset) => (
                <button
                  key={preset.email}
                  type="button"
                  onClick={() =>
                    setAuthForm({
                      ...authForm,
                      email: preset.email,
                      password: 'ShopPilot@123',
                    })
                  }
                  className="rounded-md bg-slate-100 hover:bg-slate-200 px-2 py-1 text-slate-700"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
              className="text-indigo-600 hover:underline block pt-1"
            >
              {authMode === 'login'
                ? 'New business? Register a fresh workspace'
                : 'Already have a workspace? Sign In'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'orders', label: 'Orders', icon: <ShoppingCart className="w-4 h-4" /> },
    { id: 'products', label: 'Products', icon: <Package className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventory', icon: <Boxes className="w-4 h-4" /> },
    { id: 'customers', label: 'Customers', icon: <Users className="w-4 h-4" /> },
    { id: 'payments', label: 'Payments', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'shipping', label: 'Shipping', icon: <Truck className="w-4 h-4" /> },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'ai', label: 'AI Assistant', icon: <Bot className="w-4 h-4" /> },
    { id: 'integrations', label: 'Integrations & Team', icon: <Plug className="w-4 h-4" /> },
  ];

  const currency = activeTenant?.currency ?? 'INR';

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-xl">
          {toast}
        </div>
      )}

      {/* Sidebar */}
      <aside className="w-full md:w-64 bg-slate-900 text-slate-100 flex flex-col justify-between p-4 shrink-0">
        <div className="space-y-6">
          <div className="px-2">
            <div className="text-xs font-bold uppercase tracking-widest text-indigo-400">
              ShopPilot AI
            </div>
            <div className="text-lg font-bold mt-0.5">Merchant Console</div>
          </div>

          {/* Workspace Switcher */}
          {memberships.length > 0 && (
            <div className="rounded-lg bg-slate-800 p-2.5 space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Building2 className="w-3 h-3" /> Active Workspace ({activeTenant?.role})
              </div>
              <select
                value={activeTenant?.tenantId ?? ''}
                onChange={(e) => {
                  const found = memberships.find((m) => m.tenantId === e.target.value) ?? null;
                  setActiveTenant(found);
                  if (found) localStorage.setItem('shoppilot_dash_tenant', found.tenantId);
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
              >
                {memberships.map((m) => (
                  <option key={m.tenantId} value={m.tenantId}>
                    {m.tenantName} ({m.role})
                  </option>
                ))}
              </select>
            </div>
          )}

          <nav className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="border-t border-slate-800 pt-4 flex items-center justify-between text-xs">
          <div>
            <div className="font-semibold text-white">{user.fullName}</div>
            <div className="text-slate-400">{user.email}</div>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 lg:p-8 overflow-x-hidden space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 capitalize">
              {tab === 'ai' ? 'AI Operations Assistant' : tab}
            </h1>
            <p className="text-xs text-slate-500">
              Tenant: {activeTenant?.tenantName} · Slug: {activeTenant?.tenantSlug}
            </p>
          </div>
          <button
            onClick={loadTabData}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {!activeTenant ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">
            This user has no active tenant workspace memberships.
          </div>
        ) : (
          <>
            {/* 1. OVERVIEW */}
            {tab === 'overview' && overview && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
                  {[
                    { label: 'Total Orders', value: overview.kpis.totalOrders },
                    { label: 'Paid Revenue', value: formatCurrency(overview.kpis.revenueCents, currency) },
                    { label: 'Pending Orders', value: overview.kpis.pendingOrders },
                    { label: 'Completed', value: overview.kpis.completedOrders },
                    { label: 'Low-Stock SKUs', value: overview.kpis.lowStockCount },
                    { label: 'AI Approvals', value: overview.kpis.pendingApprovals },
                  ].map((kpi) => (
                    <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="text-xs text-slate-500">{kpi.label}</div>
                      <div className="text-xl font-bold text-slate-900 mt-1">{kpi.value}</div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h3 className="font-semibold text-sm">Low-Stock Products</h3>
                    {overview.lowStockVariants.length === 0 ? (
                      <p className="text-xs text-slate-500">All SKUs are above threshold.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {overview.lowStockVariants.map((v: any) => (
                          <div key={v.id} className="py-2 flex justify-between items-center">
                            <div>
                              <span className="font-medium text-slate-900">{v.product.name}</span>{' '}
                              <span className="text-slate-500 font-mono">({v.sku})</span>
                            </div>
                            <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 font-semibold">
                              {v.stockQuantity} left (min {v.lowStockThreshold})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h3 className="font-semibold text-sm">Recent Orders</h3>
                    {overview.recentOrders.length === 0 ? (
                      <p className="text-xs text-slate-500">No recent orders.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {overview.recentOrders.map((o: any) => (
                          <div key={o.id} className="py-2 flex justify-between items-center">
                            <div>
                              <span className="font-semibold">{o.orderNumber}</span> ·{' '}
                              {o.customer?.fullName}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-slate-100">{o.status}</span>
                              <span className="font-semibold">
                                {formatCurrency(o.totalCents, currency)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 2. ORDERS */}
            {tab === 'orders' && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Search order # or customer..."
                      className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm"
                    />
                  </div>
                  <select
                    value={orderStatusFilter}
                    onChange={(e) => setOrderStatusFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">All Statuses</option>
                    {[
                      'PENDING_PAYMENT',
                      'CONFIRMED',
                      'PROCESSING',
                      'SHIPPED',
                      'DELIVERED',
                      'CANCEL_REQUESTED',
                      'CANCELLED',
                      'PAYMENT_FAILED',
                    ].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="px-4 py-3">Order</th>
                        <th className="px-4 py-3">Customer</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Payment</th>
                        <th className="px-4 py-3">Total</th>
                        <th className="px-4 py-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {orders.map((o) => (
                        <tr key={o.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-semibold">{o.orderNumber}</td>
                          <td className="px-4 py-3">{o.customer?.fullName}</td>
                          <td className="px-4 py-3">
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium">
                              {o.status}
                            </span>
                          </td>
                          <td className="px-4 py-3">{o.paymentStatus}</td>
                          <td className="px-4 py-3 font-semibold">
                            {formatCurrency(o.totalCents, currency)}
                          </td>
                          <td className="px-4 py-3 flex flex-wrap gap-2">
                            <button
                              onClick={() => setSelectedOrder(o)}
                              className="text-indigo-600 hover:underline font-medium"
                            >
                              Inspect
                            </button>
                            {o.status === 'CANCEL_REQUESTED' && (
                              <>
                                <button
                                  onClick={async () => {
                                    await apiRequest(`/tenant/orders/${o.id}/cancellation-decision`, {
                                      method: 'POST',
                                      token,
                                      tenantId: activeTenant.tenantId,
                                      body: JSON.stringify({ decision: 'APPROVE' }),
                                    });
                                    notify(`Approved cancellation for ${o.orderNumber}`);
                                    loadTabData();
                                  }}
                                  className="text-emerald-700 hover:underline font-medium"
                                >
                                  Approve Cancel
                                </button>
                                <button
                                  onClick={async () => {
                                    await apiRequest(`/tenant/orders/${o.id}/cancellation-decision`, {
                                      method: 'POST',
                                      token,
                                      tenantId: activeTenant.tenantId,
                                      body: JSON.stringify({ decision: 'REJECT' }),
                                    });
                                    notify(`Rejected cancellation for ${o.orderNumber}`);
                                    loadTabData();
                                  }}
                                  className="text-red-700 hover:underline font-medium"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {selectedOrder && (
                  <div className="rounded-xl border border-indigo-200 bg-white p-5 space-y-3 text-xs">
                    <div className="flex justify-between items-center">
                      <h3 className="font-bold text-sm">
                        Order {selectedOrder.orderNumber} Details
                      </h3>
                      <div className="flex items-center gap-2">
                        <select
                          value={selectedOrder.status}
                          onChange={async (e) => {
                            try {
                              await apiRequest(`/tenant/orders/${selectedOrder.id}/status`, {
                                method: 'PATCH',
                                token,
                                tenantId: activeTenant.tenantId,
                                body: JSON.stringify({ status: e.target.value }),
                              });
                              notify('Order status updated');
                              setSelectedOrder(null);
                              loadTabData();
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Update failed');
                            }
                          }}
                          className="rounded border border-slate-300 px-2 py-1"
                        >
                          {['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'].map(
                            (st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            )
                          )}
                        </select>
                        <button
                          onClick={() => setSelectedOrder(null)}
                          className="text-slate-500 hover:underline"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                    {selectedOrder.cancellationReason && (
                      <div className="rounded bg-amber-50 border border-amber-200 p-2.5 text-amber-900">
                        Customer Cancel Reason: {selectedOrder.cancellationReason}
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="font-semibold mb-1">Items</div>
                        {selectedOrder.items?.map((it: any) => (
                          <div key={it.id}>
                            {it.productName} ({it.variantLabel}) × {it.quantity}
                          </div>
                        ))}
                      </div>
                      <div>
                        <div className="font-semibold mb-1">Payments &amp; Shipments</div>
                        {selectedOrder.payments?.map((p: any) => (
                          <div key={p.id}>
                            Payment: {p.provider} · {p.status}{' '}
                            {p.failureReason ? `(${p.failureReason})` : ''}
                          </div>
                        ))}
                        {selectedOrder.shipments?.map((s: any) => (
                          <div key={s.id}>
                            Shipment: {s.trackingNumber} · {s.status}{' '}
                            {s.delayReason ? `(${s.delayReason})` : ''}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. PRODUCTS */}
            {tab === 'products' && (
              <div className="space-y-4">
                <div className="flex justify-end">
                  <button
                    onClick={() => setShowNewProduct(!showNewProduct)}
                    className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Add Product
                  </button>
                </div>

                {showNewProduct && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiRequest('/tenant/products', {
                          method: 'POST',
                          token,
                          tenantId: activeTenant.tenantId,
                          body: JSON.stringify({
                            name: newProductForm.name,
                            slug: newProductForm.slug,
                            description: newProductForm.description,
                            basePriceCents: Number(newProductForm.priceInr) * 100,
                            variants: [
                              {
                                sku: newProductForm.sku,
                                size: newProductForm.size,
                                color: newProductForm.color,
                                priceCents: Number(newProductForm.priceInr) * 100,
                                stockQuantity: Number(newProductForm.stock),
                                lowStockThreshold: 5,
                              },
                            ],
                          }),
                        });
                        notify('Product created');
                        setShowNewProduct(false);
                        loadTabData();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Failed to create product');
                      }
                    }}
                    className="rounded-xl border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs"
                  >
                    <input
                      required
                      placeholder="Product Name"
                      value={newProductForm.name}
                      onChange={(e) => setNewProductForm({ ...newProductForm, name: e.target.value })}
                      className="rounded border border-slate-300 px-3 py-2"
                    />
                    <input
                      required
                      placeholder="slug-name"
                      value={newProductForm.slug}
                      onChange={(e) => setNewProductForm({ ...newProductForm, slug: e.target.value })}
                      className="rounded border border-slate-300 px-3 py-2"
                    />
                    <input
                      required
                      placeholder="SKU (e.g. SK-NEW-01)"
                      value={newProductForm.sku}
                      onChange={(e) => setNewProductForm({ ...newProductForm, sku: e.target.value })}
                      className="rounded border border-slate-300 px-3 py-2"
                    />
                    <input
                      required
                      type="number"
                      placeholder="Price (INR)"
                      value={newProductForm.priceInr}
                      onChange={(e) => setNewProductForm({ ...newProductForm, priceInr: e.target.value })}
                      className="rounded border border-slate-300 px-3 py-2"
                    />
                    <input
                      required
                      placeholder="Description"
                      value={newProductForm.description}
                      onChange={(e) =>
                        setNewProductForm({ ...newProductForm, description: e.target.value })
                      }
                      className="sm:col-span-2 rounded border border-slate-300 px-3 py-2"
                    />
                    <input
                      placeholder="Initial Stock"
                      type="number"
                      value={newProductForm.stock}
                      onChange={(e) => setNewProductForm({ ...newProductForm, stock: e.target.value })}
                      className="rounded border border-slate-300 px-3 py-2"
                    />
                    <button
                      type="submit"
                      className="rounded bg-indigo-600 text-white font-semibold px-4 py-2"
                    >
                      Save Product
                    </button>
                  </form>
                )}

                <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="px-4 py-3">Product</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Variants &amp; Stock</th>
                        <th className="px-4 py-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {products.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            <div className="text-slate-500">
                              {formatCurrency(p.basePriceCents, currency)}
                            </div>
                          </td>
                          <td className="px-4 py-3">{p.status}</td>
                          <td className="px-4 py-3 space-y-1">
                            {p.variants?.map((v: any) => (
                              <div key={v.id} className="font-mono text-[11px]">
                                {v.sku} ({v.size ?? ''} {v.color ?? ''}) · stock: {v.stockQuantity}
                              </div>
                            ))}
                          </td>
                          <td className="px-4 py-3">
                            {p.status !== 'ARCHIVED' && (
                              <button
                                onClick={async () => {
                                  await apiRequest(`/tenant/products/${p.id}`, {
                                    method: 'DELETE',
                                    token,
                                    tenantId: activeTenant.tenantId,
                                  });
                                  notify('Product archived');
                                  loadTabData();
                                }}
                                className="text-red-600 hover:underline"
                              >
                                Archive
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 4. INVENTORY */}
            {tab === 'inventory' && (
              <div className="space-y-6">
                {inventory.alerts.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2 text-xs">
                    <div className="font-bold text-amber-900 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" /> Open Low-Stock Alerts (
                      {inventory.alerts.length})
                    </div>
                    {inventory.alerts.map((a: any) => (
                      <div key={a.id} className="text-amber-800">
                        {a.variant?.product?.name} ({a.variant?.sku}) — {a.currentStock} remaining
                        (threshold {a.threshold})
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/tenant/inventory/adjustments', {
                        method: 'POST',
                        token,
                        tenantId: activeTenant.tenantId,
                        body: JSON.stringify({
                          variantId: adjForm.variantId,
                          quantityDelta: Number(adjForm.quantityDelta),
                          type: Number(adjForm.quantityDelta) > 0 ? 'RESTOCK' : 'ADJUSTMENT',
                          reason: adjForm.reason,
                        }),
                      });
                      notify('Inventory adjusted');
                      setAdjForm((f) => ({ ...f, reason: '' }));
                      loadTabData();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Adjustment failed');
                    }
                  }}
                  className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs"
                >
                  <select
                    value={adjForm.variantId}
                    onChange={(e) => setAdjForm({ ...adjForm, variantId: e.target.value })}
                    className="rounded border border-slate-300 px-3 py-2"
                  >
                    {inventory.variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.sku} — {v.product?.name} (Stock: {v.stockQuantity})
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    type="number"
                    placeholder="Delta (+10 or -2)"
                    value={adjForm.quantityDelta}
                    onChange={(e) => setAdjForm({ ...adjForm, quantityDelta: e.target.value })}
                    className="rounded border border-slate-300 px-3 py-2"
                  />
                  <input
                    required
                    placeholder="Adjustment reason"
                    value={adjForm.reason}
                    onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                    className="rounded border border-slate-300 px-3 py-2"
                  />
                  <button
                    type="submit"
                    className="rounded bg-indigo-600 text-white font-semibold px-4 py-2"
                  >
                    Apply Stock Change
                  </button>
                </form>

                <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="px-4 py-3">Time</th>
                        <th className="px-4 py-3">SKU</th>
                        <th className="px-4 py-3">Type</th>
                        <th className="px-4 py-3">Delta</th>
                        <th className="px-4 py-3">Before → After</th>
                        <th className="px-4 py-3">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {movements.map((m) => (
                        <tr key={m.id}>
                          <td className="px-4 py-2.5 text-slate-500">
                            {new Date(m.createdAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5 font-mono">{m.variant?.sku}</td>
                          <td className="px-4 py-2.5">{m.type}</td>
                          <td className="px-4 py-2.5 font-semibold">{m.quantityDelta}</td>
                          <td className="px-4 py-2.5">
                            {m.previousStock} → {m.newStock}
                          </td>
                          <td className="px-4 py-2.5">{m.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 5. CUSTOMERS */}
            {tab === 'customers' && (
              <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-4 py-3">Orders</th>
                      <th className="px-4 py-3">Total Spend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {customers.map((c) => (
                      <tr key={c.id}>
                        <td className="px-4 py-3 font-semibold">{c.fullName}</td>
                        <td className="px-4 py-3">{c.email}</td>
                        <td className="px-4 py-3">{c.orderCount}</td>
                        <td className="px-4 py-3 font-semibold">
                          {formatCurrency(c.totalSpentCents, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* 6. PAYMENTS */}
            {tab === 'payments' && (
              <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-3">Provider TX</th>
                      <th className="px-4 py-3">Order</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Failure Reason</th>
                      <th className="px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-3 font-mono">{p.providerPaymentId}</td>
                        <td className="px-4 py-3 font-semibold">{p.order?.orderNumber}</td>
                        <td className="px-4 py-3">{p.status}</td>
                        <td className="px-4 py-3">{formatCurrency(p.amountCents, currency)}</td>
                        <td className="px-4 py-3 text-red-600">{p.failureReason ?? '—'}</td>
                        <td className="px-4 py-3">
                          {p.status === 'SUCCEEDED' && (
                            <button
                              onClick={async () => {
                                try {
                                  await apiRequest(`/tenant/payments/${p.id}/refund`, {
                                    method: 'POST',
                                    token,
                                    tenantId: activeTenant.tenantId,
                                    body: JSON.stringify({ reason: 'Dashboard refund simulation' }),
                                  });
                                  notify('Refund simulated');
                                  loadTabData();
                                } catch (err) {
                                  notify(err instanceof Error ? err.message : 'Refund failed');
                                }
                              }}
                              className="text-indigo-600 hover:underline font-medium"
                            >
                              Simulate Refund
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* 7. SHIPPING */}
            {tab === 'shipping' && (
              <div className="space-y-4">
                {shipments.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <div>
                        <span className="font-bold text-sm">{s.trackingNumber}</span> · Order{' '}
                        <span className="font-semibold">{s.order?.orderNumber}</span> · {s.carrier}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold">
                          {s.status}
                        </span>
                        {['IN_TRANSIT', 'DELAYED', 'DELIVERED'].map((simStatus) => (
                          <button
                            key={simStatus}
                            onClick={async () => {
                              try {
                                await apiRequest(`/tenant/shipments/${s.id}/simulate-event`, {
                                  method: 'POST',
                                  token,
                                  tenantId: activeTenant.tenantId,
                                  body: JSON.stringify({
                                    status: simStatus,
                                    location: 'Mumbai Hub',
                                    description: `Simulated ${simStatus} event from dashboard`,
                                  }),
                                });
                                notify(`Simulated ${simStatus}`);
                                loadTabData();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Simulation failed');
                              }
                            }}
                            className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
                          >
                            Sim {simStatus}
                          </button>
                        ))}
                      </div>
                    </div>
                    {s.delayReason && (
                      <div className="text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                        Delay: {s.delayReason}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-3 text-slate-600">
                      {s.events?.slice(0, 3).map((ev: any) => (
                        <span key={ev.id} className="bg-slate-50 border border-slate-200 rounded px-2 py-1">
                          {ev.status} @ {ev.location}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 8. ANALYTICS */}
            {tab === 'analytics' && analytics && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <h3 className="font-semibold text-sm">Best-Selling Products</h3>
                  <div className="divide-y divide-slate-100 text-xs">
                    {analytics.bestSellingProducts.map((bp: any) => (
                      <div key={bp.productName} className="py-2 flex justify-between">
                        <span>
                          {bp.productName} ({bp.units} units)
                        </span>
                        <span className="font-semibold">
                          {formatCurrency(bp.revenueCents, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <h3 className="font-semibold text-sm">Inventory Valuation &amp; Health</h3>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Total SKUs</div>
                      <div className="text-lg font-bold">{analytics.inventoryInsights.totalSkus}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Inventory Value</div>
                      <div className="text-lg font-bold">
                        {formatCurrency(analytics.inventoryInsights.inventoryValueCents, currency)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-amber-50 p-3">
                      <div className="text-amber-700">Low Stock SKUs</div>
                      <div className="text-lg font-bold">
                        {analytics.inventoryInsights.lowStockSkus}
                      </div>
                    </div>
                    <div className="rounded-lg bg-red-50 p-3">
                      <div className="text-red-700">Out of Stock</div>
                      <div className="text-lg font-bold">
                        {analytics.inventoryInsights.outOfStockSkus}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 9. AI ASSISTANT */}
            {tab === 'ai' && (
              <AiAssistantPanel
                token={token}
                tenantId={activeTenant.tenantId}
                onNotify={notify}
                onActionExecuted={loadTabData}
              />
            )}

            {/* 10. INTEGRATIONS & TEAM */}
            {tab === 'integrations' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {integrations.map((intg) => (
                    <div
                      key={intg.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs"
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-sm">{intg.provider}</span>
                        <span className="rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5 font-semibold">
                          {intg.healthStatus}
                        </span>
                      </div>
                      <div className="text-slate-500">
                        Type: {intg.type} · {intg.isSimulated ? 'Simulated Sandbox' : 'Live Adapter'}
                      </div>
                      <button
                        onClick={async () => {
                          try {
                            const res = await apiRequest<{ message: string }>(
                              `/tenant/integrations/${intg.provider}/test`,
                              { method: 'POST', token, tenantId: activeTenant.tenantId }
                            );
                            notify(res.message);
                            loadTabData();
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Health test failed');
                          }
                        }}
                        className="rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50"
                      >
                        Run Health Check
                      </button>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 text-xs">
                    <h3 className="font-semibold text-sm">Domain Event Outbox ({events.length})</h3>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {events.map((ev) => (
                        <div key={ev.id} className="flex justify-between border-b border-slate-100 pb-1.5">
                          <span className="font-mono">{ev.eventType}</span>
                          <span>
                            {ev.status} (attempts: {ev.attempts})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 text-xs">
                    <h3 className="font-semibold text-sm">Webhook Logs ({webhooks.length})</h3>
                    {webhooks.length === 0 ? (
                      <p className="text-slate-500">No inbound webhooks logged yet.</p>
                    ) : (
                      webhooks.map((w) => (
                        <div key={w.id} className="flex justify-between border-b border-slate-100 pb-1.5">
                          <span>
                            {w.provider} · {w.eventType}
                          </span>
                          <span>{w.status}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {(activeTenant.role === 'OWNER' || activeTenant.role === 'ADMIN') && (
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-xs">
                    <h3 className="font-semibold text-sm">Team &amp; RBAC Members</h3>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        try {
                          await apiRequest('/tenant/team/invite', {
                            method: 'POST',
                            token,
                            tenantId: activeTenant.tenantId,
                            body: JSON.stringify(inviteForm),
                          });
                          notify('Team member added');
                          setInviteForm({ email: '', fullName: '', role: 'STAFF' });
                          loadTabData();
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Invite failed');
                        }
                      }}
                      className="flex flex-wrap gap-2"
                    >
                      <input
                        required
                        type="email"
                        placeholder="colleague@company.com"
                        value={inviteForm.email}
                        onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                        className="rounded border border-slate-300 px-3 py-1.5"
                      />
                      <input
                        placeholder="Full Name"
                        value={inviteForm.fullName}
                        onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
                        className="rounded border border-slate-300 px-3 py-1.5"
                      />
                      <select
                        value={inviteForm.role}
                        onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                        className="rounded border border-slate-300 px-3 py-1.5"
                      >
                        <option value="ADMIN">ADMIN</option>
                        <option value="STAFF">STAFF</option>
                        <option value="VIEWER">VIEWER</option>
                      </select>
                      <button
                        type="submit"
                        className="rounded bg-indigo-600 text-white px-3 py-1.5 font-medium"
                      >
                        Add Member
                      </button>
                    </form>
                    <div className="divide-y divide-slate-100">
                      {team.map((m) => (
                        <div key={m.id} className="py-2 flex justify-between">
                          <span>
                            {m.user?.fullName} ({m.user?.email})
                          </span>
                          <span className="font-semibold">{m.role}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
