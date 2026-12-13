# ShopPilot AI — Complete Database Schema

## 1. Design Principles

1. **Multi-Tenant Ownership**: Every business entity contains `tenantId` (`UUID`) referencing `tenants.id` with `ON DELETE CASCADE`.
2. **Composite Foreign-Key Discipline**: High-risk relations (orders, inventory, payments, shipments) validate matching `tenantId` at the application/transaction layer and index `(tenantId, ...)` for fast tenant-scoped queries.
3. **Monetary Precision**: Monetary amounts are stored in **integer minor units** (e.g., paise/cents `amountCents` or `Decimal(12,2)`—we use `Int` minor units `priceCents`, `totalCents` paired with `currency` ISO code like `"INR"` or `"USD"`) to avoid floating-point rounding bugs.
4. **Concurrency & Idempotency**:
   - `Payment.idempotencyKey` and `Order.idempotencyKey` enforce unique constraints per tenant.
   - `ProductVariant.stockQuantity` is guarded by atomic conditional updates inside `prisma.$transaction`.
5. **Auditability**: `InventoryMovement`, `EventLog`, `WebhookEvent`, `AiAgentRun`, `AiToolExecution`, `AiApprovalRequest`, and `AuditLog` are append-oriented operational ledgers.

---

## 2. Entity-Relationship Overview

```mermaid
erDiagram
    Tenant ||--o{ TenantMembership : has
    User ||--o{ TenantMembership : belongs_to
    Tenant ||--o{ Category : owns
    Tenant ||--o{ Product : owns
    Product ||--o{ ProductVariant : has
    ProductVariant ||--o{ InventoryMovement : tracks
    Tenant ||--o{ Customer : owns
    Customer ||--o{ CustomerAddress : has
    Customer ||--o{ Cart : has
    Cart ||--o{ CartItem : contains
    Tenant ||--o{ Order : owns
    Customer ||--o{ Order : places
    Order ||--o{ OrderItem : contains
    Order ||--o{ Payment : has
    Order ||--o{ Shipment : has
    Shipment ||--o{ ShipmentEvent : logs
    Tenant ||--o{ IntegrationConfig : configures
    Tenant ||--o{ EventLog : emits
    Tenant ||--o{ NotificationLog : sends
    Tenant ||--o{ AiAgentRun : runs
    AiAgentRun ||--o{ AiToolExecution : executes
    AiAgentRun ||--o{ AiApprovalRequest : requests
    Tenant ||--o{ AuditLog : records
```

---

## 3. Table-by-Table Specification

### 3.1 Identity & Multi-Tenancy
| Table | Key Columns | Purpose |
|---|---|---|
| `tenants` | `id`, `name`, `slug` (unique), `industry`, `currency`, `status` (`ACTIVE`/`SUSPENDED`), `aiConfig` (JSONB), `createdAt` | Represents an independent business workspace (`StyleKart`, `UrbanNest`, `GlowCare`). |
| `users` | `id`, `email` (unique), `passwordHash` (Argon2id), `fullName`, `isSuperAdmin` (bool), `isActive`, `lastLoginAt` | Platform/dashboard user identity. Can belong to 0..N tenants or be Super-Admin. |
| `tenant_memberships` | `id`, `tenantId`, `userId`, `role` (`OWNER`/`ADMIN`/`STAFF`/`VIEWER`), `status` (`ACTIVE`/`INVITED`/`DISABLED`) | Unique `(tenantId, userId)`. Authoritative RBAC source. |
| `sessions` | `id`, `userId`, `refreshTokenHash`, `userAgent`, `ipAddress`, `expiresAt`, `revokedAt` | Stateful refresh session tracking and revocation. |

