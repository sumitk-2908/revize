"""Short service-role transactions for paid AI. Never send source text to the ledger."""

import asyncio
import hashlib
import json
import math
import time
from contextlib import asynccontextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from uuid import UUID

from app.config import settings
from app.db import supabase
from fastapi import HTTPException, Request
from slowapi import Limiter


def _actor(request: Request) -> str:
    return request.state.ai_actor


limiter = Limiter(key_func=_actor, headers_enabled=False)
current: ContextVar["Action | None"] = ContextVar("ai_action", default=None)


def _limits():
    return {
        "student": settings.AI_DAILY_REQUEST_LIMIT_PER_USER,
        "admin": settings.AI_ADMIN_DAILY_LIMIT,
        "index": settings.AI_INDEX_DAILY_LIMIT,
        "search": settings.AI_SEARCH_DAILY_LIMIT_PER_USER,
        "search_rpm": settings.AI_SEARCH_RPM_PER_USER,
        "month": settings.AI_MONTHLY_TOKEN_BUDGET,
        "rpm": settings.AI_GROQ_RPM,
        "rpd": settings.AI_GROQ_RPD,
        "tpm": settings.AI_GROQ_TPM,
        "tpd": settings.AI_GROQ_TPD,
        "sarvam_month_inr": settings.SARVAM_MONTHLY_BUDGET_INR,
        "sarvam_total_inr": settings.SARVAM_TOTAL_BUDGET_INR,
        "sarvam_text_rate": settings.SARVAM_TEXT_MAX_INR_PER_MILLION,
        "sarvam_embedding_rate": settings.SARVAM_EMBEDDING_MAX_INR_PER_MILLION,
    }


def throttled(reset_at: str | None = None, delay: float = 60) -> HTTPException:
    now = datetime.now(timezone.utc)
    reset = (
        datetime.fromisoformat(reset_at) if reset_at else now + timedelta(seconds=delay)
    )
    return HTTPException(
        429,
        f"AI limit reached. Retry at {reset.isoformat()}.",
        headers={
            "Retry-After": str(max(1, math.ceil((reset - now).total_seconds()))),
            "X-RateLimit-Reset": str(math.ceil(reset.timestamp())),
        },
    )


async def _transition(op, **data):
    def run():
        return (
            supabase.rpc("ai_transition", {"p_op": op, "p_data": data}).execute().data
        )

    try:
        async with asyncio.timeout(2 if op in ("account", "finish") else 8):
            response = await asyncio.to_thread(run)
        if not isinstance(response, dict):
            raise TypeError
        if response.get("error") == "conflict":
            raise HTTPException(409, "Request ID or document revision changed.")
        if response.get("state") == "rate_limited" and op != "finish":
            if op == "dispatch" and data.get("provider") == "sarvam" and not response.get("reset_at"):
                raise HTTPException(429, "Sarvam spending limit reached.")
            raise throttled(response.get("reset_at"))
        return response
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - fail closed at the RPC boundary
        raise HTTPException(503, "AI admission unavailable.") from None


@dataclass
class Action:
    request_id: str
    actor_id: str
    document_id: int | None
    started: float = field(default_factory=time.monotonic)
    first_token_ms: int | None = None
    draft_id: str | None = None
    settled: bool = False

    def elapsed(self):
        return round((time.monotonic() - self.started) * 1000)

    def first_token(self):
        if self.first_token_ms is None:
            self.first_token_ms = self.elapsed()

    @asynccontextmanager
    async def active(self):
        token = current.set(self)
        outcome = "error"
        reset = None
        try:
            yield
            outcome = "success"
        except (asyncio.CancelledError, GeneratorExit):
            outcome = "cancelled"
            raise
        except HTTPException as exc:
            if exc.status_code == 429:
                outcome = "rate_limited"
                epoch = (exc.headers or {}).get("X-RateLimit-Reset")
                if epoch:
                    reset = datetime.fromtimestamp(int(epoch), timezone.utc).isoformat()
            raise
        finally:
            current.reset(token)
            if not self.settled:
                await self.finish(outcome, reset)

    async def save(self, draft: dict, model: str):
        result = await _transition(
            "save",
            id=self.request_id,
            draft=draft,
            model=model,
            latency_ms=self.elapsed(),
        )
        if not result.get("draft"):
            raise HTTPException(503, "Draft save unavailable.")
        self.draft_id = result["draft"]["id"]
        self.settled = True
        return result["draft"]

    async def dispatch(self, provider: str, model: str, tokens: int) -> int:
        result = await _transition(
            "dispatch",
            id=self.request_id,
            provider=provider,
            model=model,
            tokens=tokens,
            limits=_limits(),
        )
        number = result.get("attempt_number")
        if type(number) is not int or number < 1:
            raise HTTPException(503, "AI reservation unavailable.")
        return number

    async def account(self, attempt_number, usage):
        total = usage.get("total_tokens")
        parts = [usage.get(key) for key in ("prompt_tokens", "completion_tokens")]
        if all(type(x) is int and x >= 0 for x in parts):
            total = max(sum(parts), total or 0)
        if type(total) is not int or total < 0:
            return
        try:
            await _transition(
                "account",
                id=self.request_id,
                attempt_number=attempt_number,
                tokens=total,
            )
        except HTTPException:
            # Dispatch already charged the maximum.
            pass

    async def finish(self, state, reset_at=None):
        try:
            await _transition(
                "finish",
                id=self.request_id,
                state=state,
                reset_at=reset_at,
                latency_ms=self.elapsed(),
                first_token_ms=self.first_token_ms,
                draft_id=self.draft_id,
            )
        except HTTPException:
            # A lost response must not trigger a second inference. Expiry closes the lease.
            pass


async def reserve(
    *,
    actor_id: str,
    client_request_id: UUID,
    feature: str,
    tokens: int,
    payload: dict,
    document_id: int | None = None,
    source_revision: str | None = None,
    session_id: str | None = None,
):
    started = time.monotonic()
    identity = {
        "feature": feature,
        "document_id": document_id,
        "source_revision": source_revision,
        "session_id": session_id,
    }
    encoded = json.dumps(
        [identity, payload], sort_keys=True, separators=(",", ":")
    ).encode()
    result = await _transition(
        "reserve",
        actor_id=actor_id,
        client_request_id=str(client_request_id),
        **identity,
        fingerprint=hashlib.sha256(encoded).hexdigest(),
        tokens=tokens,
        limits=_limits(),
    )
    if result.get("repeat"):
        return result
    if result.get("state") != "reserved" or not result.get("id"):
        raise HTTPException(503, "AI admission unavailable.")
    return Action(result["id"], actor_id, document_id, started)
