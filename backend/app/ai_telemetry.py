"""Best-effort provider attempt telemetry and administrative reporting."""

import logging
from decimal import Decimal
from typing import Any

from app.config import settings
from app.db import supabase

logger = logging.getLogger(__name__)

# USD per million input and output tokens, with the price list's effective date.
_MODEL_PRICES = {
    ("groq", "openai/gpt-oss-20b"): ("2026-12-27", Decimal("0.17"), Decimal("0.36")),
    ("groq", "openai/gpt-oss-120b"): ("2026-12-27", Decimal("0.33"), Decimal("0.71")),
    ("openai", "text-embedding-3-small"): ("2026-12-27", Decimal("0.02"), Decimal(0)),
    ("openai", "text-embedding-3-large"): ("2026-12-27", Decimal("0.13"), Decimal(0)),
}
_ERROR_CODES = frozenset(
    {
        "cancelled",
        "interrupted",
        "invalid_output",
        "rate_limited",
        "rejected",
        "timeout",
        "truncated",
        "unavailable",
    }
)


def estimate_cost_usd(
    provider: str,
    model: str,
    prompt_tokens: int | None,
    completion_tokens: int | None,
) -> float | None:
    """Estimate list-price cost for known models with sufficient usage data."""
    pricing = _MODEL_PRICES.get((provider, model))
    if pricing is None:
        return None
    _, input_rate, output_rate = pricing
    if any(
        (bool(rate) if tokens is None else type(tokens) is not int or tokens < 0)
        for rate, tokens in ((input_rate, prompt_tokens), (output_rate, completion_tokens))
    ):
        return None
    return float(
        ((prompt_tokens or 0) * input_rate + (completion_tokens or 0) * output_rate) / 1_000_000
    )


def log_ai_usage(
    *,
    request_id: str,
    attempt_number: int,
    feature: str,
    provider: str,
    model: str,
    status: str,
    is_fallback: bool = False,
    user_id: str | None = None,
    document_id: int | None = None,
    prompt_tokens: int | None = None,
    completion_tokens: int | None = None,
    total_tokens: int | None = None,
    latency_ms: int | None = None,
    error_code: str | None = None,
) -> None:
    """Persist a provider attempt without exposing database errors or AI inputs."""
    if total_tokens is None and prompt_tokens is not None and completion_tokens is not None:
        total_tokens = prompt_tokens + completion_tokens

    pricing = _MODEL_PRICES.get((provider, model))
    row: dict[str, Any] = {
        "request_id": request_id,
        "attempt_number": attempt_number,
        "user_id": user_id,
        "document_id": document_id,
        "feature": feature,
        "provider": provider,
        "model": model,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
        "latency_ms": latency_ms,
        "status": status,
        "is_fallback": is_fallback,
        "error_code": (
            error_code if error_code in _ERROR_CODES or error_code is None else "unknown_error"
        ),
        "usage_source": (
            "provider"
            if any(
                tokens is not None
                for tokens in (prompt_tokens, completion_tokens, total_tokens)
            )
            else "unknown"
        ),
        "price_version": pricing[0] if pricing else None,
        "estimated_cost_usd": estimate_cost_usd(
            provider, model, prompt_tokens, completion_tokens
        ),
    }

    try:
        supabase.table("ai_usage_logs").insert(row).execute()
    except Exception:  # noqa: BLE001 - Reporting failures must not affect inference.
        logger.warning("Could not write AI usage log")


def get_usage_summary(days: int = 30) -> dict[str, Any] | None:
    """Return current usage metrics, or None when the report is unavailable."""
    bounded_days = max(1, min(int(days), 365))
    try:
        data = supabase.rpc("get_ai_usage_summary", {"p_days": bounded_days}).execute().data
    except Exception:  # noqa: BLE001 - The report is unavailable for any database failure.
        logger.warning("Could not read AI usage summary")
        return None
    if not isinstance(data, dict) or not data.get("generated_at"):
        return None
    return {
        **data,
        "monthly_token_budget": settings.AI_MONTHLY_TOKEN_BUDGET,
        "daily_user_limit": settings.AI_DAILY_REQUEST_LIMIT_PER_USER,
    }
