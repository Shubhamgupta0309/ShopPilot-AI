import crypto from 'node:crypto';
import { Router } from 'express';
import { prisma, type Prisma } from '@shoppilot/database';
import { resolvePaymentConnector, resolveShippingConnector } from '@shoppilot/external-connectors';
import {
  addToCartSchema,
  cancelOrderRequestSchema,
  checkoutSchema,
  createAddressSchema,
  customerRegisterSchema,
  loginSchema,
  updateCartItemSchema,
} from '@shoppilot/shared-types';
import {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  hashPassword,
  signJwt,
  verifyPassword,
  type CustomerAccessTokenPayload,
} from '@shoppilot/utilities';
import { env } from '../config/env.js';
import {
  optionalCustomerAuth,
  requireCustomerAuth,
  resolveStorefrontTenant,
} from '../middleware/auth.js';
import { dispatchOutboxEvents, recordOutboxEvent, type EmittedEventRecord } from '../services/eventBus.js';

export const storefrontRouter = Router({ mergeParams: true });

storefrontRouter.use(resolveStorefrontTenant);

function issueCustomerToken(customer: { id: string; tenantId: string; email: string }) {
  const payload: CustomerAccessTokenPayload = {
    sub: customer.id,
    tenantId: customer.tenantId,
    email: customer.email,
    type: 'customer_access',
  };
  return signJwt(payload, env.JWT_CUSTOMER_SECRET, '7d');
}

async function resolveOrCreateActiveCart(
  tenantId: string,
  customerId?: string,
  cartToken?: string
) {
  if (customerId) {
    let cart = await prisma.cart.findFirst({
      where: { tenantId, customerId, status: 'ACTIVE' },
      include: { items: { include: { variant: { include: { product: true } } } } },
    });
    if (!cart) {
      cart = await prisma.cart.create({
        data: { tenantId, customerId, status: 'ACTIVE' },
        include: { items: { include: { variant: { include: { product: true } } } } },
      });
    }
    return cart;
  }

  const token = cartToken || crypto.randomUUID();
  let cart = await prisma.cart.findFirst({
    where: { tenantId, sessionToken: token, status: 'ACTIVE' },
    include: { items: { include: { variant: { include: { product: true } } } } },
  });
  if (!cart) {
    cart = await prisma.cart.create({
      data: { tenantId, sessionToken: token, status: 'ACTIVE' },
      include: { items: { include: { variant: { include: { product: true } } } } },
    });
  }
  return cart;
}

