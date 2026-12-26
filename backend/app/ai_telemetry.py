"""AI observability helpers: cost estimation, usage logging, and daily quotas.

All writes here are best-effort so a missing migration or transient database
issue never breaks a student's study request.
"""

from datetime import datetime, timezone
from typing import Any

from app.config import settings
from app.db import supabase

# Approximate per-million-token pricing (USD) for dashboard cost estimation.
# Entries match by substring against the returned model identifier.
_MODEL_PRICING_PER_M: tuple[tuple[str, float, float], ...] = (
    ("deepseek-v4.1-flash", 0.15, 0.60),
    ("deepseek-flash", 0.15, 0.60),
    ("deepseek-v4-flash", 0.15, 0.60),
    ("gpt-oss-20b", 0.075, 0.30),
    ("gpt-oss-120b", 0.15, 0.60),
    ("text-embedding-3-small", 0.02, 0.0),
    ("text-embedding-3-large", 0.13, 0.0),
)


def estimate_cost_usd(
    model: str | None,
    prompt_tokens: int | None,
    completion_tokens: int | None,
) -> float | None:
    """Estimate USD cost for one LLM call, or None when pricing is unknown."""
    if not model:
        return None
    normalized = model.lower()
    for needle, input_rate, output_rate in _MODEL_PRICING_PER_M:
        if needle in normalized:
            in_cost = (max(0, prompt_tokens or 0) / 1_000_000) * input_rate
            out_cost = (max(0, completion_tokens or 0) / 1_000_000) * output_rate
            return round(in_cost + out_cost, 6)
    return None


def log_ai_usage(
    *,
    feature: str,
    provider: str,
    model: str,
    status: str,
    user_id: str | None = None,
    document_id: int | None = None,
    prompt_tokens: int | None = None,
    completion_tokens: int | None = None,
    total_tokens: int | None = None,
    latency_ms: int | None = None,
    error_code: str | None = None,
) -> None:
    """Persist one row to `ai_usage_logs`. Never raises."""
    if total_tokens is None and (prompt_tokens is not None or completion_tokens is not None):
        total_tokens = (prompt_tokens or 0) + (completion_tokens or 0)

    row: dict[str, Any] = {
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
        "error_code": error_code[:120] if error_code else None,
        "estimated_cost_usd": estimate_cost_usd(model, prompt_tokens, completion_tokens),
    }

    try:
        supabase.table("ai_usage_logs").insert(row).execute()
    except Exception as exc:
        print(f"Warning: could not write ai_usage_logs ({feature}): {exc}")


_QUOTA_FEATURES = ("rag_chat", "tutor_explain", "tutor_practice", "tutor_grade")


def check_user_daily_quota(user_id: str | None) -> tuple[bool, int, int]:
    """Check today's UTC live-AI request count against the configured limit.

    Returns ``(allowed, used_today, daily_limit)``. Fails open if the usage
    table has not been migrated yet so a schema rollout never locks students out.
    """
    limit = max(1, int(settings.AI_DAILY_REQUEST_LIMIT_PER_USER))
    if not user_id:
        return False, 0, limit

    start_of_day = datetime.now(timezone.utc).replace(
        hour=0, minute=0, second=0, microsecond=0
    ).isoformat()

    try:
        response = (
            supabase.table("ai_usage_logs")
            .select("id", count="exact")
            .eq("user_id", user_id)
            .in_("feature", list(_QUOTA_FEATURES))
            .in_("status", ["success", "fallback"])
            .gte("created_at", start_of_day)
            .execute()
        )
        used = int(response.count or 0)
        return used < limit, used, limit
    except Exception as exc:
        print(f"Warning: quota check skipped (ai_usage_logs unavailable): {exc}")
        return True, 0, limit


def get_usage_summary(days: int = 30) -> dict[str, Any]:
    """Return aggregated AI observability metrics from `get_ai_usage_summary`."""
    bounded_days = max(1, min(int(days), 365))
    try:
        response = supabase.rpc("get_ai_usage_summary", {"p_days": bounded_days}).execute()
        data = response.data
        if isinstance(data, dict):
            data["monthly_token_budget"] = settings.AI_MONTHLY_TOKEN_BUDGET
            data["daily_user_limit"] = settings.AI_DAILY_REQUEST_LIMIT_PER_USER
            return data
    except Exception as exc:
        print(f"Warning: get_ai_usage_summary RPC failed: {exc}")

    return {
        "days": bounded_days,
        "monthly_token_budget": settings.AI_MONTHLY_TOKEN_BUDGET,
        "daily_user_limit": settings.AI_DAILY_REQUEST_LIMIT_PER_USER,
        "totals": {
            "total_requests": 0,
            "success_count": 0,
            "fallback_count": 0,
            "error_count": 0,
            "rate_limited_count": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "total_tokens": 0,
            "estimated_cost_usd": 0.0,
            "avg_latency_ms": 0,
            "p95_latency_ms": 0,
        },
        "by_feature": [],
        "by_provider": [],
        "daily": [],
        "recent_events": [],
    }
