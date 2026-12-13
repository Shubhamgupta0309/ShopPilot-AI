# ShopPilot AI — API Endpoints Specification

Base URL for `api-server`: `http://localhost:4000/api/v1`
Base URL for `ai-agent`: `http://localhost:8000/internal/ai` (private service-to-service; proxied to clients via `api-server`)

## 1. Authentication & Authorization Headers

- **Dashboard & Super-Admin Auth**: `Authorization: Bearer <accessToken>` (plus HTTP-only `refreshToken` cookie).
- **Tenant Context**: `X-Tenant-Id: <tenant-uuid>` required on all `/tenant/*` endpoints. Backend validates `(userId, tenantId)` in `tenant_memberships`.
- **Storefront Auth**: `Authorization: Bearer <customerAccessToken>` (issued per `(customerId, tenantId)`) and optional `X-Cart-Token` for guest carts.
- **Idempotency**: `Idempotency-Key: <uuid>` supported/required on checkout, payment, and refund routes.

---

## 2. Health & System
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Liveness & DB/Redis connectivity check |

## 3. Platform & Workspace Auth (`/auth`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/auth/register` | Public | Register a new business user + optionally create initial tenant workspace |
| `POST` | `/auth/login` | Public | Authenticate user, return access token + tenant memberships |
| `POST` | `/auth/refresh` | Cookie/Token | Rotate refresh token |
| `POST` | `/auth/logout` | Authenticated | Revoke current session |
| `GET` | `/auth/me` | Authenticated | Current user profile, `isSuperAdmin`, and tenant memberships |

## 4. Storefront APIs (`/storefront/:tenantSlug`)
Used by `apps/ecommerce-store` (StyleKart, UrbanNest, GlowCare).

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/storefront/:tenantSlug/info` | Public | Storefront branding, currency, categories |
| `GET` | `/storefront/:tenantSlug/products` | Public | Search, category filter, price/in-stock filter, pagination |
| `GET` | `/storefront/:tenantSlug/products/:slug` | Public | Product details + all variants (size, color, price, stock) |
| `POST` | `/storefront/:tenantSlug/customers/register` | Public | Register customer scoped to tenant |
| `POST` | `/storefront/:tenantSlug/customers/login` | Public | Customer login scoped to tenant |
| `GET` | `/storefront/:tenantSlug/customers/me` | Customer | Customer profile |
| `GET` | `/storefront/:tenantSlug/addresses` | Customer | List saved addresses |
| `POST` | `/storefront/:tenantSlug/addresses` | Customer | Add shipping address |
| `DELETE` | `/storefront/:tenantSlug/addresses/:id` | Customer | Delete saved address |
| `GET` | `/storefront/:tenantSlug/cart` | Public/Customer | Get active cart (via `X-Cart-Token` or customer) |
| `POST` | `/storefront/:tenantSlug/cart/items` | Public/Customer | Add/increment variant in cart |
| `PATCH` | `/storefront/:tenantSlug/cart/items/:itemId` | Public/Customer | Update item quantity |
| `DELETE` | `/storefront/:tenantSlug/cart/items/:itemId` | Public/Customer | Remove item from cart |
| `POST` | `/storefront/:tenantSlug/checkout` | Customer | Atomic checkout: creates `Order` + reserves/deducts inventory + creates `Payment` intent (`simulateOutcome`: `SUCCEED`/`FAIL`) + emits events |
| `GET` | `/storefront/:tenantSlug/orders` | Customer | Customer order history |
| `GET` | `/storefront/:tenantSlug/orders/:orderNumber` | Customer | Order details, items, payment, and shipment tracking timeline |
| `POST` | `/storefront/:tenantSlug/orders/:orderNumber/cancel-request` | Customer | Submit cancellation request + emit `order.cancel_requested` |

## 5. Business Owner Dashboard APIs (`/tenant`)
Requires `Authorization` + `X-Tenant-Id` + `requireTenantMembership` + `requireRole(...)`.

### 5.1 Overview & Analytics
| Method | Endpoint | Roles | Description |
|---|---|---|---|
| `GET` | `/tenant/overview` | All | KPIs (total orders, revenue, pending, completed, low-stock count, recent activity) |
| `GET` | `/tenant/analytics` | All | Sales trends (daily/weekly), best-selling products, order status breakdown, inventory insights |

### 5.2 Orders
| Method | Endpoint | Roles | Description |
|---|---|---|---|
| `GET` | `/tenant/orders` | All | List, search (`orderNumber`, customer), filter (`status`, `paymentStatus`, date range) |
| `GET` | `/tenant/orders/:id` | All | Full order details, customer, payments, shipments, timeline |
| `PATCH` | `/tenant/orders/:id/status` | Owner, Admin, Staff | Update order status (validated state transitions) |
| `POST` | `/tenant/orders/:id/cancellation-decision` | Owner, Admin, Staff | Approve or reject customer cancellation request (restores stock + optionally triggers refund) |

### 5.3 Products & Inventory
| Method | Endpoint | Roles | Description |
|---|---|---|---|
| `GET` | `/tenant/products` | All | List products with variant counts & stock summary |
| `POST` | `/tenant/products` | Owner, Admin, Staff | Create product + initial variants |
| `PATCH` | `/tenant/products/:id` | Owner, Admin, Staff | Update product metadata or archive |
| `DELETE` | `/tenant/products/:id` | Owner, Admin | Soft-archive or delete unused product |
| `POST` | `/tenant/products/:id/variants` | Owner, Admin, Staff | Add variant (SKU, size, color, price, stock) |
| `PATCH` | `/tenant/variants/:variantId` | Owner, Admin, Staff | Update variant price, low-stock threshold |
| `GET` | `/tenant/inventory` | All | Current stock across variants + low-stock alerts |
| `GET` | `/tenant/inventory/movements` | All | Stock movement audit history |
| `POST` | `/tenant/inventory/adjustments` | Owner, Admin, Staff | Transactional stock adjustment with reason |

### 5.4 Customers, Payments & Shipping
| Method | Endpoint | Roles | Description |
|---|---|---|---|
| `GET` | `/tenant/customers` | All | List/search customers with order count & LTV |
| `GET` | `/tenant/customers/:id` | All | Customer profile, addresses, order history |
| `GET` | `/tenant/payments` | All | Payment transactions, filter by status (`FAILED`, `SUCCEEDED`, `REFUNDED`) |
| `POST` | `/tenant/payments/:id/refund` | Owner, Admin | Trigger simulated refund via payment connector |
| `GET` | `/tenant/shipments` | All | List shipments and tracking statuses |
| `POST` | `/tenant/orders/:orderId/shipments` | Owner, Admin, Staff | Create shipment via shipping connector |
| `POST` | `/tenant/shipments/:id/simulate-event` | Owner, Admin, Staff | Simulate `IN_TRANSIT`, `DELAYED`, `OUT_FOR_DELIVERY`, `DELIVERED` event |

### 5.5 Integrations, Webhooks & Team
| Method | Endpoint | Roles | Description |
|---|---|---|---|
| `GET` | `/tenant/integrations` | All | View configured integrations & health status (secrets masked) |
| `PUT` | `/tenant/integrations/:provider` | Owner, Admin | Enable/disable & update connector settings |
| `POST` | `/tenant/integrations/:provider/test` | Owner, Admin | Run health check / test event |
| `GET` | `/tenant/webhooks` | All | View inbound/outbound webhook logs |
| `GET` | `/tenant/events` | All | View domain event processing & retry status |
| `GET` | `/tenant/team` | Owner, Admin | List tenant members and roles |
| `POST` | `/tenant/team/invite` | Owner, Admin | Add/invite user to tenant with role |
| `PATCH` | `/tenant/team/:membershipId` | Owner, Admin | Change member role / status |

### 5.6 AI Assistant & Human-in-the-Loop Approvals
| Method | Endpoint | Roles | Description |
|---|---|---|---|
| `POST` | `/tenant/ai/chat` | All | Submit operational question; `api-server` forwards verified tenant context to `services/ai-agent` |
| `GET` | `/tenant/ai/runs` | All | List AI agent execution history & tool logs |
| `GET` | `/tenant/ai/runs/:runId` | All | Detailed trace of a single AI run (`AiToolExecution` + approval requests) |
| `GET` | `/tenant/ai/approvals` | All | List pending/resolved `AiApprovalRequest` items |
| `POST` | `/tenant/ai/approvals/:id/approve` | Owner, Admin, Staff* | Explicitly approve & execute proposed action inside transaction (*role checked per actionType) |
| `POST` | `/tenant/ai/approvals/:id/reject` | Owner, Admin, Staff* | Reject proposed action with optional reason |

## 6. Inbound Webhooks (`/webhooks`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/webhooks/:tenantSlug/:provider` | HMAC Signed | Verifies provider signature (`X-ShopPilot-Signature` / provider header), logs to `WebhookEvent`, and dispatches idempotent handler |

