import httpx
import pytest
from app.agent import build_investigation_graph
from app.tools import ShopPilotToolClient


@pytest.mark.asyncio
async def test_delayed_order_investigation_uses_multiple_tools_and_creates_approval():
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/orders/ORD-1024"):
            return httpx.Response(
                200,
                json={
                    "order": {
                        "id": "ord-1024-id",
                        "orderNumber": "ORD-1024",
                        "status": "SHIPPED",
                        "paymentStatus": "PAID",
                        "customer": {"fullName": "Rahul Kapoor", "email": "rahul@example.com"},
                    }
                },
            )
        if path.endswith("/payments/ORD-1024"):
            return httpx.Response(200, json={"payments": [{"status": "SUCCEEDED"}]})
        if path.endswith("/shipments/ORD-1024"):
            return httpx.Response(
                200,
                json={
                    "shipments": [
                        {
                            "trackingNumber": "SHIP-SK-1024",
                            "status": "DELAYED",
                            "delayReason": "Monsoon hub backlog",
                        }
                    ]
                },
            )
        if "/inventory" in path:
            return httpx.Response(
                200,
                json={
                    "variants": [
                        {
                            "id": "var-1",
                            "sku": "SK-OVS-OLV-L",
                            "stockQuantity": 3,
                            "lowStockThreshold": 5,
                            "product": {"name": "Atelier Linen Overshirt"},
                        }
                    ]
                },
            )
        if path.endswith("/approval-requests"):
            return httpx.Response(201, json={"approval": {"id": "app-1", "status": "PENDING"}})
        return httpx.Response(404, json={"error": "not found"})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as async_client:
        tool_client = ShopPilotToolClient("t-sk", "u-owner", "run-1", http_client=async_client)
        graph = build_investigation_graph(tool_client)
        result = await graph.ainvoke(
            {
                "prompt": "Why is order ORD-1024 delayed?",
                "tenant_name": "StyleKart",
                "currency": "INR",
                "intent": "",
                "order_number": None,
                "collected": {},
                "response": "",
                "provider_mode": "LOCAL_MOCK",
                "tokens_used": 0,
            }
        )

    assert result["provider_mode"] == "LOCAL_MOCK"
    assert "Monsoon hub backlog" in result["response"]
    assert tool_client.has_pending_approvals is True
    tool_names = [t["toolName"] for t in tool_client.logs]
    assert "get_order_details" in tool_names
    assert "get_payment_status" in tool_names
    assert "get_shipment_status" in tool_names


@pytest.mark.asyncio
async def test_low_stock_investigation_flags_skus_and_creates_alerts():
    def handler(request: httpx.Request) -> httpx.Response:
        if "/inventory" in request.url.path:
            return httpx.Response(
                200,
                json={
                    "variants": [
                        {
                            "id": "var-low-1",
                            "sku": "SK-TEE-SND-L",
                            "stockQuantity": 4,
                            "lowStockThreshold": 8,
                            "product": {"name": "Heavyweight Supima Tee"},
                        }
                    ]
                },
            )
        if request.url.path.endswith("/inventory-alerts"):
            return httpx.Response(201, json={"alert": {"id": "al-1"}})
        return httpx.Response(200, json={})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as async_client:
        tool_client = ShopPilotToolClient("t-sk", "u-owner", "run-2", http_client=async_client)
        graph = build_investigation_graph(tool_client)
        result = await graph.ainvoke(
            {
                "prompt": "Which products are running low on stock?",
                "tenant_name": "StyleKart",
                "currency": "INR",
                "intent": "",
                "order_number": None,
                "collected": {},
                "response": "",
                "provider_mode": "LOCAL_MOCK",
                "tokens_used": 0,
            }
        )

    assert "SK-TEE-SND-L" in result["response"]
    assert any(t["toolName"] == "create_inventory_alert" for t in tool_client.logs)


@pytest.mark.asyncio
async def test_payment_mismatch_investigation_detects_failed_orders():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/orders/payment-mismatches"):
            return httpx.Response(
                200,
                json={
                    "orders": [
                        {
                            "orderNumber": "ORD-1025",
                            "status": "PAYMENT_FAILED",
                            "paymentStatus": "FAILED",
                            "payments": [{"failureReason": "3DS timed out"}],
                        }
                    ]
                },
            )
        return httpx.Response(200, json={})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as async_client:
        tool_client = ShopPilotToolClient("t-sk", "u-owner", "run-3", http_client=async_client)
        graph = build_investigation_graph(tool_client)
        result = await graph.ainvoke(
            {
                "prompt": "Find orders where payment failed but an order was created.",
                "tenant_name": "StyleKart",
                "currency": "INR",
                "intent": "",
                "order_number": None,
                "collected": {},
                "response": "",
                "provider_mode": "LOCAL_MOCK",
                "tokens_used": 0,
            }
        )

    assert "ORD-1025" in result["response"]
    assert "3DS timed out" in result["response"]
