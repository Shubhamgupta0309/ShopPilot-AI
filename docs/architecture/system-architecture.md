# ShopPilot AI — System Architecture & Engineering Design

## 1. Executive Summary

ShopPilot AI is a multi-tenant, AI-powered e-commerce operations platform built for small and mid-sized online businesses. It unifies three web surfaces, three backend/worker services, a shared PostgreSQL + Redis data backbone, a connector-based integration layer, and a tool-calling LangGraph AI operations agent with mandatory human-in-the-loop (HITL) approvals.

To eliminate external SaaS dependencies during development, testing, and portfolio demonstration, the ecosystem includes **StyleKart** (plus seeded tenants **UrbanNest** and **GlowCare**) as a real, transactional customer-facing storefront backed by the exact same multi-tenant REST APIs, event bus, and integration connectors that future external platforms (WooCommerce, Razorpay, Shiprocket, WhatsApp Cloud API) plug into.

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Frontend Applications (Next.js / React / TS / Tailwind)"]
        Store["apps/ecommerce-store<br/>StyleKart Storefront (:3000)"]
        Dash["apps/saas-dashboard<br/>Business Owner Dashboard (:3001)"]
        Admin["apps/super-admin<br/>Platform Super-Admin (:3002)"]
    end

    subgraph CoreServices["Core Services"]
        API["services/api-server<br/>Node.js + Express + TS (:4000)"]
        AI["services/ai-agent<br/>Python + FastAPI + LangGraph (:8000)"]
        Worker["services/notification-service<br/>BullMQ Workers & Event Consumers"]
    end

    subgraph Data["Data & Messaging"]
        PG[("PostgreSQL 16<br/>Prisma ORM")]
        Redis[("Redis 7<br/>BullMQ + Rate Limits + Cache")]
    end

    subgraph Integrations["Connector Layer (integrations/)"]
        PayMock["payment-mock"]
        ShipMock["shipping-mock"]
        NotifMock["notification-mock"]
        Ext["external-connectors<br/>WooCommerce / Razorpay / Shiprocket / WhatsApp"]
    end

    Store -->|"REST + Cookies/JWT"| API
    Dash -->|"REST + Cookies/JWT + X-Tenant-Id"| API
    Admin -->|"REST + SuperAdmin JWT"| API

    API -->|"Prisma"| PG
    API -->|"Enqueue Jobs / Rate Limit"| Redis
    API -->|"Internal Service Token + Scoped Context"| AI
    API -->|"Connector Interface"| Integrations

    AI -->|"Authorized Internal Read/Action APIs"| API
    AI -->|"Anthropic Claude API / Local Mock Provider"| LLM["Claude API (Optional)"]

    Redis -->|"BullMQ Jobs"| Worker
    Worker -->|"Prisma"| PG
    Worker -->|"Connector Interface"| Integrations
