# ShopPilot AI

**AI-Powered Multi-Tenant E-Commerce Operations Platform**

ShopPilot AI is a production-minded SaaS platform for small and mid-sized online businesses to manage orders, catalog, inventory, customers, payments, shipping, integrations, and AI-assisted operations across strictly isolated tenant workspaces.

## Ecosystem Architecture

- **`apps/ecommerce-store`** (`:3000`) — Customer-facing storefront (default brand: **StyleKart**, plus **UrbanNest** and **GlowCare**) connected to ShopPilot via REST APIs.
- **`apps/saas-dashboard`** (`:3001`) — Multi-tenant business owner & staff operations console with embedded AI Assistant & Human-in-the-Loop approvals.
- **`apps/super-admin`** (`:3002`) — Platform operator console for tenant governance, system health, integration errors, AI execution monitoring, and audit logs.
- **`services/api-server`** (`:4000`) — Node.js / Express / TypeScript REST API enforcing Argon2id auth, tenant isolation, RBAC, transactional checkout/inventory, and outbox event emission.
- **`services/ai-agent`** (`:8000`) — Python / FastAPI / LangGraph operational agent with controlled backend tools and optional Claude API integration (`LOCAL_MOCK` fallback when no API key is set).
- **`services/notification-service`** — BullMQ workers processing domain events, retries, dead-letter tracking, shipments, and notifications.
- **`packages/database`** — PostgreSQL + Prisma schema and multi-tenant seed data (`StyleKart`, `UrbanNest`, `GlowCare`).
- **`packages/shared-types`** — Shared Zod schemas, DTOs, RBAC matrices, and event contracts.
- **`packages/utilities`** — Argon2id hashing, JWT/HMAC helpers, AES-256-GCM encryption, structured errors, and logging.
- **`integrations/`** — Connector-based `payment-mock`, `shipping-mock`, `notification-mock`, and extensible `external-connectors` (WooCommerce, Razorpay, Shiprocket, WhatsApp).

## Documentation

- [System Architecture](docs/architecture/system-architecture.md)
- [Database Schema](docs/database/schema.md)
- [API Endpoints](docs/api/endpoints.md)
- [Event Flows](docs/workflows/event-flows.md)
- [Phased Implementation Plan](docs/phased-plan.md)

## Quick Start (Local Development)

```bash
# 1. Configure environment
cp .env.example .env

# 2. Start PostgreSQL and Redis via Docker
docker compose up -d postgres redis

# 3. Install dependencies & initialize database
npm install
npm run db:generate
npm run db:push
npm run db:seed

# 4. Start backend services (in separate terminals)
npm run dev --workspace=@shoppilot/api-server
npm run dev --workspace=@shoppilot/notification-service

# Start Python AI Agent (from services/ai-agent)
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# 5. Start frontends
npm run dev --workspace=@shoppilot/ecommerce-store
npm run dev --workspace=@shoppilot/saas-dashboard
npm run dev --workspace=@shoppilot/super-admin
```

## Full-Stack Docker Compose Run

```bash
docker compose --profile full up --build
```

## Demo Credentials (Seeded)

- **StyleKart Owner**: `owner@stylekart.in` / `ShopPilot@123`
- **StyleKart Staff**: `staff@stylekart.in` / `ShopPilot@123`
- **StyleKart Viewer**: `viewer@stylekart.in` / `ShopPilot@123`
- **UrbanNest Owner**: `owner@urbannest.in` / `ShopPilot@123`
- **GlowCare Owner**: `owner@glowcare.in` / `ShopPilot@123`
- **Platform Super-Admin**: `superadmin@shoppilot.ai` / `ShopPilot@123`
- **StyleKart Customer**: `rahul.kapoor@example.com` / `ShopPilot@123`

## Running Tests

```bash
npm run typecheck
npm run test
# Python AI Agent tests:
pytest services/ai-agent/tests -v
# End-to-End Playwright test (with full stack running):
npx playwright test
```