### 3.2 Catalog & Inventory
| Table | Key Columns | Purpose |
|---|---|---|
| `categories` | `id`, `tenantId`, `name`, `slug`, `description` | Unique `(tenantId, slug)`. |
| `products` | `id`, `tenantId`, `categoryId`, `name`, `slug`, `description`, `imageUrl`, `status` (`ACTIVE`/`DRAFT`/`ARCHIVED`), `basePriceCents` | Tenant product catalog entry. Unique `(tenantId, slug)`. |
| `product_variants` | `id`, `tenantId`, `productId`, `sku`, `size`, `color`, `priceCents`, `stockQuantity`, `lowStockThreshold`, `reservedQuantity` | Sellable SKU unit. Unique `(tenantId, sku)`. |
| `inventory_movements` | `id`, `tenantId`, `variantId`, `type` (`RESTOCK`/`SALE`/`RESERVE`/`RELEASE`/`ADJUSTMENT`/`RETURN`), `quantityDelta`, `previousStock`, `newStock`, `referenceType`, `referenceId`, `reason`, `actorUserId` | Immutable ledger of every stock change. |
| `inventory_alerts` | `id`, `tenantId`, `variantId`, `threshold`, `currentStock`, `status` (`OPEN`/`ACKNOWLEDGED`/`RESOLVED`), `createdByAi` | Low-stock operational alerts surfaced in dashboard and created by workers/AI. |

### 3.3 Customers, Carts & Orders
| Table | Key Columns | Purpose |
|---|---|---|
| `customers` | `id`, `tenantId`, `email`, `passwordHash`, `fullName`, `phone`, `status` | Storefront shopper account scoped strictly to one `tenantId`. Unique `(tenantId, email)`. |
| `customer_addresses` | `id`, `tenantId`, `customerId`, `label`, `recipientName`, `line1`, `line2`, `city`, `state`, `postalCode`, `country`, `phone`, `isDefault` | Saved shipping/billing addresses. |
| `carts` | `id`, `tenantId`, `customerId` (nullable), `sessionToken` (nullable), `status` (`ACTIVE`/`CONVERTED`/`ABANDONED`) | Persistent server-side cart for guests & logged-in customers. |
| `cart_items` | `id`, `cartId`, `tenantId`, `variantId`, `quantity`, `unitPriceCents` | Unique `(cartId, variantId)`. |
| `orders` | `id`, `tenantId`, `orderNumber`, `customerId`, `status` (`PENDING_PAYMENT`/`CONFIRMED`/`PROCESSING`/`SHIPPED`/`DELIVERED`/`CANCEL_REQUESTED`/`CANCELLED`/`PAYMENT_FAILED`), `paymentStatus` (`PENDING`/`PAID`/`FAILED`/`REFUNDED`/`PARTIALLY_REFUNDED`), `subtotalCents`, `shippingCents`, `taxCents`, `totalCents`, `shippingAddress` (JSONB), `cancellationReason`, `idempotencyKey`, `notes` | Unique `(tenantId, orderNumber)` (e.g. `ORD-1024`) and unique `(tenantId, idempotencyKey)`. |
| `order_items` | `id`, `tenantId`, `orderId`, `productId`, `variantId`, `productName`, `variantLabel`, `sku`, `quantity`, `unitPriceCents`, `totalCents` | Snapshot of purchased items at order time. |

### 3.4 Payments, Shipping & Notifications (Connector Records)
| Table | Key Columns | Purpose |
|---|---|---|
| `payments` | `id`, `tenantId`, `orderId`, `provider` (`MOCK_PAY`/`RAZORPAY`), `providerPaymentId`, `status` (`INITIATED`/`SUCCEEDED`/`FAILED`/`REFUNDED`), `amountCents`, `refundedCents`, `failureReason`, `idempotencyKey`, `rawPayload` (JSONB) | Transaction records supporting retries, failures, and refund simulations. |
| `shipments` | `id`, `tenantId`, `orderId`, `provider` (`MOCK_SHIP`/`SHIPROCKET`), `trackingNumber`, `carrier`, `status` (`LABEL_CREATED`/`PICKED_UP`/`IN_TRANSIT`/`DELAYED`/`OUT_FOR_DELIVERY`/`DELIVERED`/`CANCELLED`), `estimatedDeliveryAt`, `deliveredAt`, `delayReason` | Shipment lifecycle tied to an order. Unique `(tenantId, trackingNumber)`. |
| `shipment_events` | `id`, `tenantId`, `shipmentId`, `status`, `location`, `description`, `occurredAt` | Timeline of carrier scans & delay notices. |
| `notification_logs` | `id`, `tenantId`, `channel` (`EMAIL`/`WHATSAPP`), `provider`, `recipient`, `template`, `subject`, `body`, `status` (`QUEUED`/`SENT`/`FAILED`), `referenceType`, `referenceId`, `errorMessage` | Auditable record of customer/operator notifications. |
| `support_tickets` | `id`, `tenantId`, `customerId`, `orderId`, `subject`, `description`, `priority`, `status` (`OPEN`/`IN_PROGRESS`/`RESOLVED`), `createdByAi` | Support tickets created manually or by AI Agent. |

