from __future__ import annotations

import hmac
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from .agent import build_investigation_graph
from .config import ANTHROPIC_API_KEY, INTERNAL_SERVICE_TOKEN
from .tools import ShopPilotToolClient

app = FastAPI(title="ShopPilot AI Operations Agent", version="0.1.0")


class InvestigateRequest(BaseModel):
    runId: str
    tenantId: str
    tenantName: str
    currency: str = "INR"
    userId: str
    role: str
    conversationId: str
    prompt: str


def verify_internal_token(token: str | None) -> None:
    if not token or not hmac.compare_digest(token, INTERNAL_SERVICE_TOKEN):
        raise HTTPException(status_code=401, detail="Invalid internal service token")


@app.get("/internal/ai/health")
async def health():
    return {
        "service": "ai-agent",
        "status": "healthy",
        "providerMode": "CLAUDE" if ANTHROPIC_API_KEY else "LOCAL_MOCK",
    }


@app.post("/internal/ai/investigate")
async def investigate(
    req: InvestigateRequest,
    x_internal_service_token: str | None = Header(default=None),
):
    verify_internal_token(x_internal_service_token)

    tool_client = ShopPilotToolClient(
        tenant_id=req.tenantId,
        user_id=req.userId,
        run_id=req.runId,
    )
    compiled = build_investigation_graph(tool_client)

    final_state = await compiled.ainvoke(
        {
            "prompt": req.prompt,
            "tenant_name": req.tenantName,
            "currency": req.currency,
            "intent": "",
            "order_number": None,
            "collected": {},
            "response": "",
            "provider_mode": "CLAUDE" if ANTHROPIC_API_KEY else "LOCAL_MOCK",
            "tokens_used": 0,
        }
    )

    return {
        "response": final_state["response"],
        "providerMode": final_state["provider_mode"],
        "tokensUsed": final_state["tokens_used"],
        "toolExecutions": tool_client.logs,
        "hasPendingApprovals": tool_client.has_pending_approvals,
    }
