import crypto from 'node:crypto';
import { verifyHmacSignature } from '@shoppilot/utilities';

export interface ChargeRequest {
  tenantId: string;
  orderId: string;
  amountCents: number;
  currency: string;
  idempotencyKey: string;
  simulateOutcome?: 'SUCCEED' | 'FAIL';
  failureReason?: string;
}

export interface ChargeResult {
  provider: string;
  providerPaymentId: string;
  status: 'SUCCEEDED' | 'FAILED';
  failureReason?: string;
  rawPayload: Record<string, unknown>;
}

export interface RefundRequest {
  tenantId: string;
  providerPaymentId: string;
  amountCents: number;
  reason?: string;
}

export interface RefundResult {
  providerRefundId: string;
  status: 'REFUNDED';
  rawPayload: Record<string, unknown>;
}

export interface PaymentConnector {
  readonly provider: string;
  readonly isSimulated: boolean;
  charge(req: ChargeRequest): Promise<ChargeResult>;
  refund(req: RefundRequest): Promise<RefundResult>;
  verifyWebhook(rawBody: string, signature: string, secret: string): boolean;
  healthCheck(): Promise<{ healthy: boolean; message: string }>;
}

export class MockPaymentConnector implements PaymentConnector {
  public readonly provider = 'MOCK_PAY';
  public readonly isSimulated = true;

  async charge(req: ChargeRequest): Promise<ChargeResult> {
    const suffix = crypto.randomBytes(6).toString('hex');
    const providerPaymentId = `pay_mock_${suffix}`;

    if (req.simulateOutcome === 'FAIL') {
      return {
        provider: this.provider,
        providerPaymentId,
        status: 'FAILED',
        failureReason: req.failureReason ?? 'Simulated card authorization declined',
        rawPayload: {
          simulated: true,
          orderId: req.orderId,
          amountCents: req.amountCents,
          currency: req.currency,
          outcome: 'FAILED',
        },
      };
    }

    return {
      provider: this.provider,
      providerPaymentId,
      status: 'SUCCEEDED',
      rawPayload: {
        simulated: true,
        orderId: req.orderId,
        amountCents: req.amountCents,
        currency: req.currency,
        outcome: 'SUCCEEDED',
      },
    };
  }

  async refund(req: RefundRequest): Promise<RefundResult> {
    const providerRefundId = `rfnd_mock_${crypto.randomBytes(6).toString('hex')}`;
    return {
      providerRefundId,
      status: 'REFUNDED',
      rawPayload: {
        simulated: true,
        providerPaymentId: req.providerPaymentId,
        amountCents: req.amountCents,
        reason: req.reason ?? 'Merchant initiated refund',
      },
    };
  }

  verifyWebhook(rawBody: string, signature: string, secret: string): boolean {
    return verifyHmacSignature(rawBody, signature, secret);
  }

  async healthCheck(): Promise<{ healthy: boolean; message: string }> {
    return { healthy: true, message: 'Mock payment gateway operational' };
  }
}
