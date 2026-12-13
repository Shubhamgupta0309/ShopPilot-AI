'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ShoppingBag,
  Search,
  User,
  Package,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Truck,
  X,
  Plus,
  Minus,
  Trash2,
  ArrowRight,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import {
  apiFetch,
  formatMoney,
  type CartItem,
  type StoreCategory,
  type StoreOrder,
  type StoreProduct,
  type StoreVariant,
} from '../lib/api';

type ViewTab = 'catalog' | 'checkout' | 'orders' | 'account';

interface CustomerProfile {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
}

interface Address {
  id: string;
  label: string;
  recipientName: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  isDefault: boolean;
}

export default function StorefrontApp() {
  const [storeSlug, setStoreSlug] = useState(
    process.env.NEXT_PUBLIC_DEFAULT_STORE_SLUG ?? 'stylekart'
  );
  const [storeInfo, setStoreInfo] = useState<{ name: string; industry: string; currency: string } | null>(null);
  const [categories, setCategories] = useState<StoreCategory[]>([]);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);

  // Product detail modal
  const [activeProduct, setActiveProduct] = useState<StoreProduct | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<StoreVariant | null>(null);

  // Cart & Navigation
  const [view, setView] = useState<ViewTab>('catalog');
  const [cartOpen, setCartOpen] = useState(false);
  const [cartToken, setCartToken] = useState<string | null>(null);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [cartSubtotal, setCartSubtotal] = useState(0);

  // Customer Auth
  const [customerToken, setCustomerToken] = useState<string | null>(null);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authForm, setAuthForm] = useState({ email: '', password: '', fullName: '', phone: '' });

  // Addresses & Orders
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [newAddress, setNewAddress] = useState({
    label: 'Home',
    recipientName: '',
    line1: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'India',
    phone: '',
  });
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<StoreOrder | null>(null);
  const [lastCheckoutOrder, setLastCheckoutOrder] = useState<StoreOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    let savedCart = localStorage.getItem(`shoppilot_cart_${storeSlug}`);
    if (!savedCart) {
      savedCart = crypto.randomUUID();
      localStorage.setItem(`shoppilot_cart_${storeSlug}`, savedCart);
    }
    setCartToken(savedCart);
    const savedCust = localStorage.getItem(`shoppilot_customer_token_${storeSlug}`);
    const savedProfile = localStorage.getItem(`shoppilot_customer_${storeSlug}`);
    setCustomerToken(savedCust);
    setCustomer(savedProfile ? JSON.parse(savedProfile) : null);
  }, [storeSlug]);

  const loadStoreAndCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setErrorMsg(null);
    try {
      const [infoRes, prodRes] = await Promise.all([
        apiFetch<{ store: { name: string; industry: string; currency: string }; categories: StoreCategory[] }>(
          storeSlug,
          '/info'
        ),
        apiFetch<{ products: StoreProduct[] }>(
          storeSlug,
          `/products?q=${encodeURIComponent(searchQuery)}&category=${encodeURIComponent(selectedCategory)}&inStock=${inStockOnly}`
        ),
      ]);
      setStoreInfo(infoRes.store);
      setCategories(infoRes.categories);
      setProducts(prodRes.products);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach storefront API');
    } finally {
      setLoadingCatalog(false);
    }
  }, [storeSlug, searchQuery, selectedCategory, inStockOnly]);

  const loadCart = useCallback(async () => {
    if (!cartToken && !customerToken) return;
    try {
      const data = await apiFetch<{
        cart: { items: CartItem[]; subtotalCents: number; sessionToken?: string };
      }>(storeSlug, '/cart', { customerToken, cartToken });
      setCartItems(data.cart.items ?? []);
      setCartSubtotal(data.cart.subtotalCents ?? 0);
    } catch {
      // Ignore cart bootstrap errors when backend is offline
    }
  }, [storeSlug, customerToken, cartToken]);

  const loadAccountData = useCallback(async () => {
    if (!customerToken) return;
    try {
      const [addrRes, ordRes] = await Promise.all([
        apiFetch<{ addresses: Address[] }>(storeSlug, '/addresses', { customerToken }),
        apiFetch<{ orders: StoreOrder[] }>(storeSlug, '/orders', { customerToken }),
      ]);
      setAddresses(addrRes.addresses);
      if (addrRes.addresses[0] && !selectedAddressId) {
        setSelectedAddressId(addrRes.addresses[0].id);
      }
      setOrders(ordRes.orders);
    } catch {
      // ignore
    }
  }, [storeSlug, customerToken, selectedAddressId]);

  useEffect(() => {
    loadStoreAndCatalog();
  }, [loadStoreAndCatalog]);

  useEffect(() => {
    loadCart();
  }, [loadCart]);

  useEffect(() => {
    loadAccountData();
  }, [loadAccountData]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    try {
      const endpoint = authMode === 'login' ? '/customers/login' : '/customers/register';
      const data = await apiFetch<{ customer: CustomerProfile; accessToken: string }>(
        storeSlug,
        endpoint,
        {
          method: 'POST',
          cartToken,
          body: JSON.stringify(authForm),
        }
      );
      localStorage.setItem(`shoppilot_customer_token_${storeSlug}`, data.accessToken);
      localStorage.setItem(`shoppilot_customer_${storeSlug}`, JSON.stringify(data.customer));
      setCustomerToken(data.accessToken);
      setCustomer(data.customer);
      setAuthModalOpen(false);
      notify(`Welcome, ${data.customer.fullName}`);
      await loadCart();
      await loadAccountData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem(`shoppilot_customer_token_${storeSlug}`);
    localStorage.removeItem(`shoppilot_customer_${storeSlug}`);
    setCustomerToken(null);
    setCustomer(null);
    setOrders([]);
    setAddresses([]);
    setView('catalog');
    notify('Signed out');
  };

  const handleAddToCart = async (variant: StoreVariant) => {
    setBusyAction(true);
    try {
      const data = await apiFetch<{ cart: { items: CartItem[]; subtotalCents: number } }>(
        storeSlug,
        '/cart/items',
        {
          method: 'POST',
          customerToken,
          cartToken,
          body: JSON.stringify({ variantId: variant.id, quantity: 1 }),
        }
      );
      setCartItems(data.cart.items);
      setCartSubtotal(data.cart.subtotalCents);
      setActiveProduct(null);
      setCartOpen(true);
      notify('Added to bag');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add item');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUpdateQty = async (itemId: string, qty: number) => {
    try {
      const data = await apiFetch<{ cart: { items: CartItem[]; subtotalCents: number } }>(
        storeSlug,
        qty <= 0 ? `/cart/items/${itemId}` : `/cart/items/${itemId}`,
        {
          method: qty <= 0 ? 'DELETE' : 'PATCH',
          customerToken,
          cartToken,
          body: qty <= 0 ? undefined : JSON.stringify({ quantity: qty }),
        }
      );
      setCartItems(data.cart.items);
      setCartSubtotal(data.cart.subtotalCents);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update cart');
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerToken) return;
    setBusyAction(true);
    try {
      const data = await apiFetch<{ address: Address }>(storeSlug, '/addresses', {
        method: 'POST',
        customerToken,
        body: JSON.stringify({ ...newAddress, isDefault: addresses.length === 0 }),
      });
      setAddresses((prev) => [data.address, ...prev]);
      setSelectedAddressId(data.address.id);
      setNewAddress({
        label: 'Home',
        recipientName: '',
        line1: '',
        city: '',
        state: '',
        postalCode: '',
        country: 'India',
        phone: '',
      });
      notify('Address saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save address');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCheckout = async (simulatePaymentOutcome: 'SUCCEED' | 'FAIL') => {
    if (!customerToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusyAction(true);
    try {
      const payload = selectedAddressId
        ? { addressId: selectedAddressId, simulatePaymentOutcome }
        : {
            simulatePaymentOutcome,
            shippingAddress: {
              recipientName: newAddress.recipientName || customer?.fullName || 'Shopper',
              line1: newAddress.line1 || '42 Linking Road, Bandra West',
              city: newAddress.city || 'Mumbai',
              state: newAddress.state || 'Maharashtra',
              postalCode: newAddress.postalCode || '400050',
              country: newAddress.country || 'India',
              phone: newAddress.phone || '+91-9876543210',
            },
          };

      const res = await apiFetch<{ order: StoreOrder; __paymentFailed?: boolean }>(
        storeSlug,
        '/checkout',
        {
          method: 'POST',
          customerToken,
          headers: { 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify(payload),
        }
      );

      setLastCheckoutOrder(res.order);
      await loadCart();
      await loadStoreAndCatalog();
      await loadAccountData();
      if (res.__paymentFailed) {
        notify(`Payment failed for ${res.order.orderNumber} — stock was safely released`);
      } else {
        notify(`Order ${res.order.orderNumber} confirmed!`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleViewOrderDetail = async (orderNumber: string) => {
    if (!customerToken) return;
    try {
      const data = await apiFetch<{ order: StoreOrder }>(storeSlug, `/orders/${orderNumber}`, {
        customerToken,
      });
      setSelectedOrder(data.order);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load order');
    }
  };

  const handleRequestCancel = async (orderNumber: string) => {
    if (!customerToken || cancelReason.trim().length < 5) {
      notify('Please enter a cancellation reason (at least 5 characters)');
      return;
    }
    setBusyAction(true);
    try {
      await apiFetch(storeSlug, `/orders/${orderNumber}/cancel-request`, {
        method: 'POST',
        customerToken,
        body: JSON.stringify({ reason: cancelReason }),
      });
      setCancelReason('');
      notify(`Cancellation requested for ${orderNumber}`);
      await handleViewOrderDetail(orderNumber);
      await loadAccountData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to request cancellation');
    } finally {
      setBusyAction(false);
    }
  };

  const totalBagCount = cartItems.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <div className="min-h-screen flex flex-col">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-neutral-900 px-4 py-3 text-sm font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      {/* Top Store Switcher & Announcement */}
      <div className="bg-neutral-900 text-neutral-100 text-xs py-2 px-4 flex flex-wrap items-center justify-between gap-2">
        <span>Complimentary shipping over ₹1,999 · Powered by ShopPilot AI Multi-Tenant Storefront</span>
        <div className="flex items-center gap-2">
          <span className="text-neutral-400">Preview Store:</span>
          {['stylekart', 'urbannest', 'glowcare'].map((slug) => (
            <button
              key={slug}
              onClick={() => {
                setStoreSlug(slug);
                setSelectedCategory('');
                setView('catalog');
                setLastCheckoutOrder(null);
              }}
              className={`px-2 py-0.5 rounded capitalize ${
                storeSlug === slug ? 'bg-amber-600 text-white font-semibold' : 'bg-neutral-800 text-neutral-300 hover:text-white'
              }`}
            >
              {slug}
            </button>
          ))}
        </div>
      </div>

      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-[#faf8f5]/95 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            onClick={() => {
              setView('catalog');
              setLastCheckoutOrder(null);
            }}
            className="text-left"
          >
            <span className="text-xl font-bold tracking-tight text-neutral-900">
              {storeInfo?.name ?? 'StyleKart'}
            </span>
            <span className="ml-2 text-xs uppercase tracking-widest text-amber-800 hidden sm:inline">
              {storeInfo?.industry ?? 'Apparel'}
            </span>
          </button>

          <nav className="flex items-center gap-3 sm:gap-5 text-sm font-medium">
            <button
              onClick={() => setView('catalog')}
              className={view === 'catalog' ? 'text-amber-800 font-semibold' : 'text-neutral-600 hover:text-neutral-900'}
            >
              Shop
            </button>
            {customer && (
              <>
                <button
                  onClick={() => setView('orders')}
                  className={view === 'orders' ? 'text-amber-800 font-semibold' : 'text-neutral-600 hover:text-neutral-900'}
                >
                  Orders
                </button>
                <button
                  onClick={() => setView('account')}
                  className={view === 'account' ? 'text-amber-800 font-semibold' : 'text-neutral-600 hover:text-neutral-900'}
                >
                  Addresses
                </button>
              </>
            )}

            {customer ? (
              <div className="flex items-center gap-2 pl-2 border-l border-stone-300">
                <span className="hidden md:inline text-xs text-neutral-600">{customer.fullName}</span>
                <button
                  onClick={handleLogout}
                  title="Sign out"
                  className="p-1.5 rounded-md text-neutral-600 hover:bg-stone-200"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setAuthModalOpen(true)}
                className="flex items-center gap-1.5 rounded-full border border-stone-300 px-3 py-1.5 text-xs font-medium hover:bg-stone-100"
              >
                <User className="w-3.5 h-3.5" />
                Sign In
              </button>
            )}

            <button
              onClick={() => setCartOpen(true)}
              aria-label="Open bag"
              className="relative flex items-center gap-1.5 rounded-full bg-neutral-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Bag ({totalBagCount})</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 py-8">
        {view === 'catalog' && (
          <div className="space-y-8">
            {/* Hero */}
            <section className="rounded-2xl bg-gradient-to-br from-stone-900 via-neutral-800 to-amber-950 p-8 sm:p-12 text-white flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
              <div className="max-w-xl space-y-3">
                <span className="inline-block rounded-full bg-amber-500/20 border border-amber-400/30 px-3 py-1 text-xs font-medium text-amber-200">
                  Autumn / Winter Collection
                </span>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
                  Tailored essentials built for everyday movement.
                </h1>
                <p className="text-sm sm:text-base text-stone-300">
                  Live inventory, real-time checkout, and instant order tracking powered by ShopPilot AI.
                </p>
              </div>
              <div className="rounded-xl bg-white/10 backdrop-blur px-5 py-4 text-xs space-y-1 border border-white/15">
                <div className="font-semibold text-amber-200">Demo Shopper Credentials</div>
                <div>Email: rahul.kapoor@example.com</div>
                <div>Password: ShopPilot@123</div>
              </div>
            </section>

            {/* Search & Filters */}
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search garments, fabrics, styles..."
                  className="w-full rounded-lg border border-stone-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-amber-700 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setSelectedCategory('')}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border ${
                    selectedCategory === ''
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-stone-300'
                  }`}
                >
                  All
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCategory(cat.slug)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border ${
                      selectedCategory === cat.slug
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-stone-300'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
                <label className="ml-2 flex items-center gap-1.5 text-xs text-neutral-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={(e) => setInStockOnly(e.target.checked)}
                    className="rounded border-stone-300"
                  />
                  In stock only
                </label>
              </div>
            </div>

            {/* Product Grid */}
            {loadingCatalog ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-80 rounded-xl bg-stone-200 animate-pulse" />
                ))}
              </div>
            ) : errorMsg ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
                {errorMsg}
              </div>
            ) : products.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-12 text-center text-sm text-neutral-500">
                No products matched your filters.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {products.map((product) => {
                  const totalStock = product.variants.reduce((s, v) => s + v.stockQuantity, 0);
                  return (
                    <div
                      key={product.id}
                      className="group rounded-xl border border-stone-200 bg-white overflow-hidden flex flex-col hover:shadow-md transition-shadow"
                    >
                      <div className="aspect-[4/3] bg-stone-100 relative overflow-hidden">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-stone-400 text-xs">
                            No Image
                          </div>
                        )}
                        <span className="absolute top-3 left-3 rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-medium text-neutral-800">
                          {product.category?.name ?? storeInfo?.industry}
                        </span>
                      </div>
                      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="font-semibold text-neutral-900">{product.name}</h3>
                            <span className="font-semibold text-amber-800">
                              {formatMoney(product.basePriceCents, storeInfo?.currency)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-neutral-500 line-clamp-2">
                            {product.description}
                          </p>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-stone-100">
                          <span
                            className={`text-xs font-medium ${
                              totalStock > 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {totalStock > 0 ? `${totalStock} in stock` : 'Out of stock'}
                          </span>
                          <button
                            onClick={() => {
                              setActiveProduct(product);
                              setSelectedVariant(product.variants[0] ?? null);
                            }}
                            className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
                          >
                            Select Options
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Checkout View */}
        {view === 'checkout' && (
          <div className="max-w-4xl mx-auto space-y-6">
            <h2 className="text-2xl font-bold">Checkout & Simulated Payment</h2>
            {lastCheckoutOrder ? (
              <div className="rounded-2xl border border-stone-200 bg-white p-8 space-y-5">
                <div className="flex items-center gap-3">
                  {lastCheckoutOrder.paymentStatus === 'PAID' ? (
                    <CheckCircle2 className="w-8 h-8 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-8 h-8 text-red-600" />
                  )}
                  <div>
                    <h3 className="text-lg font-bold">
                      {lastCheckoutOrder.paymentStatus === 'PAID'
                        ? `Order ${lastCheckoutOrder.orderNumber} Confirmed`
                        : `Payment Failed for ${lastCheckoutOrder.orderNumber}`}
                    </h3>
                    <p className="text-sm text-neutral-600">
                      Status: <span className="font-medium">{lastCheckoutOrder.status}</span> · Payment:{' '}
                      <span className="font-medium">{lastCheckoutOrder.paymentStatus}</span>
                    </p>
                  </div>
                </div>

                {lastCheckoutOrder.shipments[0] && (
                  <div className="rounded-lg bg-stone-50 p-4 text-sm flex items-center justify-between">
                    <div>
                      <div className="font-medium">
                        Tracking: {lastCheckoutOrder.shipments[0].trackingNumber}
                      </div>
                      <div className="text-xs text-neutral-500">
                        Carrier: {lastCheckoutOrder.shipments[0].carrier} ·{' '}
                        {lastCheckoutOrder.shipments[0].status}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setView('orders');
                        handleViewOrderDetail(lastCheckoutOrder.orderNumber);
                      }}
                      className="text-xs font-semibold text-amber-800 hover:underline"
                    >
                      Track Order →
                    </button>
                  </div>
                )}

                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      setLastCheckoutOrder(null);
                      setView('catalog');
                    }}
                    className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
                  >
                    Continue Shopping
                  </button>
                  <button
                    onClick={() => setView('orders')}
                    className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium"
                  >
                    View Order History
                  </button>
                </div>
              </div>
            ) : cartItems.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-10 text-center space-y-3">
                <p className="text-sm text-neutral-600">Your bag is empty.</p>
                <button
                  onClick={() => setView('catalog')}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-sm text-white"
                >
                  Browse Products
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="md:col-span-2 space-y-4">
                  <div className="rounded-xl border border-stone-200 bg-white p-5 space-y-4">
                    <h3 className="font-semibold flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-amber-700" /> Shipping Address
                    </h3>
                    {addresses.length > 0 && (
                      <div className="space-y-2">
                        {addresses.map((addr) => (
                          <label
                            key={addr.id}
                            className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer text-sm ${
                              selectedAddressId === addr.id
                                ? 'border-amber-700 bg-amber-50/40'
                                : 'border-stone-200'
                            }`}
                          >
                            <input
                              type="radio"
                              name="address"
                              checked={selectedAddressId === addr.id}
                              onChange={() => setSelectedAddressId(addr.id)}
                              className="mt-1"
                            />
                            <div>
                              <div className="font-medium">
                                {addr.label} — {addr.recipientName}
                              </div>
                              <div className="text-xs text-neutral-600">
                                {addr.line1}, {addr.city}, {addr.state} {addr.postalCode} · {addr.phone}
                              </div>
                            </div>
                          </label>
                        ))}
                      </div>
                    )}
                    {addresses.length === 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                        <input
                          placeholder="Recipient Name"
                          value={newAddress.recipientName}
                          onChange={(e) => setNewAddress({ ...newAddress, recipientName: e.target.value })}
                          className="rounded-lg border border-stone-300 px-3 py-2"
                        />
                        <input
                          placeholder="Phone"
                          value={newAddress.phone}
                          onChange={(e) => setNewAddress({ ...newAddress, phone: e.target.value })}
                          className="rounded-lg border border-stone-300 px-3 py-2"
                        />
                        <input
                          placeholder="Street Address"
                          value={newAddress.line1}
                          onChange={(e) => setNewAddress({ ...newAddress, line1: e.target.value })}
                          className="sm:col-span-2 rounded-lg border border-stone-300 px-3 py-2"
                        />
                        <input
                          placeholder="City"
                          value={newAddress.city}
                          onChange={(e) => setNewAddress({ ...newAddress, city: e.target.value })}
                          className="rounded-lg border border-stone-300 px-3 py-2"
                        />
                        <input
                          placeholder="State"
                          value={newAddress.state}
                          onChange={(e) => setNewAddress({ ...newAddress, state: e.target.value })}
                          className="rounded-lg border border-stone-300 px-3 py-2"
                        />
                        <input
                          placeholder="Postal Code"
                          value={newAddress.postalCode}
                          onChange={(e) => setNewAddress({ ...newAddress, postalCode: e.target.value })}
                          className="rounded-lg border border-stone-300 px-3 py-2"
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-stone-200 bg-white p-5 space-y-3">
                    <h3 className="font-semibold flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-700" /> Simulated Payment Gateway
                    </h3>
                    <p className="text-xs text-neutral-600">
                      Uses ShopPilot&apos;s <code className="bg-stone-100 px-1 rounded">MOCK_PAY</code> connector. Choose an outcome to test real transactional order &amp; inventory handling:
                    </p>
                    <div className="flex flex-wrap gap-3 pt-1">
                      <button
                        disabled={busyAction}
                        onClick={() => handleCheckout('SUCCEED')}
                        className="rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                      >
                        {busyAction ? 'Processing...' : 'Complete Payment (Success)'}
                      </button>
                      <button
                        disabled={busyAction}
                        onClick={() => handleCheckout('FAIL')}
                        className="rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 px-4 py-2.5 text-sm font-medium text-red-800 disabled:opacity-50"
                      >
                        Simulate Payment Failure
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-stone-200 bg-white p-5 h-fit space-y-3">
                  <h3 className="font-semibold">Order Summary</h3>
                  <div className="divide-y divide-stone-100 text-sm">
                    {cartItems.map((item) => (
                      <div key={item.id} className="py-2 flex justify-between gap-2">
                        <div>
                          <div className="font-medium">{item.variant.product.name}</div>
                          <div className="text-xs text-neutral-500">
                            {item.variant.size} {item.variant.color} × {item.quantity}
                          </div>
                        </div>
                        <span className="font-medium">
                          {formatMoney(item.unitPriceCents * item.quantity, storeInfo?.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-stone-200 pt-3 text-sm space-y-1">
                    <div className="flex justify-between text-neutral-600">
                      <span>Subtotal</span>
                      <span>{formatMoney(cartSubtotal, storeInfo?.currency)}</span>
                    </div>
                    <div className="flex justify-between text-neutral-600">
                      <span>Shipping</span>
                      <span>{cartSubtotal >= 199900 ? 'Free' : formatMoney(9900, storeInfo?.currency)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-base pt-1">
                      <span>Total</span>
                      <span>
                        {formatMoney(
                          cartSubtotal + (cartSubtotal >= 199900 ? 0 : 9900),
                          storeInfo?.currency
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Order History & Tracking View */}
        {view === 'orders' && (
          <div className="space-y-6">
            <h2 className="text-2xl font-bold">Your Orders & Tracking</h2>
            {orders.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-10 text-center text-sm text-neutral-500">
                No orders yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-3">
                  {orders.map((ord) => (
                    <div
                      key={ord.id}
                      onClick={() => handleViewOrderDetail(ord.orderNumber)}
                      className={`rounded-xl border p-4 cursor-pointer bg-white hover:border-amber-700 ${
                        selectedOrder?.orderNumber === ord.orderNumber
                          ? 'border-amber-700 ring-1 ring-amber-700'
                          : 'border-stone-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">{ord.orderNumber}</span>
                        <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium">
                          {ord.status}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs text-neutral-500">
                        <span>{new Date(ord.createdAt).toLocaleDateString()}</span>
                        <span className="font-semibold text-neutral-900">
                          {formatMoney(ord.totalCents, ord.currency)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {selectedOrder ? (
                  <div className="rounded-xl border border-stone-200 bg-white p-5 space-y-4 h-fit">
                    <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                      <div>
                        <h3 className="font-bold text-lg">{selectedOrder.orderNumber}</h3>
                        <p className="text-xs text-neutral-500">
                          Order: {selectedOrder.status} · Payment: {selectedOrder.paymentStatus}
                        </p>
                      </div>
                      <Package className="w-5 h-5 text-amber-700" />
                    </div>

                    <div className="space-y-2 text-sm">
                      {selectedOrder.items.map((it) => (
                        <div key={it.id} className="flex justify-between">
                          <span>
                            {it.productName} ({it.variantLabel}) × {it.quantity}
                          </span>
                          <span className="font-medium">
                            {formatMoney(it.totalCents, selectedOrder.currency)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {selectedOrder.shipments[0] && (
                      <div className="border-t border-stone-100 pt-3 space-y-2">
                        <div className="flex items-center gap-2 text-sm font-semibold">
                          <Truck className="w-4 h-4 text-amber-700" />
                          Tracking {selectedOrder.shipments[0].trackingNumber} (
                          {selectedOrder.shipments[0].status})
                        </div>
                        {selectedOrder.shipments[0].delayReason && (
                          <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                            Delay Notice: {selectedOrder.shipments[0].delayReason}
                          </div>
                        )}
                        <div className="space-y-2 pl-3 border-l-2 border-stone-200">
                          {selectedOrder.shipments[0].events?.map((ev) => (
                            <div key={ev.id} className="text-xs">
                              <div className="font-semibold text-neutral-800">
                                {ev.status} · {ev.location}
                              </div>
                              <div className="text-neutral-600">{ev.description}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {!['DELIVERED', 'CANCELLED', 'CANCEL_REQUESTED', 'PAYMENT_FAILED'].includes(
                      selectedOrder.status
                    ) && (
                      <div className="border-t border-stone-100 pt-3 space-y-2">
                        <label className="block text-xs font-medium text-neutral-700">
                          Need to cancel? Submit a cancellation request:
                        </label>
                        <div className="flex gap-2">
                          <input
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            placeholder="Reason for cancellation..."
                            className="flex-1 rounded-lg border border-stone-300 px-3 py-1.5 text-xs"
                          />
                          <button
                            disabled={busyAction}
                            onClick={() => handleRequestCancel(selectedOrder.orderNumber)}
                            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                          >
                            Request Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-stone-300 p-10 text-center text-sm text-neutral-500">
                    Select an order to inspect items, payment status, and live shipment events.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Saved Addresses View */}
        {view === 'account' && (
          <div className="max-w-3xl mx-auto space-y-6">
            <h2 className="text-2xl font-bold">Saved Shipping Addresses</h2>
            <form
              onSubmit={handleSaveAddress}
              className="rounded-xl border border-stone-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm"
            >
              <input
                required
                placeholder="Label (Home / Office)"
                value={newAddress.label}
                onChange={(e) => setNewAddress({ ...newAddress, label: e.target.value })}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
              <input
                required
                placeholder="Recipient Name"
                value={newAddress.recipientName}
                onChange={(e) => setNewAddress({ ...newAddress, recipientName: e.target.value })}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
              <input
                required
                placeholder="Address Line 1"
                value={newAddress.line1}
                onChange={(e) => setNewAddress({ ...newAddress, line1: e.target.value })}
                className="sm:col-span-2 rounded-lg border border-stone-300 px-3 py-2"
              />
              <input
                required
                placeholder="City"
                value={newAddress.city}
                onChange={(e) => setNewAddress({ ...newAddress, city: e.target.value })}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
              <input
                required
                placeholder="State"
                value={newAddress.state}
                onChange={(e) => setNewAddress({ ...newAddress, state: e.target.value })}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
              <input
                required
                placeholder="Postal Code"
                value={newAddress.postalCode}
                onChange={(e) => setNewAddress({ ...newAddress, postalCode: e.target.value })}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
              <input
                required
                placeholder="Phone"
                value={newAddress.phone}
                onChange={(e) => setNewAddress({ ...newAddress, phone: e.target.value })}
                className="rounded-lg border border-stone-300 px-3 py-2"
              />
              <button
                type="submit"
                disabled={busyAction}
                className="sm:col-span-2 rounded-lg bg-neutral-900 px-4 py-2 font-medium text-white"
              >
                Save Address
              </button>
            </form>

            <div className="space-y-3">
              {addresses.map((addr) => (
                <div
                  key={addr.id}
                  className="rounded-xl border border-stone-200 bg-white p-4 flex justify-between items-center text-sm"
                >
                  <div>
                    <div className="font-semibold">
                      {addr.label} — {addr.recipientName}
                    </div>
                    <div className="text-xs text-neutral-600">
                      {addr.line1}, {addr.city}, {addr.state} {addr.postalCode} · {addr.phone}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await apiFetch(storeSlug, `/addresses/${addr.id}`, {
                        method: 'DELETE',
                        customerToken,
                      });
                      setAddresses((prev) => prev.filter((a) => a.id !== addr.id));
                    }}
                    className="p-2 text-neutral-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Product Detail & Variant Modal */}
      {activeProduct && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl grid grid-cols-1 sm:grid-cols-2">
            <div className="bg-stone-100 aspect-square">
              {activeProduct.imageUrl && (
                <img
                  src={activeProduct.imageUrl}
                  alt={activeProduct.name}
                  className="w-full h-full object-cover"
                />
              )}
            </div>
            <div className="p-6 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex justify-between items-start">
                  <h3 className="text-lg font-bold">{activeProduct.name}</h3>
                  <button onClick={() => setActiveProduct(null)} className="text-neutral-400 hover:text-neutral-800">
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <p className="text-xs text-neutral-600">{activeProduct.description}</p>
                <div className="text-xl font-bold text-amber-800">
                  {formatMoney(
                    selectedVariant?.priceCents ?? activeProduct.basePriceCents,
                    storeInfo?.currency
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    Select Size / Color
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {activeProduct.variants.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => setSelectedVariant(v)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium ${
                          selectedVariant?.id === v.id
                            ? 'border-neutral-900 bg-neutral-900 text-white'
                            : 'border-stone-300 bg-white text-neutral-700'
                        }`}
                      >
                        {[v.size, v.color].filter(Boolean).join(' · ') || v.sku} ({v.stockQuantity})
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <button
                disabled={!selectedVariant || selectedVariant.stockQuantity === 0 || busyAction}
                onClick={() => selectedVariant && handleAddToCart(selectedVariant)}
                className="w-full rounded-xl bg-neutral-900 py-3 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-40"
              >
                {selectedVariant && selectedVariant.stockQuantity > 0
                  ? 'Add to Shopping Bag'
                  : 'Out of Stock'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shopping Cart Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-40 bg-black/40 flex justify-end">
          <div className="bg-white w-full max-w-md h-full flex flex-col justify-between p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-200 pb-4">
              <h3 className="font-bold text-lg">Shopping Bag ({totalBagCount})</h3>
              <button onClick={() => setCartOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto py-4 space-y-4">
              {cartItems.length === 0 ? (
                <p className="text-sm text-neutral-500 text-center py-12">Your bag is empty.</p>
              ) : (
                cartItems.map((item) => (
                  <div key={item.id} className="flex justify-between items-center gap-3 border-b border-stone-100 pb-3">
                    <div>
                      <div className="text-sm font-semibold">{item.variant.product.name}</div>
                      <div className="text-xs text-neutral-500">
                        {[item.variant.size, item.variant.color].filter(Boolean).join(' / ')} ·{' '}
                        {formatMoney(item.unitPriceCents, storeInfo?.currency)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleUpdateQty(item.id, item.quantity - 1)}
                        className="p-1 rounded border border-stone-200"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="text-xs font-medium w-5 text-center">{item.quantity}</span>
                      <button
                        onClick={() => handleUpdateQty(item.id, item.quantity + 1)}
                        className="p-1 rounded border border-stone-200"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="border-t border-stone-200 pt-4 space-y-3">
              <div className="flex justify-between font-bold">
                <span>Subtotal</span>
                <span>{formatMoney(cartSubtotal, storeInfo?.currency)}</span>
              </div>
              <button
                disabled={cartItems.length === 0}
                onClick={() => {
                  setCartOpen(false);
                  if (!customerToken) {
                    setAuthModalOpen(true);
                  } else {
                    setView('checkout');
                  }
                }}
                className="w-full rounded-xl bg-neutral-900 py-3 text-sm font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-40"
              >
                Proceed to Checkout <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Auth Modal */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-bold">
                {authMode === 'login' ? `Sign in to ${storeInfo?.name ?? 'StyleKart'}` : 'Create Customer Account'}
              </h3>
              <button onClick={() => setAuthModalOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAuthSubmit} className="space-y-3 text-sm">
              {authMode === 'register' && (
                <>
                  <input
                    required
                    placeholder="Full Name"
                    value={authForm.fullName}
                    onChange={(e) => setAuthForm({ ...authForm, fullName: e.target.value })}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2"
                  />
                  <input
                    placeholder="Phone"
                    value={authForm.phone}
                    onChange={(e) => setAuthForm({ ...authForm, phone: e.target.value })}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2"
                  />
                </>
              )}
              <input
                required
                type="email"
                placeholder="Email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
              <input
                required
                type="password"
                placeholder="Password"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
              <button
                type="submit"
                disabled={busyAction}
                className="w-full rounded-lg bg-neutral-900 py-2.5 font-semibold text-white"
              >
                {authMode === 'login' ? 'Sign In' : 'Register'}
              </button>
            </form>
            <div className="flex items-center justify-between text-xs text-neutral-600 pt-1">
              <button
                onClick={() =>
                  setAuthForm({
                    email: 'rahul.kapoor@example.com',
                    password: 'ShopPilot@123',
                    fullName: '',
                    phone: '',
                  })
                }
                className="text-amber-800 hover:underline"
              >
                Fill Demo Shopper
              </button>
              <button
                onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
                className="hover:underline"
              >
                {authMode === 'login' ? 'Need an account? Register' : 'Already have an account? Sign In'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
