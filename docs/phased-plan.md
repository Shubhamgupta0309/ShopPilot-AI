# ShopPilot AI — Phased Development Plan, Dependencies & Setup

## 1. Phased Implementation Plan

### Phase 1: Monorepo Foundation, Infrastructure & Database Schema (Current)
- Initialize clean monorepo (`apps/`, `services/`, `packages/`, `integrations/`, `infrastructure/`, `docs/`).
- Configure root `package.json` with npm workspaces, TypeScript base config, linting/formatting conventions, `.env.example`, `.gitignore`, and `README.md`.
- Configure `docker-compose.yml` for PostgreSQL 16 and Redis 7 (plus service Dockerfiles for full-stack Docker orchestration).
- Implement `packages/shared-types`, `packages/utilities`, and `packages/database` (full Prisma schema + seed data for `StyleKart`, `UrbanNest`, `GlowCare`).

### Phase 2: Core `api-server`, Auth, Multi-Tenant Isolation & RBAC
- Build Express app (`services/api-server`) with helmet, CORS, rate limiting, Zod request validation, structured error handling, and request logging.
- Implement Argon2id password hashing, JWT access/refresh sessions, `requireAuth`, `requireTenantMembership`, `requireRole`, and `requireSuperAdmin`.
- Write automated integration tests (Vitest + Supertest) proving tenant isolation, RBAC enforcement, and cross-tenant manipulation rejection.

### Phase 3: Connectors, Event Bus (`BullMQ`) & Notification Worker
- Implement `integrations/payment-mock`, `integrations/shipping-mock`, `integrations/notification-mock`, and adapter interfaces in `integrations/external-connectors` (WooCommerce, Razorpay, Shiprocket, WhatsApp Cloud API).
- Implement transactional `EventLog` outbox + `services/notification-service` BullMQ worker with retries, backoff, idempotency, and dead-letter handling.
- Add automated tests for idempotent event handling and retry behavior.

### Phase 4: Storefront Backend & `apps/ecommerce-store` (StyleKart)
- Implement `/api/v1/storefront/:tenantSlug/*` routes (catalog, search/filter, variants, cart, customer auth, addresses, transactional checkout with payment simulation, order tracking, cancellation requests).
- Build `apps/ecommerce-store` in Next.js + Tailwind CSS with modern editorial fashion branding for StyleKart.
- Test full checkout, stock deduction, payment success/failure, and cancellation request flows.

### Phase 5: Business Owner SaaS Dashboard (`apps/saas-dashboard`)
- Implement `/api/v1/tenant/*` endpoints for Overview, Orders, Products/Variants, Inventory/Movements, Customers, Payments/Refunds, Shipments/Simulations, Analytics, Integrations/Webhooks, and Team RBAC.
- Build `apps/saas-dashboard` with clean SaaS UI, workspace switcher, data tables, search/filter, loading/empty/error states, and real-time operational controls.

### Phase 6: AI Operations Agent (`services/ai-agent`) & HITL Approvals
- Build Python FastAPI + LangGraph agent service with `ClaudeLLMProvider` + explicit `LocalDeterministicProvider` fallback when `ANTHROPIC_API_KEY` is not set.
- Wire controlled read/advisory tools + sensitive action proposal workflow (`AiApprovalRequest`) and approval execution in `api-server`.
- Integrate the AI Assistant panel & Approval Queue into `apps/saas-dashboard`.
- Test operational scenarios (`ORD-1024` delay investigation, low-stock detection, failed-payment order mismatch, human approval gate).

### Phase 7: Super-Admin Console (`apps/super-admin`)
- Implement `/api/v1/admin/*` endpoints for tenant provisioning, user/role governance, platform health checks, integration errors, AI run monitoring, and audit logs.
- Build `apps/super-admin` Next.js interface with distinct platform-operator branding.

### Phase 8: End-to-End Verification & Polish
- Run full unit, integration, and Playwright E2E tests covering:
  `Customer visits StyleKart → adds product to cart → completes simulated payment → order created → inventory decreases → dashboard updates → AI investigates order`.
- Verify Docker Compose full-stack startup and finalize documentation.

---

## 2. Technology & Dependency Matrix

| Layer | Technology | Rationale |
|---|---|---|
| Monorepo | npm workspaces | Built into Node 20 / npm 11; zero extra package manager dependencies |
| Frontends | Next.js 15, React 19, TypeScript, Tailwind CSS, Lucide Icons | Clean App Router architecture, SSR/CSR flexibility, consistent design system |
| API Server | Node.js 20, Express 4, TypeScript, Zod, Helmet, express-rate-limit | Mature, transparent middleware pipeline for tenant & RBAC enforcement |
| Auth & Crypto | `argon2`, `jsonwebtoken`, Node `crypto` | Argon2id password hashing + HMAC webhook verification |
| Database | PostgreSQL 16, Prisma ORM | Strong transactional guarantees (`$transaction`), type-safe queries, migrations |
| Queue / Worker | Redis 7, BullMQ | Reliable retries, exponential backoff, delayed jobs, repeatable sweepers |
| AI Service | Python 3.11, FastAPI, LangGraph, `anthropic`, `httpx`, `pydantic` | Stateful multi-step tool execution graph with clean provider abstraction |
| Testing | Vitest, Supertest, Playwright, Pytest | Fast API/unit tests, HTTP isolation tests, and full browser E2E coverage |

---

## 3. Local Setup Requirements

1. **Node.js** `>= 20.x` and **npm** `>= 10.x`
2. **Python** `>= 3.11` (for `services/ai-agent`)
3. **Docker Desktop** (for PostgreSQL 16, Redis 7, and optional full-stack containerized run)
4. **Environment file**: Copy `.env.example` to `.env`.
   - `ANTHROPIC_API_KEY` is **optional**. When omitted, `services/ai-agent` automatically runs in explicitly labeled `LOCAL_MOCK` mode using deterministic LangGraph tool orchestration so the full product remains testable without paid API credits.
