from __future__ import annotations

import time
from typing import Any
import httpx
from .config import API_BASE_URL, INTERNAL_SERVICE_TOKEN


class ToolExecutionRecord(dict):
    pass


class ShopPilotToolClient:
    """Executes tenant-scoped tools against api-server internal endpoints."""

    def __init__(self, tenant_id: str, user_id: str, run_id: str, http_client: httpx.AsyncClient | None = None):
        self.tenant_id = tenant_id
        self.user_id = user_id
        self.run_id = run_id
        self._external_client = http_client
        self.logs: list[dict[str, Any]] = []
        self.has_pending_approvals = False

    def _headers(self) -> dict[str, str]:
        return {
            "X-Internal-Service-Token": INTERNAL_SERVICE_TOKEN,
            "X-Tenant-Id": self.tenant_id,
            "Content-Type": "application/json",
        }

    async def _call(self, method: str, path: str, tool_name: str, input_args: dict[str, Any], json_body: dict[str, Any] | None = None) -> dict[str, Any]:
        t0 = time.perf_counter()
        url = f"{API_BASE_URL}/api/v1/internal/agent-tools{path}"
        try:
            if self._external_client is not None:
                resp = await self._external_client.request(method, url, headers=self._headers(), json=json_body)
            else:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.request(method, url, headers=self._headers(), json=json_body)

            data = resp.json() if resp.content else {}
            elapsed = int((time.perf_counter() - t0) * 1000)
            status = "SUCCESS" if resp.status_code < 400 else "ERROR"
            self.logs.append(
                {
                    "toolName": tool_name,
                    "inputArgs": input_args,
                    "outputSummary": data if resp.status_code < 400 else {"error": data},
                    "status": status,
                    "durationMs": elapsed,
                }
            )
            return data if resp.status_code < 400 else {"error": data.get("error", {}).get("message", "Tool error")}
        except Exception as exc:
            elapsed = int((time.perf_counter() - t0) * 1000)
            self.logs.append(
                {
                    "toolName": tool_name,
                    "inputArgs": input_args,
                    "outputSummary": {"error": str(exc)},
                    "status": "ERROR",
                    "durationMs": elapsed,
                }
            )
            return {"error": str(exc)}

    async def get_order_details(self, order_number: str) -> dict[str, Any]:
        return await self._call("GET", f"/orders/{order_number}", "get_order_details", {"orderNumber": order_number})

    async def get_payment_status(self, order_number: str) -> dict[str, Any]:
        return await self._call("GET", f"/payments/{order_number}", "get_payment_status", {"orderNumber": order_number})

    async def get_shipment_status(self, order_number: str) -> dict[str, Any]:
        return await self._call("GET", f"/shipments/{order_number}", "get_shipment_status", {"orderNumber": order_number})

    async def get_inventory_status(self, low_only: bool = False) -> dict[str, Any]:
        qs = "?lowOnly=true" if low_only else ""
        return await self._call("GET", f"/inventory{qs}", "get_inventory_status", {"lowOnly": low_only})

    async def get_customer_details(self, identifier: str) -> dict[str, Any]:
        return await self._call("GET", f"/customers/{identifier}", "get_customer_details", {"identifier": identifier})

    async def get_sales_summary(self) -> dict[str, Any]:
        return await self._call("GET", "/analytics/summary", "get_sales_summary", {})

    async def search_products(self, query: str) -> dict[str, Any]:
        return await self._call("GET", f"/products/search?q={query}", "search_products", {"query": query})

    async def find_payment_mismatches(self) -> dict[str, Any]:
        return await self._call("GET", "/orders/payment-mismatches", "find_payment_mismatches", {})

    async def create_inventory_alert(self, variant_id: str) -> dict[str, Any]:
        return await self._call("POST", "/inventory-alerts", "create_inventory_alert", {"variantId": variant_id}, {"variantId": variant_id})

    async def create_support_ticket(self, subject: str, description: str, order_id: str | None = None, priority: str = "MEDIUM") -> dict[str, Any]:
        body: dict[str, Any] = {"subject": subject, "description": description, "priority": priority}
        if order_id:
            body["orderId"] = order_id
        return await self._call("POST", "/support-tickets", "create_support_ticket", body, body)

    async def recommend_order_action(self, order_number: str, recommendation: str) -> dict[str, Any]:
        self.logs.append(
            {
                "toolName": "recommend_order_action",
                "inputArgs": {"orderNumber": order_number, "recommendation": recommendation},
                "outputSummary": {"recorded": True},
                "status": "SUCCESS",
                "durationMs": 1,
            }
        )
        return {"orderNumber": order_number, "recommendation": recommendation}

    async def request_order_cancellation(self, order_id: str, order_number: str, reason: str) -> dict[str, Any]:
        body = {
            "runId": self.run_id,
            "requestedByUserId": self.user_id,
            "actionType": "CANCEL_ORDER",
            "targetType": "Order",
            "targetId": order_id,
            "payload": {"orderNumber": order_number, "reason": reason},
            "rationale": f"AI proposed cancellation for {order_number}: {reason}",
        }
        res = await self._call("POST", "/approval-requests", "request_order_cancellation", body, body)
        if "approval" in res:
            self.has_pending_approvals = True
            self.logs[-1]["status"] = "BLOCKED_FOR_APPROVAL"
        return res

    async def propose_sensitive_action(self, action_type: str, target_type: str, target_id: str, payload: dict[str, Any], rationale: str) -> dict[str, Any]:
        body = {
            "runId": self.run_id,
            "requestedByUserId": self.user_id,
            "actionType": action_type,
            "targetType": target_type,
            "targetId": target_id,
            "payload": payload,
            "rationale": rationale,
        }
        res = await self._call("POST", "/approval-requests", f"propose_{action_type.lower()}", body, body)
        if "approval" in res:
            self.has_pending_approvals = True
            self.logs[-1]["status"] = "BLOCKED_FOR_APPROVAL"
        return res