```

---

## 3. Application & Service Boundaries

### 3.1 Frontend Applications (`apps/`)
Each frontend is an independent Next.js (App Router, TypeScript, Tailwind CSS) application sharing UI conventions and typed contracts from `packages/shared-types`:

1. **`apps/ecommerce-store` (Port 3000)**
   - **Audience**: End shoppers (default demo store: **StyleKart**, resolved via tenant slug/domain `/store/stylekart` or configured `DEFAULT_TENANT_SLUG=stylekart`).
   - **Responsibilities**: Product catalog, search/filter, variant selection (size/color), server-backed shopping cart, customer registration/login, address book, checkout, simulated payment flow, order confirmation, order tracking, and cancellation requests.
   - **Boundary**: Never accesses the database directly or talks to the AI agent. Communicates exclusively with `services/api-server` under `/api/v1/storefront/:tenantSlug/*`.

2. **`apps/saas-dashboard` (Port 3001)**
   - **Audience**: Business owners, admins, staff, and viewers (`Owner`, `Admin`, `Staff`, `Viewer`).
   - **Responsibilities**: Workspace switcher (for multi-tenant members), overview KPIs, order management & cancellation processing, product & variant CRUD, inventory stock movements & adjustments, customer directory, payment & refund simulation, shipment tracking & delay/delivery simulation, analytics, integrations & webhook logs, and the embedded **AI Operations Assistant** (with approval queue).
   - **Boundary**: Sends authenticated requests with `X-Tenant-Id` header. All tenant authorization and role checks are enforced server-side.

3. **`apps/super-admin` (Port 3002)**
   - **Audience**: ShopPilot platform operators (`isSuperAdmin = true` on separate platform scope).
   - **Responsibilities**: Tenant registry, user & membership oversight, platform-wide activity, system health checks (Postgres, Redis, AI Agent, Worker queues), integration error inspection, AI agent execution monitoring, and immutable audit logs.
   - **Boundary**: Authenticated via separate Super-Admin scope/session; ordinary tenant users receive `403 Forbidden` even if they forge headers.

### 3.2 Backend & AI Services (`services/`)

1. **`services/api-server` (Node.js + Express + TypeScript, Port 4000)**
   - **Single source of truth** for authentication, RBAC, tenant isolation, business transactions, REST endpoints, webhook ingestion, and event emission.
   - Owns all Prisma mutations inside ACID database transactions (`prisma.$transaction`) for critical flows (checkout, inventory reservation/deduction, payment recording, refunds, cancellations).
   - Enqueues asynchronous domain events (`domain-events` queue) to Redis/BullMQ via an **Outbox / EventLog** pattern so events are never silently lost if Redis is momentarily unavailable.

2. **`services/ai-agent` (Python 3.11 + FastAPI + LangGraph + Claude API, Port 8000)**
   - **Stateful tool-calling agent**, NOT a raw prompt wrapper.
   - Built on **LangGraph** (`StateGraph`) with structured nodes: `classify_intent` → `gather_context` (tool loop) → `synthesize_diagnosis` → `propose_actions` (HITL gate if mutating).
   - **Strict Isolation**: Does NOT connect directly to PostgreSQL. It executes tools by calling signed/scoped internal endpoints on `services/api-server` passing the verified `tenantId`, `userId`, and `requestId`. Thus, the AI agent inherits the exact same tenant isolation and never queries cross-tenant records or raw credentials.
   - **Provider Abstraction**: `LLMProvider` interface with `ClaudeLLMProvider` (using `ANTHROPIC_API_KEY`) and `LocalDeterministicProvider` (explicitly labeled `[MOCK AI MODE]` in API responses and UI when no key is configured).

3. **`services/notification-service` (Node.js + TypeScript BullMQ Worker)**
   - Consumes BullMQ queues (`domain-events`, `notifications`, `webhooks`, `integration-sync`).
   - Handles retries with exponential backoff, dead-letter tracking, idempotency enforcement (`EventLog.idempotencyKey`), low-stock alert generation, automated mock shipment progression, and customer email/WhatsApp notifications via `integrations/`.

### 3.3 Shared Packages (`packages/`)
- **`packages/database`**: Prisma schema, migrations, generated Prisma Client, database connection helper, and seed script (`StyleKart`, `UrbanNest`, `GlowCare`).
- **`packages/shared-types`**: Zod validation schemas, TypeScript DTOs, RBAC permission matrices, event payload types, and error codes shared across backend and frontends.
- **`packages/utilities`**: Argon2id password hashing helpers, JWT/session signing, HMAC webhook signature verification, logger, idempotency key helpers, and structured `AppError` classes.

### 3.4 Connector-Based Integrations (`integrations/`)
Business modules interact strictly with abstract TypeScript interfaces (`PaymentConnector`, `ShippingConnector`, `NotificationConnector`, `CatalogOrderSyncConnector`):
- `integrations/payment-mock`: Simulates authorize/capture, deterministic or triggered failures, and full/partial refunds with transaction IDs and webhook callbacks.
- `integrations/shipping-mock`: Generates tracking numbers, creates shipments, simulates transit events, delivery delays, and final delivery.
- `integrations/notification-mock`: Persists simulated Email and WhatsApp messages to `NotificationLog` with delivery status.
- `integrations/external-connectors`: Clean adapter skeletons and contract implementations for **WooCommerce REST API**, **Razorpay**, **Shiprocket**, and **WhatsApp Cloud API** (activated only when tenant configuration + credentials exist; zero external calls required out-of-the-box).

---

## 4. Multi-Tenant Data Isolation & RBAC Model

### 4.1 Hard Isolation Guarantees
1. **Schema-level ownership**: Every business record (`Product`, `ProductVariant`, `Category`, `Customer`, `Cart`, `Order`, `Payment`, `Shipment`, `InventoryMovement`, `IntegrationConfig`, `WebhookEvent`, `EventLog`, `NotificationLog`, `SupportTicket`, `InventoryAlert`, `AiAgentRun`, `AiApprovalRequest`, `AuditLog`) carries a non-null `tenantId` foreign key referencing `Tenant.id`.
2. **Never trust client-supplied `tenantId` blindly**:
   - Storefront routes resolve `tenantSlug` → `Tenant.id`, verify `Tenant.status === 'ACTIVE'`, and scope customer tokens to `(customerId, tenantId)`. A customer account registered on StyleKart cannot authenticate into UrbanNest.
   - Dashboard routes extract the authenticated `userId` from the verified HTTP-only session/JWT, inspect `X-Tenant-Id` (or route parameter), and query `TenantMembership` for `(userId, tenantId)` where `status === 'ACTIVE'`.
   - If membership does not exist → `403 Forbidden` (logged to `AuditLog`).
3. **Repository/Service Guard**: All Prisma queries in tenant-scoped services require a `TenantContext` object (`{ tenantId, userId, role }`) constructed only by `requireTenantMembership` middleware. Cross-tenant ID lookups (e.g., `GET /orders/:orderId` with another tenant's `orderId`) always include `where: { id: orderId, tenantId: ctx.tenantId }`, returning `404 Not Found` without leaking existence.
4. **Super-Admin Separation**:
   - `User.isSuperAdmin` is a platform-level flag checked exclusively by `requireSuperAdmin` middleware on `/api/v1/admin/*`.
   - Super-admin actions are written to `AuditLog` with `actorType: 'SUPER_ADMIN'`.

### 4.2 Role-Based Access Control (RBAC)
| Capability | Owner | Admin | Staff | Viewer |
|---|---|---|---|---|
| View overview, orders, products, inventory, customers, payments, shipments, analytics | Yes | Yes | Yes | Yes |
| Update order status / process cancellations | Yes | Yes | Yes | No |
| Create/edit/archive products & variants | Yes | Yes | Yes | No |
| Adjust inventory stock | Yes | Yes | Yes | No |
| Trigger refund simulation | Yes | Yes | No | No |
| Manage integrations & webhooks | Yes | Yes | No | No |
| Manage tenant users & roles / AI settings | Yes | Admin (non-Owner) | No | No |
| Run AI Assistant (read-only investigation) | Yes | Yes | Yes | Yes |
| Approve AI sensitive actions (refund, cancel, stock adjust, shipment, notify) | Yes | Yes | Staff (cancel/notify only) | No |
| Billing / Tenant deletion | Yes | No | No | No |

---

## 5. AI Agent Architecture & Safety Guardrails

### 5.1 Design Philosophy
The AI Agent is an **investigative and operational co-pilot** running in `services/ai-agent`:
- **Grounded in real data**: Every factual claim must originate from tool calls executed against `services/api-server` during the current run. If a tool returns empty/not found, the agent reports that explicitly and never fabricates IDs, stock counts, or payments.
- **Controlled Tool Set**:
  - Read-only tools (auto-executed): `get_order_details`, `get_payment_status`, `get_inventory_status`, `get_customer_details`, `get_shipment_status`, `get_sales_summary`, `search_products`.
  - Low-risk advisory tools (auto-executed & logged): `create_inventory_alert`, `create_support_ticket`, `recommend_order_action`.
  - Sensitive mutating tools (**NEVER auto-executed** — create a `Pending` `AiApprovalRequest` instead): `request_order_cancellation`, `approve_refund_simulation`, `adjust_inventory_stock`, `update_shipment_status`, `send_customer_notification`.
- **Approval Lifecycle**:
  1. Agent determines a sensitive action is needed (e.g., refund failed/duplicate payment or cancel delayed order).
  2. Agent calls `api-server` internal endpoint to persist an `AiApprovalRequest` (`status: PENDING`, `actionType`, `payload`, `rationale`).
  3. Dashboard renders an interactive approval card inside the AI Assistant & Approvals tab.
  4. Only an authorized tenant user (`Owner`/`Admin`, or `Staff` for permitted actions) clicking **Approve** triggers execution in `api-server` inside a transaction + audit log + `AiApprovalRequest.status = EXECUTED`.
  5. Clicking **Reject** records `status = REJECTED` and feeds back into audit logs.
- **Credential Hygiene**: `IntegrationConfig.encryptedSecrets`, password hashes, JWT secrets, and PII beyond operational necessity (masked emails/phones if configured) are stripped before data enters the LLM context.

---

## 6. Architectural Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **Cross-tenant data leakage** via missing `WHERE tenantId` clause or sloppy ID lookup | Critical security breach | Mandatory `TenantContext` parameter on all domain services; integration tests explicitly asserting Tenant A cannot read/mutate Tenant B resources by ID manipulation. |
| **Silent event loss** if Redis is down during checkout | Stale inventory alerts, missed notifications/shipments | Persist every domain event in PostgreSQL `EventLog` inside the business transaction first, then enqueue to BullMQ; a background sweeper re-enqueues `PENDING` events older than 30s. |
| **Duplicate charges or double inventory deduction** on retries/double-clicks | Financial & stock corruption | Require `Idempotency-Key` header on checkout, payment, and refund endpoints backed by a unique `(tenantId, idempotencyKey)` DB constraint + `SELECT ... FOR UPDATE` / atomic conditional `UPDATE` (`stock >= qty`) inside `prisma.$transaction`. |
| **LLM hallucination or prompt injection** from customer notes / product descriptions | Wrong diagnosis or unauthorized tool invocation | Strict tool schemas (Pydantic), untrusted text delimited in prompts, read-only DB exposure via scoped REST endpoints, and hard backend enforcement blocking sensitive mutations without human `AiApprovalRequest` approval. |
| **Docker / local environment drift** across Node & Python services | Broken local setup | Pin versions in `package.json` (`engines`) & `requirements.txt`, provide unified `docker-compose.yml` + `.env.example`, and implement `LocalDeterministicProvider` fallback for AI when `ANTHROPIC_API_KEY` is absent. |
| **Monorepo build/import coupling** | Circular dependencies or broken Next.js builds | Clear DAG: `shared-types` & `utilities` → `database` → `integrations` → `services/*` & `apps/*`. |
