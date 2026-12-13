import { prisma } from '@shoppilot/database';
import {
  resolveNotificationConnector,
  resolveShippingConnector,
} from '@shoppilot/external-connectors';
import { createLogger } from '@shoppilot/utilities';

const logger = createLogger('notification-service');

export interface EventJobPayload {
  eventLogId: string;
  tenantId: string;
  eventType: string;
  payload: Record<string, unknown>;
}

/**
 * Idempotent domain event processor shared by BullMQ worker and tests.
 * Marks EventLog COMPLETED on success, schedules retry or DEAD_LETTER on failure.
 */
export async function processDomainEventJob(jobData: EventJobPayload): Promise<{ skipped?: boolean }> {
  const eventLog = await prisma.eventLog.findFirst({
    where: { id: jobData.eventLogId, tenantId: jobData.tenantId },
  });

  if (!eventLog) {
    logger.warn('EventLog not found, skipping', { eventLogId: jobData.eventLogId });
    return { skipped: true };
  }

  // Idempotency guard: never process an already completed event twice
  if (eventLog.status === 'COMPLETED') {
    return { skipped: true };
  }

  const nextAttempt = eventLog.attempts + 1;
  await prisma.eventLog.update({
    where: { id: eventLog.id },
    data: { status: 'PROCESSING', attempts: nextAttempt },
  });

  try {
    const payload = (eventLog.payload ?? {}) as Record<string, unknown>;

    switch (eventLog.eventType) {
      case 'order.created':
      case 'payment.succeeded': {
        const orderId = String(payload.orderId ?? '');
        const orderNumber = String(payload.orderNumber ?? '');
        const customerEmail = String(payload.customerEmail ?? '');
        if (eventLog.eventType === 'payment.succeeded' && orderId) {
          // Ensure a shipment exists for confirmed paid orders
          const existingShip = await prisma.shipment.findFirst({
            where: { tenantId: eventLog.tenantId, orderId },
          });
          if (!existingShip) {
            const shipCfg = await prisma.integrationConfig.findFirst({
              where: { tenantId: eventLog.tenantId, type: 'SHIPPING', isEnabled: true },
            });
            const shipConn = resolveShippingConnector(shipCfg?.provider ?? 'MOCK_SHIP');
            const created = await shipConn.createShipment({
              tenantId: eventLog.tenantId,
              orderNumber: orderNumber || orderId.slice(0, 8),
            });
            await prisma.shipment.create({
              data: {
                tenantId: eventLog.tenantId,
                orderId,
                provider: created.provider,
                trackingNumber: created.trackingNumber,
                carrier: created.carrier,
                status: created.status,
                estimatedDeliveryAt: created.estimatedDeliveryAt,
                events: {
                  create: {
                    tenantId: eventLog.tenantId,
                    status: created.initialEvent.status,
                    location: created.initialEvent.location,
                    description: created.initialEvent.description,
                  },
                },
              },
            });
          }
        }

        if (customerEmail) {
          await dispatchNotification(eventLog.tenantId, {
            channel: 'EMAIL',
            recipient: customerEmail,
            template: eventLog.eventType,
            subject:
              eventLog.eventType === 'payment.succeeded'
                ? `Payment confirmed for ${orderNumber}`
                : `Order ${orderNumber} received`,
            body: `Your order ${orderNumber} update (${eventLog.eventType}) has been recorded.`,
            referenceType: 'Order',
            referenceId: orderId,
          });
        }
        break;
      }

      case 'payment.failed': {
        const customerEmail = String(payload.customerEmail ?? '');
        const orderNumber = String(payload.orderNumber ?? '');
        const reason = String(payload.failureReason ?? 'Payment authorization failed');
        if (customerEmail) {
          await dispatchNotification(eventLog.tenantId, {
            channel: 'EMAIL',
            recipient: customerEmail,
            template: 'payment.failed',
            subject: `Action required: Payment failed for ${orderNumber}`,
            body: `Payment for order ${orderNumber} could not be completed (${reason}).`,
            referenceType: 'Order',
            referenceId: String(payload.orderId ?? ''),
          });
        }
        break;
      }

      case 'payment.refunded': {
        const customerEmail = String(payload.customerEmail ?? '');
        const orderNumber = String(payload.orderNumber ?? '');
        if (customerEmail) {
          await dispatchNotification(eventLog.tenantId, {
            channel: 'EMAIL',
            recipient: customerEmail,
            template: 'payment.refunded',
            subject: `Refund processed for ${orderNumber}`,
            body: `A refund has been issued for your order ${orderNumber}.`,
            referenceType: 'Order',
            referenceId: String(payload.orderId ?? ''),
          });
        }
        break;
      }

      case 'inventory.low_stock': {
        const variantId = String(payload.variantId ?? '');
        const threshold = Number(payload.threshold ?? 5);
        const currentStock = Number(payload.currentStock ?? 0);
        if (variantId) {
          const existingAlert = await prisma.inventoryAlert.findFirst({
            where: { tenantId: eventLog.tenantId, variantId, status: 'OPEN' },
          });
          if (!existingAlert) {
            await prisma.inventoryAlert.create({
              data: {
                tenantId: eventLog.tenantId,
                variantId,
                threshold,
                currentStock,
                status: 'OPEN',
                createdByAi: false,
              },
            });
          }
        }
        break;
      }

      case 'order.cancel_requested':
      case 'order.cancelled':
      case 'shipment.created':
      case 'shipment.delayed':
      case 'shipment.delivered': {
        const customerEmail = String(payload.customerEmail ?? '');
        const orderNumber = String(payload.orderNumber ?? '');
        if (customerEmail) {
          await dispatchNotification(eventLog.tenantId, {
            channel: 'EMAIL',
            recipient: customerEmail,
            template: eventLog.eventType,
            subject: `Order ${orderNumber} — ${eventLog.eventType.replace('.', ' ')}`,
            body: `Status update for ${orderNumber}: ${JSON.stringify(payload)}`,
            referenceType: 'Order',
            referenceId: String(payload.orderId ?? ''),
          });
        }
        break;
      }

      default:
        logger.info('No-op handler for domain event', { eventType: eventLog.eventType });
    }

    await prisma.eventLog.update({
      where: { id: eventLog.id },
      data: {
        status: 'COMPLETED',
        lastError: null,
        processedAt: new Date(),
      },
    });

    return { skipped: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isDeadLetter = nextAttempt >= eventLog.maxAttempts;
    await prisma.eventLog.update({
      where: { id: eventLog.id },
      data: {
        status: isDeadLetter ? 'DEAD_LETTER' : 'FAILED',
        lastError: message,
        nextRetryAt: isDeadLetter ? null : new Date(Date.now() + Math.pow(2, nextAttempt) * 1000),
      },
    });
    throw err;
  }
}

async function dispatchNotification(
  tenantId: string,
  input: {
    channel: 'EMAIL' | 'WHATSAPP';
    recipient: string;
    template: string;
    subject?: string;
    body: string;
    referenceType?: string;
    referenceId?: string;
  }
) {
  const cfg = await prisma.integrationConfig.findFirst({
    where: { tenantId, type: 'NOTIFICATION', isEnabled: true },
  });
  const connector = resolveNotificationConnector(cfg?.provider ?? 'MOCK_NOTIF');
  const result = await connector.send({
    tenantId,
    channel: input.channel,
    recipient: input.recipient,
    template: input.template,
    subject: input.subject,
    body: input.body,
  });

  await prisma.notificationLog.create({
    data: {
      tenantId,
      channel: input.channel,
      provider: result.provider,
      recipient: input.recipient,
      template: input.template,
      subject: input.subject ?? null,
      body: input.body,
      status: result.status,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      errorMessage: result.errorMessage ?? null,
      sentAt: result.status === 'SENT' ? new Date() : null,
    },
  });
}
