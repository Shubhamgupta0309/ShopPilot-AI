# ShopPilot AI — Event Flows & Asynchronous Processing

## 1. Outbox + BullMQ Event Architecture

To guarantee that business-critical events are **never silently lost** even if Redis restarts or a downstream notification fails:

1. **Transactional Persistence (`EventLog`)**:
   Inside the same `prisma.$transaction` as the business state change (e.g., creating an `Order`), `api-server` writes an `EventLog` record (`status: PENDING`, unique `idempotencyKey`, `attempts: 0`, `maxAttempts: 5`).
2. **Immediate Enqueue**:
   Right after commit, `api-server` pushes `{ eventLogId, tenantId, eventType, payload }` onto the BullMQ `domain-events` queue using `jobId: idempotencyKey` (preventing duplicate queuing).
3. **Fallback Sweeper**:
   A repeatable BullMQ cron/sweeper job checks `EventLog` every 30 seconds for `PENDING` records older than 30 seconds that were not picked up and re-enqueues them.
4. **Retries & Dead Letter**:
   BullMQ retries failed jobs with exponential backoff (`2s, 4s, 8s, 16s, 32s`). Each attempt updates `EventLog.attempts` and `lastError`. After `maxAttempts`, `EventLog.status` transitions to `DEAD_LETTER` and surfaces in both Tenant Integrations/Events and Super-Admin System Health.

---

## 2. Core Event Catalog

| Event Type | Trigger | Downstream Consumers |
|---|---|---|
| `order.created` | Checkout completes | Create initial shipment label (optional/auto), send order confirmation notification, log audit |
| `order.cancel_requested` | Customer requests cancellation | Notify tenant staff/dashboard alert, create review task |
| `order.cancelled` | Staff or approved AI cancels order | Release/restore inventory, initiate refund if paid, send cancellation notification |
| `payment.succeeded` | Payment connector confirms capture | Transition order `CONFIRMED`, trigger fulfillment/shipment creation, send receipt |
| `payment.failed` | Payment connector declines/fails | Flag order `PAYMENT_FAILED`, release reserved stock (or flag inconsistency if unlinked), notify customer |
| `payment.refunded` | Refund simulation completes | Update order `paymentStatus`, send refund notification |
| `inventory.low_stock` | Stock drops to `<= lowStockThreshold` | Create/open `InventoryAlert`, send operator alert |
| `shipment.created` | Shipping connector creates label | Update order status `PROCESSING`/`SHIPPED`, notify customer with tracking ID |
| `shipment.delayed` | Carrier/simulation reports delay | Record `ShipmentEvent`, alert tenant dashboard, enable AI delay diagnosis |
| `shipment.delivered` | Carrier/simulation marks delivered | Transition order `DELIVERED`, send delivery confirmation |

---

## 3. Key End-to-End Workflows

### 3.1 Checkout, Payment, Inventory & Order Flow
```mermaid
sequenceDiagram
    actor Shopper as StyleKart Shopper
    participant Store as ecommerce-store
    participant API as api-server
    participant DB as PostgreSQL
    participant Pay as payment-mock
    participant Queue as Redis / BullMQ
    participant Worker as notification-service

    Shopper->>Store: Click "Place Order" (with Idempotency-Key)
    Store->>API: POST /storefront/stylekart/checkout
    API->>DB: BEGIN TX: check cart, conditional UPDATE variants SET stock = stock - qty WHERE stock >= qty
    API->>DB: Insert Order (PENDING_PAYMENT), OrderItems, InventoryMovement (SALE)
    API->>Pay: charge(amountCents, simulateOutcome)
    alt Payment Succeeds
        Pay-->>API: SUCCEEDED (txId)
        API->>DB: Insert Payment (SUCCEEDED), update Order (CONFIRMED, PAID)
        API->>DB: Insert EventLog (payment.succeeded, order.created, ?inventory.low_stock)
        API->>DB: COMMIT
        API->>Queue: Enqueue domain-events
        Queue->>Worker: Process order.created & payment.succeeded
        Worker->>DB: Create Shipment (MOCK_SHIP) + NotificationLog (EMAIL)
    else Payment Fails
        Pay-->>API: FAILED (reason)
        API->>DB: Insert Payment (FAILED), update Order (PAYMENT_FAILED) + release stock OR record inconsistency for test scenario
        API->>DB: Insert EventLog (payment.failed)
        API->>DB: COMMIT
        API->>Queue: Enqueue payment.failed
        Worker->>DB: NotificationLog (Payment Failed Email)
    end
    API-->>Store: Order Confirmation / Failure Details
```

### 3.2 AI Investigation & Human-in-the-Loop Approval Flow
```mermaid
sequenceDiagram
    actor Owner as Business Owner
    participant Dash as saas-dashboard
    participant API as api-server
    participant AI as ai-agent (LangGraph)
    participant DB as PostgreSQL

    Owner->>Dash: "Why is order ORD-1024 delayed?"
    Dash->>API: POST /tenant/ai/chat
    API->>DB: Verify User + TenantMembership + Create AiAgentRun
    API->>AI: POST /internal/ai/investigate (tenantId, userId, role, prompt)
    AI->>API: Tool: get_order_details("ORD-1024")
    AI->>API: Tool: get_payment_status("ORD-1024")
    AI->>API: Tool: get_shipment_status("ORD-1024")
    AI->>API: Tool: get_inventory_status(sku)
    AI->>DB: (via API) Log AiToolExecution rows
    AI-->>API: Diagnosis + Optional Proposal (e.g., send delay apology / issue partial refund / cancel)
    alt Sensitive Action Recommended
        API->>DB: Insert AiApprovalRequest (status: PENDING)
    end
    API-->>Dash: AI Response + Tool Trace + Pending Approval Card
    Owner->>Dash: Clicks "Approve"
    Dash->>API: POST /tenant/ai/approvals/:id/approve
    API->>DB: Verify Role + Execute action in TX + AuditLog + Mark EXECUTED
    API-->>Dash: Action Confirmed
```
