import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@shoppilot/database';
import { resolveNotificationConnector, resolvePaymentConnector } from '@shoppilot/external-connectors';
import {
  AI_SENSITIVE_ACTION_PERMISSIONS,
  aiChatRequestSchema,
  hasPermission,
} from '@shoppilot/shared-types';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@shoppilot/utilities';
import { env } from '../config/env.js';
import { requireAuth, requireRole, requireTenantMembership } from '../middleware/auth.js';
import {
  dispatchOutboxEvents,
  recordOutboxEvent,
  type EmittedEventRecord,
} from '../services/eventBus.js';

export const tenantAiRouter = Router();

tenantAiRouter.use(requireAuth, requireTenantMembership);

tenantAiRouter.post('/chat', requireRole('ai:investigate'), async (req, res, next) => {
  try {
    const { tenantId, userId, role, tenantName, currency } = req.tenantContext!;
    const body = aiChatRequestSchema.parse(req.body);
    const conversationId = body.conversationId ?? crypto.randomUUID();
    const startMs = Date.now();

    const run = await prisma.aiAgentRun.create({
      data: {
        tenantId,
        userId,
        conversationId,
        prompt: body.prompt,
        status: 'RUNNING',
      },
    });

    try {
      const agentResp = await fetch(`${env.AI_AGENT_URL}/internal/ai/investigate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Service-Token': env.INTERNAL_SERVICE_TOKEN,
        },
        body: JSON.stringify({
          runId: run.id,
          tenantId,
          tenantName,
          currency,
          userId,
          role,
          conversationId,
          prompt: body.prompt,
        }),
      });

      const data = (await agentResp.json()) as {
        response: string;
        providerMode: 'CLAUDE' | 'LOCAL_MOCK';
        tokensUsed?: number;
        toolExecutions?: Array<{
          toolName: string;
          inputArgs: Record<string, unknown>;
          outputSummary: Record<string, unknown>;
          status: 'SUCCESS' | 'ERROR' | 'BLOCKED_FOR_APPROVAL';
          durationMs: number;
        }>;
        hasPendingApprovals?: boolean;
      };

      if (!agentResp.ok) {
        throw new AppError('AI agent failed to investigate request', 502, 'AI_AGENT_ERROR', data);
      }

      if (data.toolExecutions && data.toolExecutions.length > 0) {
        await prisma.aiToolExecution.createMany({
          data: data.toolExecutions.map((t) => ({
            tenantId,
            runId: run.id,
            toolName: t.toolName,
            inputArgs: t.inputArgs as Prisma.InputJsonValue,
            outputSummary: t.outputSummary as Prisma.InputJsonValue,
            status: t.status,
            durationMs: t.durationMs,
          })),
        });
      }

      const updatedRun = await prisma.aiAgentRun.update({
        where: { id: run.id },
        data: {
          response: data.response,
          providerMode: data.providerMode,
          status: data.hasPendingApprovals ? 'AWAITING_APPROVAL' : 'COMPLETED',
          tokensUsed: data.tokensUsed ?? 0,
          latencyMs: Date.now() - startMs,
          completedAt: new Date(),
        },
        include: {
          toolExecutions: true,
          approvalRequests: true,
        },
      });

      res.json({ run: updatedRun });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI agent unreachable';
      await prisma.aiAgentRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          errorMessage: message,
          latencyMs: Date.now() - startMs,
          completedAt: new Date(),
        },
      });
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

tenantAiRouter.get('/runs', requireRole('ai:investigate'), async (req, res, next) => {
  try {
    const runs = await prisma.aiAgentRun.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      include: {
        toolExecutions: { orderBy: { createdAt: 'asc' } },
        approvalRequests: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({ runs });
  } catch (err) {
    next(err);
  }
});

tenantAiRouter.get('/runs/:runId', requireRole('ai:investigate'), async (req, res, next) => {
  try {
    const run = await prisma.aiAgentRun.findFirst({
      where: { id: String(req.params.runId), tenantId: req.tenantContext!.tenantId },
      include: { toolExecutions: true, approvalRequests: true },
    });
    if (!run) throw new NotFoundError('AI run not found');
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

tenantAiRouter.get('/approvals', requireRole('ai:investigate'), async (req, res, next) => {
  try {
    const approvals = await prisma.aiApprovalRequest.findMany({
      where: { tenantId: req.tenantContext!.tenantId },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 50,
    });
    res.json({ approvals });
  } catch (err) {
    next(err);
  }
});

tenantAiRouter.post('/approvals/:id/approve', async (req, res, next) => {
  try {
    const { tenantId, userId, role } = req.tenantContext!;
    const approval = await prisma.aiApprovalRequest.findFirst({
      where: { id: String(req.params.id), tenantId },
    });
    if (!approval) throw new NotFoundError('Approval request not found');
    if (approval.status !== 'PENDING') {
      throw new ValidationError(`Approval request already ${approval.status}`);
    }

    const neededPermission = AI_SENSITIVE_ACTION_PERMISSIONS[approval.actionType];
    if (!neededPermission || !hasPermission(role, neededPermission)) {
      throw new ForbiddenError(
        `Role ${role} cannot approve ${approval.actionType} (requires ${neededPermission})`
      );
    }

    const payload = (approval.payload ?? {}) as Record<string, unknown>;
    const events: EmittedEventRecord[] = [];
    let executionResult: Record<string, unknown> = {};

    const updated = await prisma.$transaction(async (tx) => {
      if (approval.actionType === 'CANCEL_ORDER') {
        const order = await tx.order.findFirst({
          where: { id: approval.targetId, tenantId },
          include: { items: true, customer: true },
        });
        if (!order) throw new NotFoundError('Target order not found');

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
              reason: `AI-approved cancellation for ${order.orderNumber}`,
              actorUserId: userId,
            },
          });
        }
        await tx.order.update({
          where: { id: order.id },
          data: { status: 'CANCELLED', cancellationReason: String(payload.reason ?? approval.rationale) },
        });
        events.push(
          await recordOutboxEvent(tx, {
            tenantId,
            eventType: 'order.cancelled',
            aggregateType: 'Order',
            aggregateId: order.id,
            payload: { orderId: order.id, orderNumber: order.orderNumber, customerEmail: order.customer.email },
          })
        );
        executionResult = { orderNumber: order.orderNumber, status: 'CANCELLED' };
      } else if (approval.actionType === 'REFUND_PAYMENT') {
        const payment = await tx.payment.findFirst({
          where: { id: approval.targetId, tenantId },
          include: { order: { include: { customer: true } } },
        });
        if (!payment) throw new NotFoundError('Target payment not found');
        const payConn = resolvePaymentConnector(payment.provider);
        const refundRes = await payConn.refund({
          tenantId,
          providerPaymentId: payment.providerPaymentId,
          amountCents: payment.amountCents,
          reason: approval.rationale,
        });
        await tx.payment.update({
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
            payload: { orderId: payment.orderId, orderNumber: payment.order.orderNumber },
          })
        );
        executionResult = { refundId: refundRes.providerRefundId, status: 'REFUNDED' };
      } else if (approval.actionType === 'ADJUST_INVENTORY') {
        const delta = Number(payload.quantityDelta ?? 10);
        const variant = await tx.productVariant.findFirst({
          where: { id: approval.targetId, tenantId },
        });
        if (!variant) throw new NotFoundError('Target variant not found');
        const nextStock = variant.stockQuantity + delta;
        if (nextStock < 0) throw new ValidationError('Adjustment would cause negative stock');
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { stockQuantity: nextStock },
        });
        await tx.inventoryMovement.create({
          data: {
            tenantId,
            variantId: variant.id,
            type: delta > 0 ? 'RESTOCK' : 'ADJUSTMENT',
            quantityDelta: delta,
            previousStock: variant.stockQuantity,
            newStock: nextStock,
            reason: approval.rationale,
            actorUserId: userId,
          },
        });
        executionResult = { sku: variant.sku, previousStock: variant.stockQuantity, newStock: nextStock };
      } else if (approval.actionType === 'SEND_NOTIFICATION') {
        const recipient = String(payload.recipient ?? '');
        const notifConn = resolveNotificationConnector('MOCK_NOTIF');
        const sendRes = await notifConn.send({
          tenantId,
          channel: 'EMAIL',
          recipient,
          template: 'ai.customer_update',
          subject: String(payload.subject ?? 'Order Update from StyleKart'),
          body: String(payload.body ?? approval.rationale),
        });
        await tx.notificationLog.create({
          data: {
            tenantId,
            channel: 'EMAIL',
            provider: sendRes.provider,
            recipient,
            template: 'ai.customer_update',
            subject: String(payload.subject ?? 'Order Update'),
            body: String(payload.body ?? approval.rationale),
            status: sendRes.status,
            referenceType: approval.targetType,
            referenceId: approval.targetId,
            sentAt: new Date(),
          },
        });
        executionResult = { externalMessageId: sendRes.externalMessageId, status: sendRes.status };
      } else if (approval.actionType === 'UPDATE_SHIPMENT') {
        const nextStatus = String(payload.status ?? 'IN_TRANSIT') as never;
        const shipment = await tx.shipment.findFirst({ where: { id: approval.targetId, tenantId } });
        if (!shipment) throw new NotFoundError('Target shipment not found');
        await tx.shipment.update({ where: { id: shipment.id }, data: { status: nextStatus } });
        await tx.shipmentEvent.create({
          data: {
            tenantId,
            shipmentId: shipment.id,
            status: nextStatus,
            location: String(payload.location ?? 'Operations Desk'),
            description: approval.rationale,
          },
        });
        executionResult = { trackingNumber: shipment.trackingNumber, status: nextStatus };
      }

      const appUpdated = await tx.aiApprovalRequest.update({
        where: { id: approval.id },
        data: {
          status: 'EXECUTED',
          reviewedByUserId: userId,
          reviewedAt: new Date(),
          executedAt: new Date(),
          executionResult: executionResult as Prisma.InputJsonValue,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: userId,
          actorType: 'AI_APPROVED',
          action: `AI_ACTION_EXECUTED:${approval.actionType}`,
          resourceType: approval.targetType,
          resourceId: approval.targetId,
          metadata: executionResult as Prisma.InputJsonValue,
        },
      });

      return appUpdated;
    });

    await dispatchOutboxEvents(events);
    res.json({ approval: updated });
  } catch (err) {
    next(err);
  }
});

tenantAiRouter.post('/approvals/:id/reject', async (req, res, next) => {
  try {
    const { tenantId, userId, role } = req.tenantContext!;
    const body = z.object({ note: z.string().max(400).optional() }).parse(req.body ?? {});
    const approval = await prisma.aiApprovalRequest.findFirst({
      where: { id: String(req.params.id), tenantId },
    });
    if (!approval) throw new NotFoundError('Approval request not found');
    if (approval.status !== 'PENDING') {
      throw new ValidationError(`Approval request already ${approval.status}`);
    }

    const neededPermission = AI_SENSITIVE_ACTION_PERMISSIONS[approval.actionType];
    if (!neededPermission || !hasPermission(role, neededPermission)) {
      throw new ForbiddenError(`Role ${role} cannot reject ${approval.actionType}`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const appUpdated = await tx.aiApprovalRequest.update({
        where: { id: approval.id },
        data: {
          status: 'REJECTED',
          reviewedByUserId: userId,
          reviewedAt: new Date(),
          executionResult: { rejectedNote: body.note ?? 'Rejected by operator' },
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: userId,
          actorType: 'USER',
          action: `AI_ACTION_REJECTED:${approval.actionType}`,
          resourceType: approval.targetType,
          resourceId: approval.targetId,
        },
      });
      return appUpdated;
    });

    res.json({ approval: updated });
  } catch (err) {
    next(err);
  }
});
