import crypto from 'node:crypto';

export interface NotificationSendRequest {
  tenantId: string;
  channel: 'EMAIL' | 'WHATSAPP';
  recipient: string;
  template: string;
  subject?: string;
  body: string;
}

export interface NotificationSendResult {
  provider: string;
  externalMessageId: string;
  status: 'SENT' | 'FAILED';
  errorMessage?: string;
}

export interface NotificationConnector {
  readonly provider: string;
  readonly isSimulated: boolean;
  send(req: NotificationSendRequest): Promise<NotificationSendResult>;
  healthCheck(): Promise<{ healthy: boolean; message: string }>;
}

export class MockNotificationConnector implements NotificationConnector {
  public readonly provider = 'MOCK_NOTIF';
  public readonly isSimulated = true;

  async send(req: NotificationSendRequest): Promise<NotificationSendResult> {
    if (!req.recipient || req.recipient.trim().length < 3) {
      return {
        provider: this.provider,
        externalMessageId: '',
        status: 'FAILED',
        errorMessage: 'Invalid notification recipient',
      };
    }

    return {
      provider: this.provider,
      externalMessageId: `msg_mock_${crypto.randomBytes(6).toString('hex')}`,
      status: 'SENT',
    };
  }

  async healthCheck(): Promise<{ healthy: boolean; message: string }> {
    return { healthy: true, message: 'Mock email & WhatsApp notifier operational' };
  }
}