## 7. Super-Admin APIs (`/admin`)
Requires `Authorization` + `requireSuperAdmin` (`user.isSuperAdmin === true`).

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/admin/overview` | Platform totals (tenants, users, orders, GMV, queue depth, AI runs) |
| `GET` | `/admin/tenants` | List all tenants with metrics & status |
| `POST` | `/admin/tenants` | Provision a new tenant workspace + default mock integrations |
| `PATCH` | `/admin/tenants/:id` | Suspend/activate tenant or update AI config |
| `GET` | `/admin/users` | Search platform users & memberships |
| `PATCH` | `/admin/users/:id` | Enable/disable user or adjust role |
| `GET` | `/admin/health` | Live health probe of Postgres, Redis/BullMQ queues, AI Agent, Worker |
| `GET` | `/admin/integrations/errors` | Cross-tenant failed integrations & webhook errors |
| `GET` | `/admin/ai-runs` | Monitor AI agent runs, latency, token usage, failures across tenants |
| `GET` | `/admin/audit-logs` | Searchable platform-wide audit log |

## 8. Internal AI Agent Service APIs (`services/ai-agent`)
Protected by `X-Internal-Service-Token` shared secret (never exposed directly to browsers).
- `POST /internal/ai/investigate` — Runs LangGraph workflow for `{ tenantId, userId, role, conversationId, prompt }`.
- `GET /internal/ai/health` — Reports FastAPI + LLM provider mode (`CLAUDE` or `LOCAL_MOCK`).
- `api-server` exposes `/api/v1/internal/agent-tools/*` authenticated by `X-Internal-Service-Token` + `X-Tenant-Id`, providing sanitized read/proposal operations strictly scoped to `tenantId`.
