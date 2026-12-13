import crypto from 'node:crypto';

export type ShipmentLifecycleStatus =
  | 'LABEL_CREATED'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'DELAYED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface CreateShipmentRequest {
  tenantId: string;
  orderNumber: string;
  carrier?: string;
}

export interface CreateShipmentResult {
  provider: string;
  carrier: string;
  trackingNumber: string;
  status: ShipmentLifecycleStatus;
  estimatedDeliveryAt: Date;
  initialEvent: {
    status: ShipmentLifecycleStatus;
    location: string;
    description: string;
  };
}

export interface ShippingConnector {
  readonly provider: string;
  readonly isSimulated: boolean;
  createShipment(req: CreateShipmentRequest): Promise<CreateShipmentResult>;
  healthCheck(): Promise<{ healthy: boolean; message: string }>;
}

export class MockShippingConnector implements ShippingConnector {
  public readonly provider = 'MOCK_SHIP';
  public readonly isSimulated = true;

  async createShipment(req: CreateShipmentRequest): Promise<CreateShipmentResult> {
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const trackingNumber = `SHIP-${req.orderNumber}-${code}`;
    const carrier = req.carrier ?? 'BlueDart-Sim';
    const estimatedDeliveryAt = new Date(Date.now() + 4 * 24 * 3600 * 1000);

    return {
      provider: this.provider,
      carrier,
      trackingNumber,
      status: 'LABEL_CREATED',
      estimatedDeliveryAt,
      initialEvent: {
        status: 'LABEL_CREATED',
        location: 'Fulfillment Center',
        description: `Shipping label created via ${carrier}`,
      },
    };
  }

  async healthCheck(): Promise<{ healthy: boolean; message: string }> {
    return { healthy: true, message: 'Mock shipping carrier operational' };
  }
}
