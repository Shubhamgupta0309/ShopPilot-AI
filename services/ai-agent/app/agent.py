from __future__ import annotations

import json
import re
from typing import Any, TypedDict
from anthropic import AsyncAnthropic
from langgraph.graph import END, StateGraph
from .config import ANTHROPIC_API_KEY, ANTHROPIC_MODEL
from .tools import ShopPilotToolClient


class AgentState(TypedDict):
    prompt: str
    tenant_name: str
    currency: str
    intent: str
    order_number: str | None
    collected: dict[str, Any]
    response: str
    provider_mode: str
    tokens_used: int


CLAUDE_TOOLS = [
    {
        "name": "get_order_details",
        "description": "Fetch order details, line items, and customer info by orderNumber (e.g. ORD-1024).",
        "input_schema": {
            "type": "object",
            "properties": {"order_number": {"type": "string"}},
            "required": ["order_number"],
        },
    },
    {
        "name": "get_payment_status",
        "description": "Fetch payment status and failure reasons for an orderNumber.",
        "input_schema": {
            "type": "object",
            "properties": {"order_number": {"type": "string"}},
            "required": ["order_number"],
        },
    },
    {
        "name": "get_shipment_status",
        "description": "Fetch shipment tracking number, carrier status, delay reason, and events for an orderNumber.",
        "input_schema": {
            "type": "object",
            "properties": {"order_number": {"type": "string"}},
            "required": ["order_number"],
        },
    },
    {
        "name": "get_inventory_status",
        "description": "Retrieve inventory stock levels across variants; set low_only=true for low-stock items.",
        "input_schema": {
            "type": "object",
            "properties": {"low_only": {"type": "boolean"}},
        },
    },
    {
        "name": "find_payment_mismatches",
        "description": "Find orders where payment failed or has payment inconsistencies.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "get_sales_summary",
        "description": "Get workspace sales totals, failed payment count, and delayed shipment count.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "search_products",
        "description": "Search catalog products and stock by keyword.",
        "input_schema": {
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
    },
    {
        "name": "get_customer_details",
        "description": "Fetch customer profile and order history by email, name, or ID.",
        "input_schema": {
            "type": "object",
            "properties": {"identifier": {"type": "string"}},
            "required": ["identifier"],
        },
    },
    {
        "name": "create_inventory_alert",
        "description": "Create an open low-stock alert for a variantId.",
        "input_schema": {
            "type": "object",
            "properties": {"variant_id": {"type": "string"}},
            "required": ["variant_id"],
        },
    },
    {
        "name": "create_support_ticket",
        "description": "Create an internal support ticket for an order or customer issue.",
        "input_schema": {
            "type": "object",
            "properties": {
                "subject": {"type": "string"},
                "description": {"type": "string"},
                "order_id": {"type": "string"},
                "priority": {"type": "string", "enum": ["LOW", "MEDIUM", "HIGH", "URGENT"]},
            },
            "required": ["subject", "description"],
        },
    },
    {
        "name": "request_order_cancellation",
        "description": "Propose an order cancellation for human approval (never auto-executes).",
        "input_schema": {
            "type": "object",
            "properties": {
                "order_id": {"type": "string"},
                "order_number": {"type": "string"},
                "reason": {"type": "string"},
            },
            "required": ["order_id", "order_number", "reason"],
        },
    },
]


async def dispatch_tool(client: ShopPilotToolClient, name: str, args: dict[str, Any]) -> dict[str, Any]:
    if name == "get_order_details":
        return await client.get_order_details(args["order_number"])
    if name == "get_payment_status":
        return await client.get_payment_status(args["order_number"])
    if name == "get_shipment_status":
        return await client.get_shipment_status(args["order_number"])
    if name == "get_inventory_status":
        return await client.get_inventory_status(bool(args.get("low_only", False)))
    if name == "find_payment_mismatches":
        return await client.find_payment_mismatches()
    if name == "get_sales_summary":
        return await client.get_sales_summary()
    if name == "search_products":
        return await client.search_products(args["query"])
    if name == "get_customer_details":
        return await client.get_customer_details(args["identifier"])
    if name == "create_inventory_alert":
        return await client.create_inventory_alert(args["variant_id"])
    if name == "create_support_ticket":
        return await client.create_support_ticket(
            args["subject"], args["description"], args.get("order_id"), args.get("priority", "MEDIUM")
        )
    if name == "request_order_cancellation":
        return await client.request_order_cancellation(args["order_id"], args["order_number"], args["reason"])
    return {"error": f"Unknown tool {name}"}


def build_investigation_graph(tool_client: ShopPilotToolClient):
    async def classify_intent(state: AgentState) -> dict[str, Any]:
        prompt = state["prompt"]
        order_match = re.search(r"\bORD-\d+\b", prompt, re.IGNORECASE)
        order_number = order_match.group(0).upper() if order_match else None
        lower = prompt.lower()

        if "payment" in lower and ("fail" in lower or "inconsisten" in lower or "mismatch" in lower):
            intent = "PAYMENT_MISMATCH"
        elif order_number and ("delay" in lower or "why" in lower or "track" in lower or "status" in lower or "cancel" in lower):
            intent = "ORDER_DIAGNOSIS"
        elif "stock" in lower or "inventory" in lower or "low" in lower:
            intent = "LOW_STOCK"
        elif "customer" in lower:
            intent = "CUSTOMER_LOOKUP"
        else:
            intent = "GENERAL_OPS"

        return {"intent": intent, "order_number": order_number, "collected": {}}

    async def run_claude_or_deterministic(state: AgentState) -> dict[str, Any]:
        if ANTHROPIC_API_KEY:
            anthropic_client = AsyncAnthropic(api_key=ANTHROPIC_API_KEY)
            system_prompt = (
                f"You are ShopPilot AI Operations Agent for tenant '{state['tenant_name']}' (currency: {state['currency']}). "
                "Always inspect live business data via tools before answering. Never fabricate order IDs, stock counts, or payments. "
                "If a sensitive action (cancellation, refund, stock adjustment) is needed, submit an approval request rather than claiming it is executed."
            )
            messages: list[dict[str, Any]] = [{"role": "user", "content": state["prompt"]}]
            tokens_used = 0

            for _ in range(5):
                resp = await anthropic_client.messages.create(
                    model=ANTHROPIC_MODEL,
                    max_tokens=1024,
                    system=system_prompt,
                    tools=CLAUDE_TOOLS,  # type: ignore[arg-type]
                    messages=messages,  # type: ignore[arg-type]
                )
                tokens_used += (resp.usage.input_tokens or 0) + (resp.usage.output_tokens or 0)

                tool_uses = [block for block in resp.content if block.type == "tool_use"]
                if not tool_uses:
                    text_parts = [block.text for block in resp.content if block.type == "text"]
                    return {
                        "response": "\n".join(text_parts),
                        "provider_mode": "CLAUDE",
                        "tokens_used": tokens_used,
                    }

                messages.append({"role": "assistant", "content": resp.content})
                tool_results = []
                for tu in tool_uses:
                    result = await dispatch_tool(tool_client, tu.name, dict(tu.input))
                    tool_results.append(
                        {
                            "type": "tool_result",
                            "tool_use_id": tu.id,
                            "content": json.dumps(result),
                        }
                    )
                messages.append({"role": "user", "content": tool_results})

            return {
                "response": "Investigation reached tool step limit; review tool logs for details.",
                "provider_mode": "CLAUDE",
                "tokens_used": tokens_used,
            }

        # Explicit LOCAL_MOCK mode: deterministic LangGraph tool orchestration using REAL backend API data
        intent = state["intent"]
        order_number = state["order_number"]
        collected: dict[str, Any] = {}

        if intent == "ORDER_DIAGNOSIS" and order_number:
            ord_res = await tool_client.get_order_details(order_number)
            pay_res = await tool_client.get_payment_status(order_number)
            ship_res = await tool_client.get_shipment_status(order_number)
            inv_res = await tool_client.get_inventory_status(low_only=True)
            collected = {"order": ord_res, "payment": pay_res, "shipment": ship_res, "low_inventory": inv_res}

            order = ord_res.get("order")
            if not order:
                return {
                    "collected": collected,
                    "provider_mode": "LOCAL_MOCK",
                    "tokens_used": 0,
                    "response": f"[LOCAL_MOCK AI MODE] Could not find order {order_number} in {state['tenant_name']}.",
                }

            shipments = ship_res.get("shipments", [])
            payments = pay_res.get("payments", [])
            latest_ship = shipments[0] if shipments else None
            latest_pay = payments[0] if payments else None

            causes = []
            recommendations = []
            if latest_pay and latest_pay.get("status") == "FAILED":
                causes.append(f"Payment failed ({latest_pay.get('failureReason') or 'authorization declined'}).")
                recommendations.append("Notify customer to retry payment or propose order cancellation.")
            if latest_ship and latest_ship.get("status") == "DELAYED":
                causes.append(
                    f"Carrier shipment {latest_ship.get('trackingNumber')} is DELAYED: {latest_ship.get('delayReason') or 'transit hub delay'}."
                )
                recommendations.append("Send proactive delay apology notification and monitor carrier scan.")
                # Propose sensitive customer notification for human approval
                cust = order.get("customer") or {}
                if cust.get("email"):
                    await tool_client.propose_sensitive_action(
                        action_type="SEND_NOTIFICATION",
                        target_type="Order",
                        target_id=order["id"],
                        payload={
                            "recipient": cust["email"],
                            "subject": f"Shipping Delay Update for {order_number}",
                            "body": f"Hi {cust.get('fullName', 'Customer')}, your order {order_number} is currently delayed ({latest_ship.get('delayReason')}). We are prioritizing dispatch.",
                        },
                        rationale=f"Notify {cust['email']} about confirmed carrier delay on {order_number}",
                    )
            if not causes:
                causes.append(f"Order is in status '{order.get('status')}' with payment '{order.get('paymentStatus')}'.")
                recommendations.append("Continue standard fulfillment tracking.")

            if "cancel" in state["prompt"].lower():
                await tool_client.request_order_cancellation(
                    order["id"], order_number, "Operator requested cancellation assessment"
                )
                recommendations.append("Pending human approval created for order cancellation.")

            await tool_client.recommend_order_action(order_number, " ".join(recommendations))
            summary = (
                f"[LOCAL_MOCK AI MODE — Grounded in Live Workspace Data]\n"
                f"Order: {order_number} ({order.get('status')} / Payment: {order.get('paymentStatus')})\n"
                f"Root Cause: {' '.join(causes)}\n"
                f"Recommended Resolution: {' '.join(recommendations)}"
            )
            return {"collected": collected, "provider_mode": "LOCAL_MOCK", "tokens_used": 0, "response": summary}

        if intent == "LOW_STOCK":
            inv_res = await tool_client.get_inventory_status(low_only=True)
            variants = inv_res.get("variants", [])
            collected = {"low_stock": inv_res}
            if not variants:
                msg = f"[LOCAL_MOCK AI MODE] All variants in {state['tenant_name']} are above their low-stock thresholds."
            else:
                lines = []
                for v in variants:
                    pname = (v.get("product") or {}).get("name", "Product")
                    lines.append(
                        f"- {pname} ({v.get('sku')}): {v.get('stockQuantity')} units left (threshold: {v.get('lowStockThreshold')})"
                    )
                    await tool_client.create_inventory_alert(v["id"])
                msg = (
                    f"[LOCAL_MOCK AI MODE — Grounded in Live Workspace Data]\n"
                    f"Found {len(variants)} low-stock SKU(s) in {state['tenant_name']}:\n"
                    + "\n".join(lines)
                    + "\n\nRecommendation: Trigger restock purchase orders for the SKUs above."
                )
            return {"collected": collected, "provider_mode": "LOCAL_MOCK", "tokens_used": 0, "response": msg}

        if intent == "PAYMENT_MISMATCH":
            mismatch_res = await tool_client.find_payment_mismatches()
            orders = mismatch_res.get("orders", [])
            collected = {"mismatches": mismatch_res}
            if not orders:
                msg = f"[LOCAL_MOCK AI MODE] No orders with failed payments found in {state['tenant_name']}."
            else:
                lines = []
                for o in orders:
                    pays = o.get("payments") or []
                    reason = pays[0].get("failureReason") if pays else "Payment failed"
                    lines.append(
                        f"- {o.get('orderNumber')} (Status: {o.get('status')}, Payment: {o.get('paymentStatus')}): {reason}"
                    )
                msg = (
                    f"[LOCAL_MOCK AI MODE — Grounded in Live Workspace Data]\n"
                    f"Found {len(orders)} order(s) where payment failed after order creation:\n"
                    + "\n".join(lines)
                    + "\n\nRecommendation: Contact customer with retry checkout link or approve cancellation."
                )
            return {"collected": collected, "provider_mode": "LOCAL_MOCK", "tokens_used": 0, "response": msg}

        # General operations fallback using live sales summary & inventory
        summary_res = await tool_client.get_sales_summary()
        inv_res = await tool_client.get_inventory_status(low_only=True)
        low_count = len(inv_res.get("variants", []))
        msg = (
            f"[LOCAL_MOCK AI MODE — Grounded in Live Workspace Data]\n"
            f"Workspace Snapshot for {state['tenant_name']}:\n"
            f"- Total Orders: {summary_res.get('totalOrders', 0)}\n"
            f"- Paid Revenue (minor units): {summary_res.get('paidRevenueCents', 0)}\n"
            f"- Failed Payments: {summary_res.get('failedPayments', 0)}\n"
            f"- Delayed Shipments: {summary_res.get('delayedShipments', 0)}\n"
            f"- Low-Stock SKUs: {low_count}\n"
            f"Tip: Ask about a specific order (e.g. ORD-1024), low stock, or failed payments."
        )
        return {"collected": {"summary": summary_res}, "provider_mode": "LOCAL_MOCK", "tokens_used": 0, "response": msg}

    graph = StateGraph(AgentState)
    graph.add_node("classify_intent", classify_intent)
    graph.add_node("investigate", run_claude_or_deterministic)
    graph.set_entry_point("classify_intent")
    graph.add_edge("classify_intent", "investigate")
    graph.add_edge("investigate", END)
    return graph.compile()
