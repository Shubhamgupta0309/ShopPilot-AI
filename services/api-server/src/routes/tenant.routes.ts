import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@shoppilot/database';
import {
  resolvePaymentConnector,
  resolveShippingConnector,
} from '@shoppilot/external-connectors';
import {
  createProductSchema,
  inventoryAdjustmentSchema,
  inviteMemberSchema,
  TENANT_ROLES,
} from '@shoppilot/shared-types';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  encryptSecretJson,
  hashPassword,
} from '@shoppilot/utilities';
import { env } from '../config/env.js';
import { requireAuth, requireRole, requireTenantMembership } from '../middleware/auth.js';
import {
  dispatchOutboxEvents,
  recordOutboxEvent,
  type EmittedEventRecord,
} from '../services/eventBus.js';

export const tenantRouter = Router();

tenantRouter.use(requireAuth, requireTenantMembership);

// 1. Overview KPIs
tenantRouter.get('/overview', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;

    const [
      totalOrders,
      pendingOrders,
      completedOrders,
      paidOrdersAgg,
      variants,
      openAlerts,
      pendingApprovals,
      recentOrders,
      recentAudits,
    ] = await Promise.all([
      prisma.order.count({ where: { tenantId } }),
      prisma.order.count({
        where: { tenantId, status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING', 'CANCEL_REQUESTED'] } },
      }),
      prisma.order.count({ where: { tenantId, status: 'DELIVERED' } }),
      prisma.order.aggregate({
        where: { tenantId, paymentStatus: 'PAID' },
        _sum: { totalCents: true },
      }),
      prisma.productVariant.findMany({
        where: { tenantId },
        include: { product: { select: { name: true, status: true } } },
      }),
      prisma.inventoryAlert.count({ where: { tenantId, status: 'OPEN' } }),
      prisma.aiApprovalRequest.count({ where: { tenantId, status: 'PENDING' } }),
      prisma.order.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: { customer: { select: { fullName: true, email: true } } },
      }),
      prisma.auditLog.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);

    const lowStockProducts = variants.filter(
      (v) => v.product.status === 'ACTIVE' && v.stockQuantity <= v.lowStockThreshold
    );

    res.json({
      kpis: {
        totalOrders,
        revenueCents: paidOrdersAgg._sum.totalCents ?? 0,
        pendingOrders,
        completedOrders,
        lowStockCount: lowStockProducts.length,
        openAlerts,
        pendingApprovals,
      },
      lowStockVariants: lowStockProducts.slice(0, 10),
      recentOrders,
      recentActivities: recentAudits,
    });
  } catch (err) {
    next(err);
  }
});

