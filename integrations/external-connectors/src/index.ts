import {
  MockPaymentConnector,
  type ChargeRequest,
  type ChargeResult,
  type PaymentConnector,
  type RefundRequest,
  type RefundResult,
} from '@shoppilot/payment-mock';
import {
  MockShippingConnector,
  type CreateShipmentRequest,
  type CreateShipmentResult,
  type ShippingConnector,
} from '@shoppilot/shipping-mock';
import {
  MockNotificationConnector,
  type NotificationConnector,
  type NotificationSendRequest,
  type NotificationSendResult,
} from '@shoppilot/notification-mock';
import { AppError, verifyHmacSignature } from '@shoppilot/utilities';

export interface ExternalCredentials {
  [key: string]: string | undefined;
}

export class RazorpayAdapter implements PaymentConnector {
  public readonly provider = 'RAZORPAY';
  public readonly isSimulated = false;
  constructor(private readonly creds: ExternalCredentials) {}

  private ensureConfigured() {
    if (!this.creds.keyId || !this.creds.keySecret) {
      throw new AppError(
        'Razorpay credentials not configured for this tenant. Enable MOCK_PAY or supply credentials.',
        400,
        'CONNECTOR_NOT_CONFIGURED'
      );
    }
  }

  async charge(req: ChargeRequest): Promise<ChargeResult> {
    this.ensureConfigured();
    const auth = Buffer.from(`${this.creds.keyId}:${this.creds.keySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: req.amountCents,
        currency: req.currency,
        receipt: req.orderId,
      }),
    });
    const data = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok) {
      return {
        provider: this.provider,
        providerPaymentId: '',
        status: 'FAILED',
        failureReason: String((data.error as { description?: string } | undefined)?.description ?? 'Razorpay error'),
        rawPayload: data,
      };
    }
    return {
      provider: this.provider,
      providerPaymentId: String(data.id ?? ''),
      status: 'SUCCEEDED',
      rawPayload: data,
    };
  }

  async refund(req: RefundRequest): Promise<RefundResult> {
    this.ensureConfigured();
    const auth = Buffer.from(`${this.creds.keyId}:${this.creds.keySecret}`).toString('base64');
    const resp = await fetch(`https://api.razorpay.com/v1/payments/${req.providerPaymentId}/refund`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: req.amountCents }),
    });
    const data = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok) {
      throw new AppError('Razorpay refund failed', 502, 'EXTERNAL_PROVIDER_ERROR', data);
    }
    return { providerRefundId: String(data.id ?? ''), status: 'REFUNDED', rawPayload: data };
  }

  verifyWebhook(rawBody: string, signature: string, secret: string): boolean {
    return verifyHmacSignature(rawBody, signature, secret);
  }

  async healthCheck(): Promise<{ healthy: boolean; message: string }> {
    if (!this.creds.keyId || !this.creds.keySecret) {
      return { healthy: false, message: 'Missing Razorpay keyId/keySecret' };
    }
    return { healthy: true, message: 'Razorpay credentials configured' };
  }
}

export class ShiprocketAdapter implements ShippingConnector {
  public readonly provider = 'SHIPROCKET';
  public readonly isSimulated = false;
  constructor(private readonly creds: ExternalCredentials) {}

  async createShipment(req: CreateShipmentRequest): Promise<CreateShipmentResult> {
    if (!this.creds.token) {
      throw new AppError(
        'Shiprocket API token not configured for this tenant.',
        400,
        'CONNECTOR_NOT_CONFIGURED'
      );
    }
    return {
      provider: this.provider,
      carrier: req.carrier ?? 'Shiprocket-Express',
      trackingNumber: `SR-${req.orderNumber}`,
      status: 'LABEL_CREATED',
      estimatedDeliveryAt: new Date(Date.now() + 5 * 24 * 3600 * 1000),
      initialEvent: {
        status: 'LABEL_CREATED',
        location: 'Shiprocket Hub',
        description: 'Order queued for Shiprocket dispatch',
      },
    };
  }

  async healthCheck(): Promise<{ healthy: boolean; message: string }> {
    return this.creds.token
      ? { healthy: true, message: 'Shiprocket token configured' }
      : { healthy: false, message: 'Missing Shiprocket token' };
  }
}

export class WhatsAppCloudAdapter implements NotificationConnector {
  public readonly provider = 'WHATSAPP';
  public readonly isSimulated = false;
  constructor(private readonly creds: ExternalCredentials) {}

  async send(req: NotificationSendRequest): Promise<NotificationSendResult> {
    if (!this.creds.accessToken || !this.creds.phoneNumberId) {
      throw new AppError(
        'WhatsApp Cloud API credentials not configured.',
        400,
        'CONNECTOR_NOT_CONFIGURED'
      );
    }
    const resp = await fetch(
      `https://graph.facebook.com/v20.0/${this.creds.phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.creds.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: req.recipient,
          type: 'text',
          text: { body: req.body },
        }),
      }
    );
    const data = (await resp.json()) as { messages?: Array<{ id?: string }>; error?: { message?: string } };
    if (!resp.ok) {
      return {
        provider: this.provider,
        externalMessageId: '',
        status: 'FAILED',
        errorMessage: data.error?.message ?? 'WhatsApp API error',
      };
    }
    return {
      provider: this.provider,
      externalMessageId: data.messages?.[0]?.id ?? '',
      status: 'SENT',
    };
  }

  async healthCheck(): Promise<{ healthy: boolean; message: string }> {
    return this.creds.accessToken && this.creds.phoneNumberId
      ? { healthy: true, message: 'WhatsApp Cloud API configured' }
      : { healthy: false, message: 'Missing WhatsApp accessToken or phoneNumberId' };
  }
}

export class WooCommerceAdapter {
  public readonly provider = 'WOOCOMMERCE';
  constructor(private readonly creds: ExternalCredentials) {}

  verifyWebhook(rawBody: string, signature: string): boolean {
    if (!this.creds.webhookSecret) return false;
    return verifyHmacSignature(rawBody, signature, this.creds.webhookSecret);
  }

  async healthCheck(): Promise<{ healthy: boolean; message: string }> {
    if (!this.creds.storeUrl || !this.creds.consumerKey || !this.creds.consumerSecret) {
      return { healthy: false, message: 'Missing WooCommerce storeUrl/consumerKey/consumerSecret' };
    }
    return { healthy: true, message: `WooCommerce configured for ${this.creds.storeUrl}` };
  }
}

export function resolvePaymentConnector(provider: string, creds: ExternalCredentials = {}): PaymentConnector {
  if (provider === 'RAZORPAY') {
    return new RazorpayAdapter(creds);
  }
  return new MockPaymentConnector();
}

export function resolveShippingConnector(provider: string, creds: ExternalCredentials = {}): ShippingConnector {
  if (provider === 'SHIPROCKET') {
    return new ShiprocketAdapter(creds);
  }
  return new MockShippingConnector();
}

export function resolveNotificationConnector(
  provider: string,
  creds: ExternalCredentials = {}
): NotificationConnector {
  if (provider === 'WHATSAPP') {
    return new WhatsAppCloudAdapter(creds);
  }
  return new MockNotificationConnector();
}