### 3.5 Integrations, Events & Webhooks
| Table | Key Columns | Purpose |
|---|---|---|
| `integration_configs` | `id`, `tenantId`, `type` (`PAYMENT`/`SHIPPING`/`NOTIFICATION`/`COMMERCE`), `provider` (`MOCK_PAY`/`MOCK_SHIP`/`MOCK_NOTIF`/`WOOCOMMERCE`/`RAZORPAY`/`SHIPROCKET`/`WHATSAPP`), `isEnabled`, `isSimulated`, `settings` (JSONB), `encryptedSecrets`, `healthStatus` (`HEALTHY`/`DEGRADED`/`ERROR`), `lastCheckedAt`, `lastError` | Per-tenant pluggable connector settings. Unique `(tenantId, type, provider)`. |
| `webhook_events` | `id`, `tenantId`, `provider`, `direction` (`INBOUND`/`OUTBOUND`), `eventType`, `externalEventId`, `signatureValid`, `payload` (JSONB), `status` (`RECEIVED`/`PROCESSED`/`FAILED`), `errorMessage`, `processedAt` | Inbound & outbound webhook ledger with signature verification status. |
| `event_logs` | `id`, `tenantId`, `eventType`, `idempotencyKey`, `aggregateType`, `aggregateId`, `payload` (JSONB), `status` (`PENDING`/`PROCESSING`/`COMPLETED`/`FAILED`/`DEAD_LETTER`), `attempts`, `maxAttempts`, `lastError`, `nextRetryAt`, `processedAt` | Transactional outbox + BullMQ execution tracking. |

### 3.6 AI Operations Agent & Audit Logs
| Table | Key Columns | Purpose |
|---|---|---|
| `ai_agent_runs` | `id`, `tenantId`, `userId`, `conversationId`, `prompt`, `response`, `providerMode` (`CLAUDE`/`LOCAL_MOCK`), `status` (`RUNNING`/`AWAITING_APPROVAL`/`COMPLETED`/`FAILED`), `tokensUsed`, `latencyMs`, `errorMessage` | Full execution history for business owners and Super-Admin monitoring. |
| `ai_tool_executions` | `id`, `tenantId`, `runId`, `toolName`, `inputArgs` (JSONB), `outputSummary` (JSONB), `status` (`SUCCESS`/`ERROR`/`BLOCKED_FOR_APPROVAL`), `durationMs` | Fine-grained trace of every tool invoked by LangGraph. |
| `ai_approval_requests` | `id`, `tenantId`, `runId`, `requestedByUserId`, `reviewedByUserId`, `actionType` (`REFUND_PAYMENT`/`CANCEL_ORDER`/`ADJUST_INVENTORY`/`UPDATE_SHIPMENT`/`SEND_NOTIFICATION`), `targetType`, `targetId`, `payload` (JSONB), `rationale`, `status` (`PENDING`/`APPROVED`/`REJECTED`/`EXECUTED`/`FAILED`), `executionResult` (JSONB), `reviewedAt`, `executedAt` | Mandatory HITL gate before sensitive operations run. |
| `audit_logs` | `id`, `tenantId` (nullable for platform-wide Super-Admin events), `actorUserId`, `actorType` (`USER`/`SUPER_ADMIN`/`SYSTEM`/`AI_APPROVED`), `action`, `resourceType`, `resourceId`, `metadata` (JSONB), `ipAddress`, `createdAt` | Immutable security and operational audit trail. |

---

## 4. Key Indexes
- `(tenantId, createdAt DESC)` on `orders`, `event_logs`, `audit_logs`, `ai_agent_runs`, `webhook_events`.
- `(tenantId, status)` on `orders`, `products`, `payments`, `shipments`, `inventory_alerts`, `ai_approval_requests`.
- `(tenantId, sku)` unique on `product_variants`.
- `(tenantId, idempotencyKey)` unique on `orders`, `payments`, `event_logs`.