// 2. Order Management
tenantRouter.get('/orders', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const paymentStatus =
      typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus.trim() : '';

    const orders = await prisma.order.findMany({
      where: {
        tenantId,
        ...(status ? { status: status as never } : {}),
        ...(paymentStatus ? { paymentStatus: paymentStatus as never } : {}),
        ...(q
          ? {
              OR: [
                { orderNumber: { contains: q, mode: 'insensitive' } },
                { customer: { fullName: { contains: q, mode: 'insensitive' } } },
                { customer: { email: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: {
        customer: { select: { id: true, fullName: true, email: true, phone: true } },
        items: true,
        payments: { select: { id: true, status: true, provider: true, amountCents: true, failureReason: true } },
        shipments: { select: { id: true, trackingNumber: true, status: true, delayReason: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

tenantRouter.get('/orders/:id', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: { id: String(req.params.id), tenantId: req.tenantContext!.tenantId },
      include: {
        customer: { select: { id: true, fullName: true, email: true, phone: true } },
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

tenantRouter.patch('/orders/:id/status', requireRole('orders:write'), async (req, res, next) => {
  try {
    const { tenantId, userId } = req.tenantContext!;
    const body = z
      .object({
        status: z.enum([
          'CONFIRMED',
          'PROCESSING',
          'SHIPPED',
          'DELIVERED',
          'CANCELLED',
        ]),
      })
      .parse(req.body);

    const existing = await prisma.order.findFirst({
      where: { id: String(req.params.id), tenantId },
    });
    if (!existing) throw new NotFoundError('Order not found');

    const updated = await prisma.$transaction(async (tx) => {
      const ord = await tx.order.update({
        where: { id: existing.id },
        data: { status: body.status },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: userId,
          actorType: 'USER',
          action: 'ORDER_STATUS_UPDATED',
          resourceType: 'Order',
          resourceId: existing.id,
          metadata: { from: existing.status, to: body.status },
        },
      });
      return ord;
    });

    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
});

tenantRouter.post(
  '/orders/:id/cancellation-decision',
  requireRole('orders:write'),
  async (req, res, next) => {
    try {
      const { tenantId, userId } = req.tenantContext!;
      const body = z
        .object({
          decision: z.enum(['APPROVE', 'REJECT']),
          note: z.string().max(400).optional(),
        })
        .parse(req.body);

      const order = await prisma.order.findFirst({
        where: { id: String(req.params.id), tenantId },
        include: { items: true, payments: true, customer: true },
      });
      if (!order) throw new NotFoundError('Order not found');

      const events: EmittedEventRecord[] = [];
      const updated = await prisma.$transaction(async (tx) => {
        if (body.decision === 'REJECT') {
          const ord = await tx.order.update({
            where: { id: order.id },
            data: { status: order.paymentStatus === 'PAID' ? 'CONFIRMED' : 'PENDING_PAYMENT' },
          });
          await tx.auditLog.create({
            data: {
              tenantId,
              actorUserId: userId,
              actorType: 'USER',
              action: 'ORDER_CANCELLATION_REJECTED',
              resourceType: 'Order',
              resourceId: order.id,
              metadata: { note: body.note ?? null },
            },
          });
          return ord;
        }

        // Approve cancellation: restore stock + refund if paid
        for (const item of order.items) {
          const v = await tx.productVariant.update({
            where: { id: item.variantId },
            data: { stockQuantity: { increment: item.quantity } },
          });
          await tx.inventoryMovement.create({
            data: {
              tenantId,
              variantId: item.variantId,
              type: 'RETURN',
              quantityDelta: item.quantity,
              previousStock: v.stockQuantity - item.quantity,
              newStock: v.stockQuantity,
              referenceType: 'Order',
              referenceId: order.id,
              reason: `Stock restored on order cancellation ${order.orderNumber}`,
              actorUserId: userId,
            },
          });
        }

        let nextPayStatus = order.paymentStatus;
        const paidPayment = order.payments.find((p) => p.status === 'SUCCEEDED');
        if (paidPayment) {
          const payConn = resolvePaymentConnector(paidPayment.provider);
          await payConn.refund({
            tenantId,
            providerPaymentId: paidPayment.providerPaymentId,
            amountCents: paidPayment.amountCents,
            reason: body.note ?? 'Order cancelled',
          });
          await tx.payment.update({
            where: { id: paidPayment.id },
            data: { status: 'REFUNDED', refundedCents: paidPayment.amountCents },
          });
          nextPayStatus = 'REFUNDED';
          events.push(
            await recordOutboxEvent(tx, {
              tenantId,
              eventType: 'payment.refunded',
              aggregateType: 'Order',
              aggregateId: order.id,
              payload: {
                orderId: order.id,
                orderNumber: order.orderNumber,
                customerEmail: order.customer.email,
                amountCents: paidPayment.amountCents,
              },
            })
          );
        }

        const ord = await tx.order.update({
          where: { id: order.id },
          data: { status: 'CANCELLED', paymentStatus: nextPayStatus },
        });
        events.push(
          await recordOutboxEvent(tx, {
            tenantId,
            eventType: 'order.cancelled',
            aggregateType: 'Order',
            aggregateId: order.id,
            payload: {
              orderId: order.id,
              orderNumber: order.orderNumber,
              customerEmail: order.customer.email,
            },
          })
        );
        await tx.auditLog.create({
          data: {
            tenantId,
            actorUserId: userId,
            actorType: 'USER',
            action: 'ORDER_CANCELLATION_APPROVED',
            resourceType: 'Order',
            resourceId: order.id,
            metadata: { note: body.note ?? null },
          },
        });
        return ord;
      });

      await dispatchOutboxEvents(events);
      res.json({ order: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 3. Products & Variants
tenantRouter.get('/products', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const products = await prisma.product.findMany({
      where: { tenantId },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: { orderBy: { sku: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ products });
  } catch (err) {
    next(err);
  }
});

tenantRouter.post('/products', requireRole('products:write'), async (req, res, next) => {
  try {
    const { tenantId, userId } = req.tenantContext!;
    const body = createProductSchema.parse(req.body);

    const existingSlug = await prisma.product.findUnique({
      where: { tenantId_slug: { tenantId, slug: body.slug } },
    });
    if (existingSlug) throw new ConflictError('Product slug already exists in this workspace');

    const product = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          tenantId,
          categoryId: body.categoryId ?? null,
          name: body.name,
          slug: body.slug,
          description: body.description,
          imageUrl: body.imageUrl ?? null,
          basePriceCents: body.basePriceCents,
          status: body.status,
          variants: {
            create: body.variants.map((v) => ({
              tenantId,
              sku: v.sku,
              size: v.size ?? null,
              color: v.color ?? null,
              priceCents: v.priceCents,
              stockQuantity: v.stockQuantity,
              lowStockThreshold: v.lowStockThreshold,
            })),
          },
        },
        include: { variants: true },
      });

      for (const v of created.variants) {
        if (v.stockQuantity > 0) {
          await tx.inventoryMovement.create({
            data: {
              tenantId,
              variantId: v.id,
              type: 'RESTOCK',
              quantityDelta: v.stockQuantity,
              previousStock: 0,
              newStock: v.stockQuantity,
              referenceType: 'Product',
              referenceId: created.id,
              reason: 'Initial product stock',
              actorUserId: userId,
            },
          });
        }
      }
      return created;
    });

    res.status(201).json({ product });
  } catch (err) {
    next(err);
  }
});

tenantRouter.patch('/products/:id', requireRole('products:write'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const body = z
      .object({
        name: z.string().min(2).max(160).optional(),
        description: z.string().min(5).max(4000).optional(),
        basePriceCents: z.number().int().positive().optional(),
        status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).optional(),
      })
      .parse(req.body);

    const existing = await prisma.product.findFirst({
      where: { id: String(req.params.id), tenantId },
    });
    if (!existing) throw new NotFoundError('Product not found');

    const product = await prisma.product.update({
      where: { id: existing.id },
      data: body,
      include: { variants: true },
    });
    res.json({ product });
  } catch (err) {
    next(err);
  }
});

tenantRouter.delete('/products/:id', requireRole('products:write'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const existing = await prisma.product.findFirst({
      where: { id: String(req.params.id), tenantId },
    });
    if (!existing) throw new NotFoundError('Product not found');

    const archived = await prisma.product.update({
      where: { id: existing.id },
      data: { status: 'ARCHIVED' },
    });
    res.json({ product: archived });
  } catch (err) {
    next(err);
  }
});

tenantRouter.patch('/variants/:variantId', requireRole('products:write'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const body = z
      .object({
        priceCents: z.number().int().positive().optional(),
        lowStockThreshold: z.number().int().min(0).optional(),
      })
      .parse(req.body);

    const existing = await prisma.productVariant.findFirst({
      where: { id: String(req.params.variantId), tenantId },
    });
    if (!existing) throw new NotFoundError('Variant not found');

    const variant = await prisma.productVariant.update({
      where: { id: existing.id },
      data: body,
    });
    res.json({ variant });
  } catch (err) {
    next(err);
  }
});

// 4. Inventory & Adjustments
tenantRouter.get('/inventory', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const [variants, alerts] = await Promise.all([
      prisma.productVariant.findMany({
        where: { tenantId },
        include: { product: { select: { id: true, name: true, slug: true, status: true } } },
        orderBy: { stockQuantity: 'asc' },
      }),
      prisma.inventoryAlert.findMany({
        where: { tenantId, status: 'OPEN' },
        include: {
          variant: { include: { product: { select: { name: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    res.json({ variants, alerts });
  } catch (err) {
    next(err);
  }
});

tenantRouter.get('/inventory/movements', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const movements = await prisma.inventoryMovement.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      include: {
        variant: { select: { sku: true, size: true, color: true, product: { select: { name: true } } } },
        actorUser: { select: { fullName: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ movements });
  } catch (err) {
    next(err);
  }
});

tenantRouter.post('/inventory/adjustments', requireRole('inventory:write'), async (req, res, next) => {
  try {
    const { tenantId, userId } = req.tenantContext!;
    const body = inventoryAdjustmentSchema.parse(req.body);

    const events: EmittedEventRecord[] = [];
    const result = await prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.findFirst({
        where: { id: body.variantId, tenantId },
      });
      if (!variant) throw new NotFoundError('Variant not found');

      const nextStock = variant.stockQuantity + body.quantityDelta;
      if (nextStock < 0) {
        throw new ValidationError('Adjustment cannot reduce stock below zero');
      }

      const updated = await tx.productVariant.update({
        where: { id: variant.id },
        data: { stockQuantity: nextStock },
      });

      const movement = await tx.inventoryMovement.create({
        data: {
          tenantId,
          variantId: variant.id,
          type: body.type,
          quantityDelta: body.quantityDelta,
          previousStock: variant.stockQuantity,
          newStock: nextStock,
          reason: body.reason,
          actorUserId: userId,
        },
      });

      if (nextStock <= variant.lowStockThreshold) {
        events.push(
          await recordOutboxEvent(tx, {
            tenantId,
            eventType: 'inventory.low_stock',
            aggregateType: 'ProductVariant',
            aggregateId: variant.id,
            payload: {
              variantId: variant.id,
              sku: variant.sku,
              threshold: variant.lowStockThreshold,
              currentStock: nextStock,
            },
          })
        );
      } else {
        await tx.inventoryAlert.updateMany({
          where: { tenantId, variantId: variant.id, status: 'OPEN' },
          data: { status: 'RESOLVED', resolvedAt: new Date() },
        });
      }

      return { variant: updated, movement };
    });

    await dispatchOutboxEvents(events);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 5. Customers
tenantRouter.get('/customers', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const customers = await prisma.customer.findMany({
      where: { tenantId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        createdAt: true,
        orders: { select: { id: true, totalCents: true, paymentStatus: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({
      customers: customers.map((c) => ({
        id: c.id,
        email: c.email,
        fullName: c.fullName,
        phone: c.phone,
        createdAt: c.createdAt,
        orderCount: c.orders.length,
        totalSpentCents: c.orders
          .filter((o) => o.paymentStatus === 'PAID')
          .reduce((s, o) => s + o.totalCents, 0),
      })),
    });
  } catch (err) {
    next(err);
  }
});

tenantRouter.get('/customers/:id', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const customer = await prisma.customer.findFirst({
      where: { id: String(req.params.id), tenantId: req.tenantContext!.tenantId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        createdAt: true,
        addresses: true,
        orders: { include: { items: true }, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!customer) throw new NotFoundError('Customer not found');
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

// 6. Payments & Refunds
tenantRouter.get('/payments', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const payments = await prisma.payment.findMany({
      where: { tenantId, ...(status ? { status: status as never } : {}) },
      include: {
        order: { select: { orderNumber: true, status: true, customer: { select: { fullName: true, email: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ payments });
  } catch (err) {
    next(err);
  }
});

tenantRouter.post('/payments/:id/refund', requireRole('payments:refund'), async (req, res, next) => {
  try {
    const { tenantId, userId } = req.tenantContext!;
    const body = z.object({ reason: z.string().max(300).optional() }).parse(req.body ?? {});

    const payment = await prisma.payment.findFirst({
      where: { id: String(req.params.id), tenantId },
      include: { order: { include: { customer: true } } },
    });
    if (!payment) throw new NotFoundError('Payment record not found');
    if (payment.status !== 'SUCCEEDED') {
      throw new ValidationError(`Cannot refund payment in status ${payment.status}`);
    }

    const connector = resolvePaymentConnector(payment.provider);
    const refundRes = await connector.refund({
      tenantId,
      providerPaymentId: payment.providerPaymentId,
      amountCents: payment.amountCents,
      reason: body.reason,
    });

    const events: EmittedEventRecord[] = [];
    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'REFUNDED', refundedCents: payment.amountCents },
      });
      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: 'REFUNDED' },
      });
      events.push(
        await recordOutboxEvent(tx, {
          tenantId,
          eventType: 'payment.refunded',
          aggregateType: 'Payment',
          aggregateId: payment.id,
          payload: {
            orderId: payment.orderId,
            orderNumber: payment.order.orderNumber,
            customerEmail: payment.order.customer.email,
            refundId: refundRes.providerRefundId,
            amountCents: payment.amountCents,
          },
        })
      );
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: userId,
          actorType: 'USER',
          action: 'PAYMENT_REFUNDED',
          resourceType: 'Payment',
          resourceId: payment.id,
          metadata: { providerRefundId: refundRes.providerRefundId, reason: body.reason ?? null },
        },
      });
      return p;
    });

    await dispatchOutboxEvents(events);
    res.json({ payment: updated, refund: refundRes });
  } catch (err) {
    next(err);
  }
});

// 7. Shipping & Event Simulation
tenantRouter.get('/shipments', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const shipments = await prisma.shipment.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      include: {
        order: { select: { orderNumber: true, status: true, customer: { select: { fullName: true } } } },
        events: { orderBy: { occurredAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ shipments });
  } catch (err) {
    next(err);
  }
});

tenantRouter.post(
  '/orders/:orderId/shipments',
  requireRole('shipments:write'),
  async (req, res, next) => {
    try {
      const tenantId = req.tenantContext!.tenantId;
      const order = await prisma.order.findFirst({
        where: { id: String(req.params.orderId), tenantId },
        include: { customer: true },
      });
      if (!order) throw new NotFoundError('Order not found');

      const shipConn = resolveShippingConnector('MOCK_SHIP');
      const created = await shipConn.createShipment({
        tenantId,
        orderNumber: order.orderNumber,
      });

      const events: EmittedEventRecord[] = [];
      const shipment = await prisma.$transaction(async (tx) => {
        const s = await tx.shipment.create({
          data: {
            tenantId,
            orderId: order.id,
            provider: created.provider,
            trackingNumber: created.trackingNumber,
            carrier: created.carrier,
            status: created.status,
            estimatedDeliveryAt: created.estimatedDeliveryAt,
            events: {
              create: {
                tenantId,
                status: created.initialEvent.status,
                location: created.initialEvent.location,
                description: created.initialEvent.description,
              },
            },
          },
          include: { events: true },
        });
        await tx.order.update({ where: { id: order.id }, data: { status: 'PROCESSING' } });
        events.push(
          await recordOutboxEvent(tx, {
            tenantId,
            eventType: 'shipment.created',
            aggregateType: 'Shipment',
            aggregateId: s.id,
            payload: {
              orderId: order.id,
              orderNumber: order.orderNumber,
              trackingNumber: s.trackingNumber,
              customerEmail: order.customer.email,
            },
          })
        );
        return s;
      });

      await dispatchOutboxEvents(events);
      res.status(201).json({ shipment });
    } catch (err) {
      next(err);
    }
  }
);

tenantRouter.post(
  '/shipments/:id/simulate-event',
  requireRole('shipments:write'),
  async (req, res, next) => {
    try {
      const tenantId = req.tenantContext!.tenantId;
      const body = z
        .object({
          status: z.enum(['PICKED_UP', 'IN_TRANSIT', 'DELAYED', 'OUT_FOR_DELIVERY', 'DELIVERED']),
          location: z.string().min(2).max(120),
          description: z.string().min(3).max(300),
        })
        .parse(req.body);

      const shipment = await prisma.shipment.findFirst({
        where: { id: String(req.params.id), tenantId },
        include: { order: { include: { customer: true } } },
      });
      if (!shipment) throw new NotFoundError('Shipment not found');

      const events: EmittedEventRecord[] = [];
      const updated = await prisma.$transaction(async (tx) => {
        await tx.shipmentEvent.create({
          data: {
            tenantId,
            shipmentId: shipment.id,
            status: body.status,
            location: body.location,
            description: body.description,
          },
        });

        const s = await tx.shipment.update({
          where: { id: shipment.id },
          data: {
            status: body.status,
            delayReason: body.status === 'DELAYED' ? body.description : shipment.delayReason,
            deliveredAt: body.status === 'DELIVERED' ? new Date() : shipment.deliveredAt,
          },
          include: { events: { orderBy: { occurredAt: 'desc' } } },
        });

        if (body.status === 'IN_TRANSIT' || body.status === 'OUT_FOR_DELIVERY') {
          await tx.order.update({ where: { id: shipment.orderId }, data: { status: 'SHIPPED' } });
        } else if (body.status === 'DELIVERED') {
          await tx.order.update({ where: { id: shipment.orderId }, data: { status: 'DELIVERED' } });
          events.push(
            await recordOutboxEvent(tx, {
              tenantId,
              eventType: 'shipment.delivered',
              aggregateType: 'Shipment',
              aggregateId: shipment.id,
              payload: {
                orderId: shipment.orderId,
                orderNumber: shipment.order.orderNumber,
                customerEmail: shipment.order.customer.email,
              },
            })
          );
        } else if (body.status === 'DELAYED') {
          events.push(
            await recordOutboxEvent(tx, {
              tenantId,
              eventType: 'shipment.delayed',
              aggregateType: 'Shipment',
              aggregateId: shipment.id,
              payload: {
                orderId: shipment.orderId,
                orderNumber: shipment.order.orderNumber,
                customerEmail: shipment.order.customer.email,
                reason: body.description,
              },
            })
          );
        }
        return s;
      });

      await dispatchOutboxEvents(events);
      res.json({ shipment: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 8. Analytics
tenantRouter.get('/analytics', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const [orders, orderItems, variants] = await Promise.all([
      prisma.order.findMany({
        where: { tenantId },
        select: { status: true, paymentStatus: true, totalCents: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.orderItem.findMany({
        where: { tenantId, order: { paymentStatus: 'PAID' } },
        select: { productName: true, sku: true, quantity: true, totalCents: true },
      }),
      prisma.productVariant.findMany({
        where: { tenantId },
        select: { stockQuantity: true, lowStockThreshold: true, priceCents: true },
      }),
    ]);

    const dailyMap = new Map<string, { date: string; revenueCents: number; orders: number }>();
    const statusMap = new Map<string, number>();

    for (const o of orders) {
      statusMap.set(o.status, (statusMap.get(o.status) ?? 0) + 1);
      const day = o.createdAt.toISOString().slice(0, 10);
      const entry = dailyMap.get(day) ?? { date: day, revenueCents: 0, orders: 0 };
      entry.orders += 1;
      if (o.paymentStatus === 'PAID') entry.revenueCents += o.totalCents;
      dailyMap.set(day, entry);
    }

    const productSales = new Map<string, { productName: string; units: number; revenueCents: number }>();
    for (const item of orderItems) {
      const cur = productSales.get(item.productName) ?? {
        productName: item.productName,
        units: 0,
        revenueCents: 0,
      };
      cur.units += item.quantity;
      cur.revenueCents += item.totalCents;
      productSales.set(item.productName, cur);
    }

    const inventoryValueCents = variants.reduce(
      (s, v) => s + v.stockQuantity * v.priceCents,
      0
    );

    res.json({
      salesTrends: [...dailyMap.values()],
      bestSellingProducts: [...productSales.values()].sort((a, b) => b.revenueCents - a.revenueCents),
      orderStatusBreakdown: [...statusMap.entries()].map(([status, count]) => ({ status, count })),
      inventoryInsights: {
        totalSkus: variants.length,
        lowStockSkus: variants.filter((v) => v.stockQuantity <= v.lowStockThreshold).length,
        outOfStockSkus: variants.filter((v) => v.stockQuantity === 0).length,
        inventoryValueCents,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 9. Integrations, Webhooks, Events
tenantRouter.get('/integrations', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const configs = await prisma.integrationConfig.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      select: {
        id: true,
        type: true,
        provider: true,
        isEnabled: true,
        isSimulated: true,
        settings: true,
        healthStatus: true,
        lastCheckedAt: true,
        lastError: true,
      },
      orderBy: { type: 'asc' },
    });
    res.json({ integrations: configs });
  } catch (err) {
    next(err);
  }
});

tenantRouter.put(
  '/integrations/:provider',
  requireRole('integrations:write'),
  async (req, res, next) => {
    try {
      const tenantId = req.tenantContext!.tenantId;
      const provider = String(req.params.provider).toUpperCase();
      const body = z
        .object({
          type: z.enum(['PAYMENT', 'SHIPPING', 'NOTIFICATION', 'COMMERCE']),
          isEnabled: z.boolean(),
          isSimulated: z.boolean().default(true),
          settings: z.record(z.unknown()).default({}),
          secrets: z.record(z.string()).optional(),
        })
        .parse(req.body);

      const encryptedSecrets = body.secrets
        ? encryptSecretJson(body.secrets, env.INTEGRATION_ENCRYPTION_KEY)
        : undefined;

      const config = await prisma.integrationConfig.upsert({
        where: { tenantId_type_provider: { tenantId, type: body.type, provider } },
        update: {
          isEnabled: body.isEnabled,
          isSimulated: body.isSimulated,
          settings: body.settings as Prisma.InputJsonValue,
          ...(encryptedSecrets ? { encryptedSecrets } : {}),
          lastCheckedAt: new Date(),
        },
        create: {
          tenantId,
          type: body.type,
          provider,
          isEnabled: body.isEnabled,
          isSimulated: body.isSimulated,
          settings: body.settings as Prisma.InputJsonValue,
          encryptedSecrets: encryptedSecrets ?? null,
          healthStatus: 'HEALTHY',
          lastCheckedAt: new Date(),
        },
        select: {
          id: true,
          type: true,
          provider: true,
          isEnabled: true,
          isSimulated: true,
          settings: true,
          healthStatus: true,
          lastCheckedAt: true,
        },
      });
      res.json({ integration: config });
    } catch (err) {
      next(err);
    }
  }
);

tenantRouter.post(
  '/integrations/:provider/test',
  requireRole('integrations:write'),
  async (req, res, next) => {
    try {
      const tenantId = req.tenantContext!.tenantId;
      const provider = String(req.params.provider).toUpperCase();
      const cfg = await prisma.integrationConfig.findFirst({ where: { tenantId, provider } });
      if (!cfg) throw new NotFoundError('Integration config not found');

      let health = { healthy: true, message: `${provider} healthy` };
      if (cfg.type === 'PAYMENT') health = await resolvePaymentConnector(provider).healthCheck();
      if (cfg.type === 'SHIPPING') health = await resolveShippingConnector(provider).healthCheck();

      await prisma.integrationConfig.update({
        where: { id: cfg.id },
        data: {
          healthStatus: health.healthy ? 'HEALTHY' : 'ERROR',
          lastCheckedAt: new Date(),
          lastError: health.healthy ? null : health.message,
        },
      });

      res.json({ provider, ...health });
    } catch (err) {
      next(err);
    }
  }
);

tenantRouter.get('/webhooks', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const webhooks = await prisma.webhookEvent.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ webhooks });
  } catch (err) {
    next(err);
  }
});

tenantRouter.get('/events', requireRole('workspace:read'), async (req, res, next) => {
  try {
    const events = await prisma.eventLog.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ events });
  } catch (err) {
    next(err);
  }
});

// 10. Team Management
tenantRouter.get('/team', requireRole('team:write'), async (req, res, next) => {
  try {
    const members = await prisma.tenantMembership.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      include: { user: { select: { id: true, email: true, fullName: true, lastLoginAt: true } } },
    });
    res.json({ members });
  } catch (err) {
    next(err);
  }
});

tenantRouter.post('/team/invite', requireRole('team:write'), async (req, res, next) => {
  try {
    const { tenantId } = req.tenantContext!;
    const body = inviteMemberSchema.parse(req.body);
    const email = body.email.toLowerCase();

    const membership = await prisma.$transaction(async (tx) => {
      let user = await tx.user.findUnique({ where: { email } });
      if (!user) {
        const tempPasswordHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
        user = await tx.user.create({
          data: {
            email,
            passwordHash: tempPasswordHash,
            fullName: body.fullName ?? email.split('@')[0] ?? 'Team Member',
          },
        });
      }

      return tx.tenantMembership.upsert({
        where: { tenantId_userId: { tenantId, userId: user.id } },
        update: { role: body.role, status: 'ACTIVE' },
        create: { tenantId, userId: user.id, role: body.role, status: 'ACTIVE' },
        include: { user: { select: { id: true, email: true, fullName: true } } },
      });
    });

    res.status(201).json({ membership });
  } catch (err) {
    next(err);
  }
});

tenantRouter.patch('/team/:membershipId', requireRole('team:write'), async (req, res, next) => {
  try {
    const tenantId = req.tenantContext!.tenantId;
    const body = z
      .object({
        role: z.enum(TENANT_ROLES).optional(),
        status: z.enum(['ACTIVE', 'DISABLED']).optional(),
      })
      .parse(req.body);

    const existing = await prisma.tenantMembership.findFirst({
      where: { id: String(req.params.membershipId), tenantId },
    });
    if (!existing) throw new NotFoundError('Membership not found');

    const updated = await prisma.tenantMembership.update({
      where: { id: existing.id },
      data: body,
    });
    res.json({ membership: updated });
  } catch (err) {
    next(err);
  }
});
