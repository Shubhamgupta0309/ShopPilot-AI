FROM node:20-alpine AS base
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/utilities/package.json packages/utilities/
COPY packages/database/package.json packages/database/
COPY integrations/payment-mock/package.json integrations/payment-mock/
COPY integrations/shipping-mock/package.json integrations/shipping-mock/
COPY integrations/notification-mock/package.json integrations/notification-mock/
COPY integrations/external-connectors/package.json integrations/external-connectors/
COPY services/api-server/package.json services/api-server/

RUN npm install --no-audit --no-fund

COPY packages/ packages/
COPY integrations/ integrations/
COPY services/api-server/ services/api-server/

RUN npm run db:generate --workspace=@shoppilot/database && \
    npm run build:packages && \
    npm run build --workspace=@shoppilot/payment-mock && \
    npm run build --workspace=@shoppilot/shipping-mock && \
    npm run build --workspace=@shoppilot/notification-mock && \
    npm run build --workspace=@shoppilot/external-connectors && \
    npm run build --workspace=@shoppilot/api-server

EXPOSE 4000
CMD ["npm", "run", "start", "--workspace=@shoppilot/api-server"]
