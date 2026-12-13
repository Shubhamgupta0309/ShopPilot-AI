import { Router } from 'express';
import { prisma } from '@shoppilot/database';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  let dbStatus = 'ok';
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbStatus = 'error';
  }

  res.status(dbStatus === 'ok' ? 200 : 503).json({
    service: 'api-server',
    status: dbStatus === 'ok' ? 'healthy' : 'degraded',
    database: dbStatus,
    timestamp: new Date().toISOString(),
  });
});
