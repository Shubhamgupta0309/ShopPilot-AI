const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export interface StoreVariant {
  id: string;
  sku: string;
  size: string | null;
  color: string | null;
  priceCents: number;
  stockQuantity: number;
}

export interface StoreProduct {
  id: string;
  name: string;
  slug: string;
  description: string;
  imageUrl: string | null;
  basePriceCents: number;
  category: { id: string; name: string; slug: string } | null;
  variants: StoreVariant[];
}

export interface StoreCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
}

export interface CartItem {
  id: string;
  variantId: string;
  quantity: number;
  unitPriceCents: number;
  variant: StoreVariant & { product: { name: string; slug: string; imageUrl: string | null } };
}

export interface StoreOrder {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  currency: string;
  cancellationReason: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    productName: string;
    variantLabel: string;
    sku: string;
    quantity: number;
    unitPriceCents: number;
    totalCents: number;
  }>;
  payments: Array<{
    id: string;
    provider: string;
    providerPaymentId?: string;
    status: string;
    amountCents: number;
    failureReason: string | null;
  }>;
  shipments: Array<{
    id: string;
    trackingNumber: string;
    carrier: string;
    status: string;
    delayReason?: string | null;
    estimatedDeliveryAt: string | null;
    events?: Array<{
      id: string;
      status: string;
      location: string;
      description: string;
      occurredAt: string;
    }>;
  }>;
}

export function formatMoney(cents: number, currency = 'INR') {
  const symbol = currency === 'INR' ? '₹' : '$';
  return `${symbol}${(cents / 100).toLocaleString('en-IN', { minimumFractionDigits: 0 })}`;
}

export async function apiFetch<T>(
  storeSlug: string,
  path: string,
  options: RequestInit & { customerToken?: string | null; cartToken?: string | null } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.customerToken) {
    headers.Authorization = `Bearer ${options.customerToken}`;
  }
  if (options.cartToken) {
    headers['X-Cart-Token'] = options.cartToken;
  }

  const resp = await fetch(`${API_BASE}/storefront/${storeSlug}${path}`, {
    ...options,
    headers,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok && resp.status !== 402) {
    throw new Error(data?.error?.message ?? `Request failed (${resp.status})`);
  }
  if (resp.status === 402) {
    return { ...data, __paymentFailed: true } as T;
  }
  return data as T;
}
