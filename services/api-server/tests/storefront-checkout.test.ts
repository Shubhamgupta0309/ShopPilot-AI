import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { hashPassword } from '@shoppilot/utilities';

const store = {
  tenants: new Map<string, any>(),
  categories: [] as any[],
  products: new Map<string, any>(),
  variants: new Map<string, any>(),
  customers: new Map<string, any>(),
  carts: new Map<string, any>(),
  cartItems: new Map<string, any>(),
  orders: new Map<string, any>(),
  payments: [] as any[],
  shipments: [] as any[],
  movements: [] as any[],
  alerts: [] as any[],
  events: [] as any[],
};

vi.mock('@shoppilot/database', () => {
  const prismaMock: any = {
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(prismaMock) : Promise.all(arg))),
    tenant: {
      findUnique: vi.fn(async ({ where }: any) => {
        for (const t of store.tenants.values()) {
          if (t.slug === where.slug || t.id === where.id) return t;
        }
        return null;
      }),
    },
    category: {
      findMany: vi.fn(async ({ where }: any) => store.categories.filter((c) => c.tenantId === where.tenantId)),
    },
    product: {
      findMany: vi.fn(async ({ where }: any) =>
        [...store.products.values()]
          .filter((p) => p.tenantId === where.tenantId && p.status === 'ACTIVE')
          .map((p) => ({
            ...p,
            category: null,
            variants: [...store.variants.values()].filter((v) => v.productId === p.id),
          }))
      ),
      findFirst: vi.fn(async ({ where }: any) => {
        for (const p of store.products.values()) {
          if (p.tenantId === where.tenantId && p.slug === where.slug) {
            return {
              ...p,
              category: null,
              variants: [...store.variants.values()].filter((v) => v.productId === p.id),
            };
          }
        }
        return null;
      }),
    },
    productVariant: {
      findFirst: vi.fn(async ({ where }: any) => {
        const v = store.variants.get(where.id);
        if (!v || v.tenantId !== where.tenantId) return null;
        return { ...v, product: store.products.get(v.productId) };
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => store.variants.get(where.id)),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const v = store.variants.get(where.id);
        if (!v || v.tenantId !== where.tenantId || v.stockQuantity < where.stockQuantity.gte) {
          return { count: 0 };
        }
        v.stockQuantity -= data.stockQuantity.decrement;
        return { count: 1 };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const v = store.variants.get(where.id);
        if (data.stockQuantity?.increment) v.stockQuantity += data.stockQuantity.increment;
        return v;
      }),
    },
    customer: {
      findUnique: vi.fn(async ({ where }: any) => {
        for (const c of store.customers.values()) {
          if (c.tenantId === where.tenantId_email.tenantId && c.email === where.tenantId_email.email) {
            return c;
          }
        }
        return null;
      }),
      findFirst: vi.fn(async ({ where }: any) => {
        const c = store.customers.get(where.id);
        return c && c.tenantId === where.tenantId ? c : null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const c = { id: `cust-${store.customers.size + 1}`, isActive: true, ...data };
        store.customers.set(c.id, c);
        return c;
      }),
    },
    cart: {
      findFirst: vi.fn(async ({ where }: any) => {
        for (const c of store.carts.values()) {
          const matchCustomer = where.customerId ? c.customerId === where.customerId : c.sessionToken === where.sessionToken;
          if (c.tenantId === where.tenantId && c.status === where.status && matchCustomer) {
            const items = [...store.cartItems.values()]
              .filter((i) => i.cartId === c.id)
              .map((i) => {
                const variant = store.variants.get(i.variantId);
                return { ...i, variant: { ...variant, product: store.products.get(variant.productId) } };
              });
            return { ...c, items };
          }
        }
        return null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const c = { id: `cart-${store.carts.size + 1}`, ...data };
        store.carts.set(c.id, c);
        return { ...c, items: [] };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const c = store.carts.get(where.id);
        Object.assign(c, data);
        return c;
      }),
    },
    cartItem: {
      create: vi.fn(async ({ data }: any) => {
        const item = { id: `ci-${store.cartItems.size + 1}`, ...data };
        store.cartItems.set(item.id, item);
        return item;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const item = store.cartItems.get(where.id);
        Object.assign(item, data);
        return item;
      }),
    },
    order: {
      findUnique: vi.fn(async ({ where }: any) => {
        if (where.id) return store.orders.get(where.id) ?? null;
        if (where.tenantId_idempotencyKey) {
          for (const o of store.orders.values()) {
            if (
              o.tenantId === where.tenantId_idempotencyKey.tenantId &&
              o.idempotencyKey === where.tenantId_idempotencyKey.idempotencyKey
            ) {
              return o;
            }
          }
        }
        return null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => store.orders.get(where.id)),
      findFirst: vi.fn(async ({ where }: any) => {
        for (const o of store.orders.values()) {
          if (o.tenantId === where.tenantId && o.orderNumber === where.orderNumber) return o;
        }
        return null;
      }),
      count: vi.fn(async () => store.orders.size),
      create: vi.fn(async ({ data }: any) => {
        const ord = {
          id: `ord-${store.orders.size + 1}`,
          ...data,
          items: data.items?.create ?? [],
          payments: [],
          shipments: [],
        };
        store.orders.set(ord.id, ord);
        return ord;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const ord = store.orders.get(where.id);
        Object.assign(ord, data);
        return ord;
      }),
    },
    inventoryMovement: {
      create: vi.fn(async ({ data }: any) => {
        store.movements.push(data);
        return data;
      }),
    },
    payment: {
      create: vi.fn(async ({ data }: any) => {
        store.payments.push(data);
        const ord = store.orders.get(data.orderId);
        if (ord) ord.payments.push(data);
        return data;
      }),
    },
    shipment: {
      create: vi.fn(async ({ data }: any) => {
        store.shipments.push(data);
        const ord = store.orders.get(data.orderId);
        if (ord) ord.shipments.push(data);
        return data;
      }),
    },
    inventoryAlert: {
      create: vi.fn(async ({ data }: any) => {
        store.alerts.push(data);
        return data;
      }),
    },
    integrationConfig: {
      findFirst: vi.fn(async () => null),
    },
    eventLog: {
      create: vi.fn(async ({ data }: any) => {
        const ev = { id: `ev-${store.events.length + 1}`, ...data };
        store.events.push(ev);
        return ev;
      }),
    },
  };
  return { prisma: prismaMock };
});