storefrontRouter.get('/info', async (req, res, next) => {
  try {
    const tenant = req.resolvedTenant!;
    const categories = await prisma.category.findMany({
      where: { tenantId: tenant.id },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true, description: true },
    });
    res.json({ store: tenant, categories });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.get('/products', async (req, res, next) => {
  try {
    const tenant = req.resolvedTenant!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const categorySlug = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const inStockOnly = req.query.inStock === 'true';

    const products = await prisma.product.findMany({
      where: {
        tenantId: tenant.id,
        status: 'ACTIVE',
        ...(categorySlug ? { category: { slug: categorySlug, tenantId: tenant.id } } : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { description: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(inStockOnly ? { variants: { some: { stockQuantity: { gt: 0 } } } } : {}),
      },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: {
          orderBy: { priceCents: 'asc' },
          select: {
            id: true,
            sku: true,
            size: true,
            color: true,
            priceCents: true,
            stockQuantity: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ products });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.get('/products/:slug', async (req, res, next) => {
  try {
    const tenant = req.resolvedTenant!;
    const product = await prisma.product.findFirst({
      where: { tenantId: tenant.id, slug: String(req.params.slug), status: 'ACTIVE' },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: {
          orderBy: { priceCents: 'asc' },
          select: {
            id: true,
            sku: true,
            size: true,
            color: true,
            priceCents: true,
            stockQuantity: true,
          },
        },
      },
    });
    if (!product) {
      throw new NotFoundError('Product not found');
    }
    res.json({ product });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.post('/customers/register', async (req, res, next) => {
  try {
    const tenant = req.resolvedTenant!;
    const body = customerRegisterSchema.parse(req.body);
    const email = body.email.toLowerCase();

    const existing = await prisma.customer.findUnique({
      where: { tenantId_email: { tenantId: tenant.id, email } },
    });
    if (existing) {
      throw new ConflictError('Customer email already registered in this store');
    }

    const passwordHash = await hashPassword(body.password);
    const customer = await prisma.customer.create({
      data: {
        tenantId: tenant.id,
        email,
        passwordHash,
        fullName: body.fullName,
        phone: body.phone ?? null,
      },
      select: { id: true, tenantId: true, email: true, fullName: true, phone: true },
    });

    const guestToken = req.headers['x-cart-token'];
    if (typeof guestToken === 'string' && guestToken) {
      await mergeGuestCart(tenant.id, customer.id, guestToken);
    }

    const accessToken = issueCustomerToken(customer);
    res.status(201).json({ customer, accessToken });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.post('/customers/login', async (req, res, next) => {
  try {
    const tenant = req.resolvedTenant!;
    const body = loginSchema.parse(req.body);
    const email = body.email.toLowerCase();

    const customer = await prisma.customer.findUnique({
      where: { tenantId_email: { tenantId: tenant.id, email } },
    });
    if (!customer || !customer.isActive || !(await verifyPassword(customer.passwordHash, body.password))) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const guestToken = req.headers['x-cart-token'];
    if (typeof guestToken === 'string' && guestToken) {
      await mergeGuestCart(tenant.id, customer.id, guestToken);
    }

    const accessToken = issueCustomerToken(customer);
    res.json({
      customer: {
        id: customer.id,
        tenantId: customer.tenantId,
        email: customer.email,
        fullName: customer.fullName,
        phone: customer.phone,
      },
      accessToken,
    });
  } catch (err) {
    next(err);
  }
});

async function mergeGuestCart(tenantId: string, customerId: string, guestToken: string) {
  const guestCart = await prisma.cart.findFirst({
    where: { tenantId, sessionToken: guestToken, status: 'ACTIVE' },
    include: { items: true },
  });
  if (!guestCart || guestCart.items.length === 0) return;

  const customerCart = await resolveOrCreateActiveCart(tenantId, customerId);
  for (const item of guestCart.items) {
    const existingItem = customerCart.items.find((i) => i.variantId === item.variantId);
    if (existingItem) {
      await prisma.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: existingItem.quantity + item.quantity },
      });
    } else {
      await prisma.cartItem.create({
        data: {
          tenantId,
          cartId: customerCart.id,
          variantId: item.variantId,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
        },
      });
    }
  }
  await prisma.cart.update({ where: { id: guestCart.id }, data: { status: 'CONVERTED' } });
}

storefrontRouter.get('/customers/me', requireCustomerAuth, async (req, res) => {
  res.json({ customer: req.customerAuth });
});

storefrontRouter.get('/addresses', requireCustomerAuth, async (req, res, next) => {
  try {
    const addresses = await prisma.customerAddress.findMany({
      where: { tenantId: req.resolvedTenant!.id, customerId: req.customerAuth!.customerId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    res.json({ addresses });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.post('/addresses', requireCustomerAuth, async (req, res, next) => {
  try {
    const body = createAddressSchema.parse(req.body);
    const tenantId = req.resolvedTenant!.id;
    const customerId = req.customerAuth!.customerId;

    const address = await prisma.$transaction(async (tx) => {
      if (body.isDefault) {
        await tx.customerAddress.updateMany({
          where: { tenantId, customerId },
          data: { isDefault: false },
        });
      }
      return tx.customerAddress.create({
        data: {
          tenantId,
          customerId,
          label: body.label,
          recipientName: body.recipientName,
          line1: body.line1,
          line2: body.line2 ?? null,
          city: body.city,
          state: body.state,
          postalCode: body.postalCode,
          country: body.country,
          phone: body.phone,
          isDefault: Boolean(body.isDefault),
        },
      });
    });
    res.status(201).json({ address });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.delete('/addresses/:id', requireCustomerAuth, async (req, res, next) => {
  try {
    const deleted = await prisma.customerAddress.deleteMany({
      where: {
        id: String(req.params.id),
        tenantId: req.resolvedTenant!.id,
        customerId: req.customerAuth!.customerId,
      },
    });
    if (deleted.count === 0) throw new NotFoundError('Address not found');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.get('/cart', optionalCustomerAuth, async (req, res, next) => {
  try {
    const tenantId = req.resolvedTenant!.id;
    const cartToken = typeof req.headers['x-cart-token'] === 'string' ? req.headers['x-cart-token'] : undefined;
    const cart = await resolveOrCreateActiveCart(tenantId, req.customerAuth?.customerId, cartToken);
    const subtotalCents = cart.items.reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0);
    res.json({ cart: { ...cart, subtotalCents } });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.post('/cart/items', optionalCustomerAuth, async (req, res, next) => {
  try {
    const tenantId = req.resolvedTenant!.id;
    const body = addToCartSchema.parse(req.body);
    const cartToken = typeof req.headers['x-cart-token'] === 'string' ? req.headers['x-cart-token'] : undefined;

    const variant = await prisma.productVariant.findFirst({
      where: { id: body.variantId, tenantId, product: { status: 'ACTIVE' } },
      include: { product: true },
    });
    if (!variant) {
      throw new NotFoundError('Product variant not found');
    }
    if (variant.stockQuantity < body.quantity) {
      throw new ValidationError(`Only ${variant.stockQuantity} units available in stock`);
    }

    const cart = await resolveOrCreateActiveCart(tenantId, req.customerAuth?.customerId, cartToken);
    const existing = cart.items.find((i) => i.variantId === variant.id);
    if (existing) {
      const nextQty = existing.quantity + body.quantity;
      if (variant.stockQuantity < nextQty) {
        throw new ValidationError(`Only ${variant.stockQuantity} units available in stock`);
      }
      await prisma.cartItem.update({
        where: { id: existing.id },
        data: { quantity: nextQty, unitPriceCents: variant.priceCents },
      });
    } else {
      await prisma.cartItem.create({
        data: {
          tenantId,
          cartId: cart.id,
          variantId: variant.id,
          quantity: body.quantity,
          unitPriceCents: variant.priceCents,
        },
      });
    }

    const updated = await resolveOrCreateActiveCart(
      tenantId,
      req.customerAuth?.customerId,
      cart.sessionToken ?? cartToken
    );
    const subtotalCents = updated.items.reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0);
    res.status(201).json({ cart: { ...updated, subtotalCents } });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.patch('/cart/items/:itemId', optionalCustomerAuth, async (req, res, next) => {
  try {
    const tenantId = req.resolvedTenant!.id;
    const body = updateCartItemSchema.parse(req.body);
    const cartToken = typeof req.headers['x-cart-token'] === 'string' ? req.headers['x-cart-token'] : undefined;
    const cart = await resolveOrCreateActiveCart(tenantId, req.customerAuth?.customerId, cartToken);

    const item = cart.items.find((i) => i.id === String(req.params.itemId));
    if (!item) throw new NotFoundError('Cart item not found');
    if (item.variant.stockQuantity < body.quantity) {
      throw new ValidationError(`Only ${item.variant.stockQuantity} units available`);
    }

    await prisma.cartItem.update({
      where: { id: item.id },
      data: { quantity: body.quantity },
    });

    const updated = await resolveOrCreateActiveCart(
      tenantId,
      req.customerAuth?.customerId,
      cart.sessionToken ?? cartToken
    );
    const subtotalCents = updated.items.reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0);
    res.json({ cart: { ...updated, subtotalCents } });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.delete('/cart/items/:itemId', optionalCustomerAuth, async (req, res, next) => {
  try {
    const tenantId = req.resolvedTenant!.id;
    const cartToken = typeof req.headers['x-cart-token'] === 'string' ? req.headers['x-cart-token'] : undefined;
    const cart = await resolveOrCreateActiveCart(tenantId, req.customerAuth?.customerId, cartToken);

    await prisma.cartItem.deleteMany({
      where: { id: String(req.params.itemId), cartId: cart.id, tenantId },
    });

    const updated = await resolveOrCreateActiveCart(
      tenantId,
      req.customerAuth?.customerId,
      cart.sessionToken ?? cartToken
    );
    const subtotalCents = updated.items.reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0);
    res.json({ cart: { ...updated, subtotalCents } });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.post('/checkout', requireCustomerAuth, async (req, res, next) => {
  try {
    const tenant = req.resolvedTenant!;
    const customer = req.customerAuth!;
    const body = checkoutSchema.parse(req.body);
    const idempotencyKey =
      typeof req.headers['idempotency-key'] === 'string' && req.headers['idempotency-key'].trim()
        ? req.headers['idempotency-key'].trim()
        : crypto.randomUUID();

    // Idempotent replay check
    const existingOrder = await prisma.order.findUnique({
      where: { tenantId_idempotencyKey: { tenantId: tenant.id, idempotencyKey } },
      include: { items: true, payments: true, shipments: { include: { events: true } } },
    });
    if (existingOrder) {
      res.json({ order: existingOrder, idempotentReplay: true });
      return;
    }

    // Resolve shipping address
    let shippingAddress: Record<string, unknown> | undefined = body.shippingAddress as
      | Record<string, unknown>
      | undefined;
    if (!shippingAddress && body.addressId) {
      const addr = await prisma.customerAddress.findFirst({
        where: { id: body.addressId, tenantId: tenant.id, customerId: customer.customerId },
      });
      if (!addr) throw new NotFoundError('Shipping address not found');
      shippingAddress = {
        recipientName: addr.recipientName,
        line1: addr.line1,
        line2: addr.line2,
        city: addr.city,
        state: addr.state,
        postalCode: addr.postalCode,
        country: addr.country,
        phone: addr.phone,
      };
    }
    if (!shippingAddress) {
      throw new ValidationError('Provide addressId or shippingAddress for checkout');
    }

    const paymentCfg = await prisma.integrationConfig.findFirst({
      where: { tenantId: tenant.id, type: 'PAYMENT', isEnabled: true },
    });
    const shippingCfg = await prisma.integrationConfig.findFirst({
      where: { tenantId: tenant.id, type: 'SHIPPING', isEnabled: true },
    });
    const payConnector = resolvePaymentConnector(paymentCfg?.provider ?? 'MOCK_PAY');
    const shipConnector = resolveShippingConnector(shippingCfg?.provider ?? 'MOCK_SHIP');

    const emittedEvents: EmittedEventRecord[] = [];

    const orderResult = await prisma.$transaction(async (tx) => {
      const cart = await tx.cart.findFirst({
        where: { tenantId: tenant.id, customerId: customer.customerId, status: 'ACTIVE' },
        include: { items: { include: { variant: { include: { product: true } } } } },
      });
      if (!cart || cart.items.length === 0) {
        throw new ValidationError('Your shopping cart is empty');
      }

      let subtotalCents = 0;
      const deductedItems: Array<{
        variantId: string;
        productId: string;
        productName: string;
        variantLabel: string;
        sku: string;
        quantity: number;
        unitPriceCents: number;
        previousStock: number;
        newStock: number;
        lowStockThreshold: number;
      }> = [];

      // Atomic stock check & decrement
      for (const item of cart.items) {
        const updatedCount = await tx.productVariant.updateMany({
          where: {
            id: item.variantId,
            tenantId: tenant.id,
            stockQuantity: { gte: item.quantity },
          },
          data: {
            stockQuantity: { decrement: item.quantity },
          },
        });

        if (updatedCount.count === 0) {
          throw new ConflictError(`Insufficient stock for ${item.variant.product.name} (${item.variant.sku})`);
        }

        const updatedVariant = await tx.productVariant.findUniqueOrThrow({
          where: { id: item.variantId },
        });
        const previousStock = updatedVariant.stockQuantity + item.quantity;
        const unitPrice = updatedVariant.priceCents;
        subtotalCents += unitPrice * item.quantity;

        const labelParts = [item.variant.size, item.variant.color].filter(Boolean);
        deductedItems.push({
          variantId: updatedVariant.id,
          productId: item.variant.productId,
          productName: item.variant.product.name,
          variantLabel: labelParts.join(' / ') || 'Standard',
          sku: updatedVariant.sku,
          quantity: item.quantity,
          unitPriceCents: unitPrice,
          previousStock,
          newStock: updatedVariant.stockQuantity,
          lowStockThreshold: updatedVariant.lowStockThreshold,
        });
      }

      const shippingCents = subtotalCents >= 199900 ? 0 : 9900;
      const totalCents = subtotalCents + shippingCents;
      const orderCount = await tx.order.count({ where: { tenantId: tenant.id } });
      const orderNumber = `ORD-${1026 + orderCount}`;

      const order = await tx.order.create({
        data: {
          tenantId: tenant.id,
          orderNumber,
          customerId: customer.customerId,
          status: 'PENDING_PAYMENT',
          paymentStatus: 'PENDING',
          subtotalCents,
          shippingCents,
          taxCents: 0,
          totalCents,
          currency: tenant.currency,
          shippingAddress: shippingAddress as Prisma.InputJsonValue,
          idempotencyKey,
          notes: body.notes ?? null,
          items: {
            create: deductedItems.map((d) => ({
              tenantId: tenant.id,
              productId: d.productId,
              variantId: d.variantId,
              productName: d.productName,
              variantLabel: d.variantLabel,
              sku: d.sku,
              quantity: d.quantity,
              unitPriceCents: d.unitPriceCents,
              totalCents: d.unitPriceCents * d.quantity,
            })),
          },
        },
      });

      for (const d of deductedItems) {
        await tx.inventoryMovement.create({
          data: {
            tenantId: tenant.id,
            variantId: d.variantId,
            type: 'SALE',
            quantityDelta: -d.quantity,
            previousStock: d.previousStock,
            newStock: d.newStock,
            referenceType: 'Order',
            referenceId: order.id,
            reason: `Checkout sale for ${orderNumber}`,
          },
        });
      }

      const charge = await payConnector.charge({
        tenantId: tenant.id,
        orderId: order.id,
        amountCents: totalCents,
        currency: tenant.currency,
        idempotencyKey,
        simulateOutcome: body.simulatePaymentOutcome,
        failureReason: body.failureReason,
      });

      await tx.payment.create({
        data: {
          tenantId: tenant.id,
          orderId: order.id,
          provider: charge.provider,
          providerPaymentId: charge.providerPaymentId,
          status: charge.status,
          amountCents: totalCents,
          currency: tenant.currency,
          failureReason: charge.failureReason ?? null,
          idempotencyKey: `pay-${idempotencyKey}`,
          rawPayload: charge.rawPayload as Prisma.InputJsonValue,
        },
      });

      if (charge.status === 'SUCCEEDED') {
        await tx.order.update({
          where: { id: order.id },
          data: { status: 'CONFIRMED', paymentStatus: 'PAID' },
        });

        await tx.cart.update({
          where: { id: cart.id },
          data: { status: 'CONVERTED' },
        });

        const shipCreated = await shipConnector.createShipment({
          tenantId: tenant.id,
          orderNumber,
        });
        await tx.shipment.create({
          data: {
            tenantId: tenant.id,
            orderId: order.id,
            provider: shipCreated.provider,
            trackingNumber: shipCreated.trackingNumber,
            carrier: shipCreated.carrier,
            status: shipCreated.status,
            estimatedDeliveryAt: shipCreated.estimatedDeliveryAt,
            events: {
              create: {
                tenantId: tenant.id,
                status: shipCreated.initialEvent.status,
                location: shipCreated.initialEvent.location,
                description: shipCreated.initialEvent.description,
              },
            },
          },
        });

        emittedEvents.push(
          await recordOutboxEvent(tx, {
            tenantId: tenant.id,
            eventType: 'order.created',
            aggregateType: 'Order',
            aggregateId: order.id,
            payload: {
              orderId: order.id,
              orderNumber,
              customerEmail: customer.email,
              totalCents,
            },
          })
        );
        emittedEvents.push(
          await recordOutboxEvent(tx, {
            tenantId: tenant.id,
            eventType: 'payment.succeeded',
            aggregateType: 'Order',
            aggregateId: order.id,
            payload: {
              orderId: order.id,
              orderNumber,
              customerEmail: customer.email,
              amountCents: totalCents,
            },
          })
        );

        for (const d of deductedItems) {
          if (d.newStock <= d.lowStockThreshold) {
            await tx.inventoryAlert.create({
              data: {
                tenantId: tenant.id,
                variantId: d.variantId,
                threshold: d.lowStockThreshold,
                currentStock: d.newStock,
                status: 'OPEN',
              },
            });
            emittedEvents.push(
              await recordOutboxEvent(tx, {
                tenantId: tenant.id,
                eventType: 'inventory.low_stock',
                aggregateType: 'ProductVariant',
                aggregateId: d.variantId,
                payload: {
                  variantId: d.variantId,
                  sku: d.sku,
                  threshold: d.lowStockThreshold,
                  currentStock: d.newStock,
                },
              })
            );
          }
        }
      } else {
        // Payment failed: mark order PAYMENT_FAILED and restore reserved stock
        await tx.order.update({
          where: { id: order.id },
          data: { status: 'PAYMENT_FAILED', paymentStatus: 'FAILED' },
        });

        for (const d of deductedItems) {
          await tx.productVariant.update({
            where: { id: d.variantId },
            data: { stockQuantity: { increment: d.quantity } },
          });
          await tx.inventoryMovement.create({
            data: {
              tenantId: tenant.id,
              variantId: d.variantId,
              type: 'RELEASE',
              quantityDelta: d.quantity,
              previousStock: d.newStock,
              newStock: d.previousStock,
              referenceType: 'Order',
              referenceId: order.id,
              reason: `Stock released after payment failure for ${orderNumber}`,
            },
          });
        }

        emittedEvents.push(
          await recordOutboxEvent(tx, {
            tenantId: tenant.id,
            eventType: 'payment.failed',
            aggregateType: 'Order',
            aggregateId: order.id,
            payload: {
              orderId: order.id,
              orderNumber,
              customerEmail: customer.email,
              failureReason: charge.failureReason,
            },
          })
        );
      }

      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true, payments: true, shipments: { include: { events: true } } },
      });
    });

    await dispatchOutboxEvents(emittedEvents);

    res.status(orderResult.paymentStatus === 'PAID' ? 201 : 402).json({
      order: orderResult,
      paymentStatus: orderResult.paymentStatus,
    });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.get('/orders', requireCustomerAuth, async (req, res, next) => {
  try {
    const orders = await prisma.order.findMany({
      where: { tenantId: req.resolvedTenant!.id, customerId: req.customerAuth!.customerId },
      include: {
        items: true,
        payments: { select: { id: true, status: true, provider: true, amountCents: true, failureReason: true } },
        shipments: { select: { id: true, trackingNumber: true, carrier: true, status: true, estimatedDeliveryAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.get('/orders/:orderNumber', requireCustomerAuth, async (req, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: {
        tenantId: req.resolvedTenant!.id,
        customerId: req.customerAuth!.customerId,
        orderNumber: String(req.params.orderNumber),
      },
      include: {
        items: true,
        payments: true,
        shipments: { include: { events: { orderBy: { occurredAt: 'desc' } } } },
      },
    });
    if (!order) throw new NotFoundError('Order not found');
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

storefrontRouter.post(
  '/orders/:orderNumber/cancel-request',
  requireCustomerAuth,
  async (req, res, next) => {
    try {
      const tenantId = req.resolvedTenant!.id;
      const body = cancelOrderRequestSchema.parse(req.body);

      const order = await prisma.order.findFirst({
        where: {
          tenantId,
          customerId: req.customerAuth!.customerId,
          orderNumber: String(req.params.orderNumber),
        },
      });
      if (!order) throw new NotFoundError('Order not found');
      if (['DELIVERED', 'CANCELLED', 'CANCEL_REQUESTED'].includes(order.status)) {
        throw new ValidationError(`Order in status ${order.status} cannot be requested for cancellation`);
      }

      const events: EmittedEventRecord[] = [];
      const updated = await prisma.$transaction(async (tx) => {
        const ord = await tx.order.update({
          where: { id: order.id },
          data: { status: 'CANCEL_REQUESTED', cancellationReason: body.reason },
        });
        events.push(
          await recordOutboxEvent(tx, {
            tenantId,
            eventType: 'order.cancel_requested',
            aggregateType: 'Order',
            aggregateId: order.id,
            payload: {
              orderId: order.id,
              orderNumber: order.orderNumber,
              customerEmail: req.customerAuth!.email,
              reason: body.reason,
            },
          })
        );
        return ord;
      });

      await dispatchOutboxEvents(events);
      res.json({ order: updated });
    } catch (err) {
      next(err);
    }
  }
);
