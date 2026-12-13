FROM node:20-alpine
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/utilities/package.json packages/utilities/
COPY packages/database/package.json packages/database/
COPY integrations/payment-mock/package.json integrations/payment-mock/
COPY integrations/shipping-mock/package.json integrations/shipping-mock/
COPY integrations/notification-mock/package.json integrations/notification-mock/
COPY integrations/external-connectors/package.json integrations/external-connectors/
COPY services/notification-service/package.json services/notification-service/

RUN npm install --no-audit --no-fund

COPY packages/ packages/
COPY integrations/ integrations/
COPY services/notification-service/ services/notification-service/

RUN npm run db:generate --workspace=@shoppilot/database && \
    npm run build:packages && \
    npm run build --workspace=@shoppilot/payment-mock && \
    npm run build --workspace=@shoppilot/shipping-mock && \
    npm run build --workspace=@shoppilot/notification-mock && \
    npm run build --workspace=@shoppilot/external-connectors && \
    npm run build --workspace=@shoppilot/notification-service

CMD ["npm", "run", "start", "--workspace=@shoppilot/notification-service"]
