import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@shoppilot/database';
import { NotFoundError, ValidationError } from '@shoppilot/utilities';
import { requireInternalToken } from '../middleware/auth.js';

export const internalAgentRouter = Router();

internalAgentRouter.use(requireInternalToken);

function getTenantId(req: { headers: Record<string, unknown> }): string {
  const tid = req.headers['x-tenant-id'];
  if (typeof tid !== 'string' || !tid.trim()) {
    throw new ValidationError('Missing X-Tenant-Id for internal agent tool');
  }
  return tid.trim();
}

internalAgentRouter.get('/orders/payment-mismatches', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const orders = await prisma.order.findMany({
      where: {
        tenantId,
        OR: [
          { paymentStatus: 'FAILED' },
          { status: 'PAYMENT_FAILED' },
          { payments: { some: { status: 'FAILED' } } },
        ],
      },
      include: {
        customer: { select: { id: true, fullName: true, email: true } },
        payments: {
          select: {
            id: true,
            provider: true,
            status: true,
            amountCents: true,
            failureReason: true,
            createdAt: true,
          },
        },
        items: { select: { productName: true, sku: true, quantity: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.get('/orders/:orderNumber', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const orderNumber = String(req.params.orderNumber).toUpperCase();
    const order = await prisma.order.findFirst({
      where: { tenantId, orderNumber },
      include: {
        customer: { select: { id: true, fullName: true, email: true } },
        items: true,
        payments: {
          select: {
            id: true,
            provider: true,
            providerPaymentId: true,
            status: true,
            amountCents: true,
            refundedCents: true,
            failureReason: true,
          },
        },
        shipments: {
          include: { events: { orderBy: { occurredAt: 'desc' } } },
        },
      },
    });
    if (!order) throw new NotFoundError(`Order ${orderNumber} not found in this workspace`);
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.get('/payments/:orderNumber', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const orderNumber = String(req.params.orderNumber).toUpperCase();
    const order = await prisma.order.findFirst({
      where: { tenantId, orderNumber },
      select: {
        id: true,
        orderNumber: true,
        paymentStatus: true,
        totalCents: true,
        currency: true,
        payments: {
          select: {
            id: true,
            provider: true,
            providerPaymentId: true,
            status: true,
            amountCents: true,
            refundedCents: true,
            failureReason: true,
            createdAt: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundError(`Order ${orderNumber} not found`);
    res.json(order);
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.get('/shipments/:orderNumber', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const orderNumber = String(req.params.orderNumber).toUpperCase();
    const order = await prisma.order.findFirst({
      where: { tenantId, orderNumber },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        shipments: { include: { events: { orderBy: { occurredAt: 'desc' } } } },
      },
    });
    if (!order) throw new NotFoundError(`Order ${orderNumber} not found`);
    res.json(order);
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.get('/inventory', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const lowOnly = req.query.lowOnly === 'true';
    const variants = await prisma.productVariant.findMany({
      where: { tenantId },
      include: { product: { select: { id: true, name: true, status: true } } },
      orderBy: { stockQuantity: 'asc' },
    });
    const filtered = lowOnly
      ? variants.filter((v) => v.stockQuantity <= v.lowStockThreshold)
      : variants;
    res.json({ variants: filtered });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.get('/products/search', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const products = await prisma.product.findMany({
      where: {
        tenantId,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { description: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        variants: {
          select: {
            id: true,
            sku: true,
            size: true,
            color: true,
            priceCents: true,
            stockQuantity: true,
            lowStockThreshold: true,
          },
        },
      },
      take: 20,
    });
    res.json({ products });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.get('/customers/:identifier', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const identifier = String(req.params.identifier).trim();
    const customer = await prisma.customer.findFirst({
      where: {
        tenantId,
        OR: [
          { id: identifier },
          { email: { equals: identifier, mode: 'insensitive' } },
          { fullName: { contains: identifier, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        createdAt: true,
        orders: {
          select: { id: true, orderNumber: true, status: true, paymentStatus: true, totalCents: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });
    if (!customer) throw new NotFoundError('Customer not found');
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.get('/analytics/summary', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const [totalOrders, paidAgg, failedPayments, delayedShipments] = await Promise.all([
      prisma.order.count({ where: { tenantId } }),
      prisma.order.aggregate({ where: { tenantId, paymentStatus: 'PAID' }, _sum: { totalCents: true } }),
      prisma.payment.count({ where: { tenantId, status: 'FAILED' } }),
      prisma.shipment.count({ where: { tenantId, status: 'DELAYED' } }),
    ]);
    res.json({
      totalOrders,
      paidRevenueCents: paidAgg._sum.totalCents ?? 0,
      failedPayments,
      delayedShipments,
    });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.post('/inventory-alerts', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const body = z.object({ variantId: z.string().uuid() }).parse(req.body);
    const variant = await prisma.productVariant.findFirst({
      where: { id: body.variantId, tenantId },
    });
    if (!variant) throw new NotFoundError('Variant not found');

    const existing = await prisma.inventoryAlert.findFirst({
      where: { tenantId, variantId: variant.id, status: 'OPEN' },
    });
    if (existing) {
      res.json({ alert: existing, alreadyOpen: true });
      return;
    }

    const alert = await prisma.inventoryAlert.create({
      data: {
        tenantId,
        variantId: variant.id,
        threshold: variant.lowStockThreshold,
        currentStock: variant.stockQuantity,
        status: 'OPEN',
        createdByAi: true,
      },
    });
    res.status(201).json({ alert });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.post('/support-tickets', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const body = z
      .object({
        orderId: z.string().uuid().optional(),
        customerId: z.string().uuid().optional(),
        subject: z.string().min(3).max(200),
        description: z.string().min(5).max(2000),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
      })
      .parse(req.body);

    const ticket = await prisma.supportTicket.create({
      data: {
        tenantId,
        orderId: body.orderId ?? null,
        customerId: body.customerId ?? null,
        subject: body.subject,
        description: body.description,
        priority: body.priority,
        createdByAi: true,
      },
    });
    res.status(201).json({ ticket });
  } catch (err) {
    next(err);
  }
});

internalAgentRouter.post('/approval-requests', async (req, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const body = z
      .object({
        runId: z.string().uuid(),
        requestedByUserId: z.string().uuid(),
        actionType: z.enum([
          'REFUND_PAYMENT',
          'CANCEL_ORDER',
          'ADJUST_INVENTORY',
          'UPDATE_SHIPMENT',
          'SEND_NOTIFICATION',
        ]),
        targetType: z.string().min(2).max(60),
        targetId: z.string().min(1).max(120),
        payload: z.record(z.unknown()),
        rationale: z.string().min(5).max(1000),
      })
      .parse(req.body);

    const approval = await prisma.aiApprovalRequest.create({
      data: {
        tenantId,
        runId: body.runId,
        requestedByUserId: body.requestedByUserId,
        actionType: body.actionType,
        targetType: body.targetType,
        targetId: body.targetId,
        payload: body.payload as Prisma.InputJsonValue,
        rationale: body.rationale,
        status: 'PENDING',
      },
    });
    res.status(201).json({ approval });
  } catch (err) {
    next(err);
  }
});
