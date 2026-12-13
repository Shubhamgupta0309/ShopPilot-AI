import { createLogger } from '@shoppilot/utilities';
import { createApp } from './app.js';
import { env } from './config/env.js';

const logger = createLogger('api-server');
const app = createApp();

app.listen(env.API_PORT, () => {
  logger.info(`ShopPilot API server listening on port ${env.API_PORT}`);
});
