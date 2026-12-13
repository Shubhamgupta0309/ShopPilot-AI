export const DOMAIN_EVENT_TYPES = [
  'order.created',
  'order.cancel_requested',
  'order.cancelled',
  'payment.succeeded',
  'payment.failed',
  'payment.refunded',
  'inventory.low_stock',
  'shipment.created',
  'shipment.delayed',
  'shipment.delivered',
] as const;

export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export interface DomainEventEnvelope<T = Record<string, unknown>> {
  eventLogId: string;
  tenantId: string;
  eventType: DomainEventType;
  idempotencyKey: string;
  aggregateType: string;
  aggregateId: string;
  payload: T;
  occurredAt: string;
}