import { createApp } from '../src/app.js';

describe('Storefront cart, checkout, payment simulation & tenant isolation', () => {
  beforeEach(async () => {
    store.tenants.clear();
    store.products.clear();
    store.variants.clear();
    store.customers.clear();
    store.carts.clear();
    store.cartItems.clear();
    store.orders.clear();
    store.payments.length = 0;
    store.shipments.length = 0;
    store.movements.length = 0;
    store.alerts.length = 0;
    store.events.length = 0;

    store.tenants.set('t-sk', {
      id: 't-sk',
      slug: 'stylekart',
      name: 'StyleKart',
      industry: 'Clothing',
      currency: 'INR',
      status: 'ACTIVE',
    });
    store.tenants.set('t-un', {
      id: 't-un',
      slug: 'urbannest',
      name: 'UrbanNest',
      industry: 'Decor',
      currency: 'INR',
      status: 'ACTIVE',
    });

    store.products.set('p-1', {
      id: 'p-1',
      tenantId: 't-sk',
      name: 'Atelier Overshirt',
      slug: 'atelier-overshirt',
      description: 'Linen shirt',
      basePriceCents: 249900,
      status: 'ACTIVE',
    });

    store.variants.set('11111111-1111-4111-8111-111111111111', {
      id: '11111111-1111-4111-8111-111111111111',
      tenantId: 't-sk',
      productId: 'p-1',
      sku: 'SK-OVS-M',
      size: 'M',
      color: 'Olive',
      priceCents: 249900,
      stockQuantity: 6,
      lowStockThreshold: 4,
    });

    const pw = await hashPassword('Shopper123!');
    store.customers.set('cust-sk', {
      id: 'cust-sk',
      tenantId: 't-sk',
      email: 'rahul@example.com',
      passwordHash: pw,
      fullName: 'Rahul Kapoor',
      isActive: true,
    });
  });

  it('completes cart -> simulated payment -> order -> inventory decrement & idempotency replay', async () => {
    const app = createApp();

    const loginRes = await request(app)
      .post('/api/v1/storefront/stylekart/customers/login')
      .send({ email: 'rahul@example.com', password: 'Shopper123!' });
    expect(loginRes.status).toBe(200);
    const token = loginRes.body.accessToken;

    // Cross-tenant storefront check: StyleKart customer token rejected on UrbanNest
    const crossStore = await request(app)
      .get('/api/v1/storefront/urbannest/orders')
      .set('Authorization', `Bearer ${token}`);
    expect(crossStore.status).toBe(403);

    // Add 3 units to cart (starting stock = 6, threshold = 4 -> remaining 3 triggers low_stock)
    const addRes = await request(app)
      .post('/api/v1/storefront/stylekart/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ variantId: '11111111-1111-4111-8111-111111111111', quantity: 3 });
    expect(addRes.status).toBe(201);
    expect(addRes.body.cart.items).toHaveLength(1);

    const checkoutRes = await request(app)
      .post('/api/v1/storefront/stylekart/checkout')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-key-1')
      .send({
        simulatePaymentOutcome: 'SUCCEED',
        shippingAddress: {
          recipientName: 'Rahul Kapoor',
          line1: '42 Linking Road',
          city: 'Mumbai',
          state: 'MH',
          postalCode: '400050',
          country: 'India',
          phone: '9876543210',
        },
      });
    expect(checkoutRes.status).toBe(201);
    expect(checkoutRes.body.order.paymentStatus).toBe('PAID');
    expect(store.variants.get('11111111-1111-4111-8111-111111111111').stockQuantity).toBe(3);
    expect(store.shipments).toHaveLength(1);
    expect(store.alerts).toHaveLength(1);

    // Idempotent replay with same Idempotency-Key returns same order without double-charging
    const replayRes = await request(app)
      .post('/api/v1/storefront/stylekart/checkout')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-key-1')
      .send({
        simulatePaymentOutcome: 'SUCCEED',
        shippingAddress: {
          recipientName: 'Rahul Kapoor',
          line1: '42 Linking Road',
          city: 'Mumbai',
          state: 'MH',
          postalCode: '400050',
          country: 'India',
          phone: '9876543210',
        },
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);
    expect(store.variants.get('11111111-1111-4111-8111-111111111111').stockQuantity).toBe(3);
  });

  it('releases stock when simulated payment fails', async () => {
    const app = createApp();
    const loginRes = await request(app)
      .post('/api/v1/storefront/stylekart/customers/login')
      .send({ email: 'rahul@example.com', password: 'Shopper123!' });
    const token = loginRes.body.accessToken;

    await request(app)
      .post('/api/v1/storefront/stylekart/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ variantId: '11111111-1111-4111-8111-111111111111', quantity: 2 });

    const failCheckout = await request(app)
      .post('/api/v1/storefront/stylekart/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({
        simulatePaymentOutcome: 'FAIL',
        failureReason: 'Card declined',
        shippingAddress: {
          recipientName: 'Rahul Kapoor',
          line1: '42 Linking Road',
          city: 'Mumbai',
          state: 'MH',
          postalCode: '400050',
          country: 'India',
          phone: '9876543210',
        },
      });
    expect(failCheckout.status).toBe(402);
    expect(failCheckout.body.order.status).toBe('PAYMENT_FAILED');
    // Stock restored back to 6
    expect(store.variants.get('11111111-1111-4111-8111-111111111111').stockQuantity).toBe(6);
  });
});
