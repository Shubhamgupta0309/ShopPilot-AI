FROM node:20-alpine
ARG APP_DIR
ARG PORT=3000
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY ${APP_DIR}/package.json ${APP_DIR}/

RUN npm install --no-audit --no-fund

COPY ${APP_DIR}/ ${APP_DIR}/

ENV PORT=${PORT}
RUN npm run build --workspace=${APP_DIR}

EXPOSE ${PORT}
CMD ["sh", "-c", "npm run start --workspace=${APP_DIR}"]
