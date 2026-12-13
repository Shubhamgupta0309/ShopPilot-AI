import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@shoppilot/database';
import { NotFoundError, UnauthorizedError, verifyHmacSignature } from '@shoppilot/utilities';
import { env } from '../config/env.js';

export const webhookRouter = Router();

webhookRouter.post('/:tenantSlug/:provider', async (req, res, next) => {
  try {
    const tenantSlug = String(req.params.tenantSlug ?? '');
    const provider = String(req.params.provider ?? '').toUpperCase();

    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new NotFoundError('Tenant storefront not found');
    }

    const rawBody = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});
    const sigHeader = req.headers['x-shoppilot-signature'];
    const signature = typeof sigHeader === 'string' ? sigHeader : '';

    const signatureValid = Boolean(
      signature && verifyHmacSignature(rawBody, signature, env.WEBHOOK_SIGNING_SECRET)
    );

    const payload = (req.body ?? {}) as Record<string, unknown>;
    const eventType = String(payload.eventType ?? 'webhook.received');

    const log = await prisma.webhookEvent.create({
      data: {
        tenantId: tenant.id,
        provider,
        direction: 'INBOUND',
        eventType,
        externalEventId: payload.eventId ? String(payload.eventId) : null,
        signatureValid,
        payload: payload as Prisma.InputJsonValue,
        status: signatureValid ? 'PROCESSED' : 'FAILED',
        errorMessage: signatureValid ? null : 'Invalid webhook HMAC signature',
        processedAt: new Date(),
      },
    });

    if (!signatureValid) {
      throw new UnauthorizedError('Invalid webhook signature');
    }

    res.status(202).json({ received: true, webhookEventId: log.id });
  } catch (err) {
    next(err);
  }
});
