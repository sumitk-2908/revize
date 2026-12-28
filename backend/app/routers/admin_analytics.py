import logging
from datetime import date, datetime
from typing import Literal
from uuid import UUID

from app import ai_telemetry
from app.auth import verify_admin
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ValidationError

router = APIRouter()
logger = logging.getLogger(__name__)
ReportingDays = Literal[7, 30, 90]
NO_STORE = {"Cache-Control": "private, no-store"}


class UsageTotals(BaseModel):
    actions: int
    successful_actions: int
    failed_actions: int
    throttled_actions: int
    interrupted_actions: int
    successful_fallbacks: int
    first_token_p50_ms: int | None
    first_token_p95_ms: int | None
    latency_p50_ms: int | None
    latency_p95_ms: int | None
    attempts: int
    legacy_attempts: int
    failed_attempts: int
    throttled_attempts: int
    priced_attempts: int
    reported_usage_attempts: int


class FeatureUsage(BaseModel):
    feature: str
    actions: int


class ModelUsage(BaseModel):
    provider: str
    model: str
    attempts: int
    failures: int
    throttles: int
    successful_fallbacks: int


class DailyCost(BaseModel):
    day: date
    estimated_cost_usd: float | None
    unpriced_attempts: int


class MonthlyConsumption(BaseModel):
    month_start: date
    charged_tokens: int
    reserved_tokens: int


class UsageError(BaseModel):
    request_id: UUID | None
    code: Literal[
        "cancelled",
        "interrupted",
        "timeout",
        "unavailable",
        "rate_limited",
        "rejected",
        "invalid_output",
        "truncated",
        "quota_exceeded",
        "budget_exceeded",
        "unknown_error",
    ]


class UsageSummary(BaseModel):
    days: ReportingDays
    generated_at: datetime
    coverage_started_at: datetime | None
    totals: UsageTotals
    by_feature: list[FeatureUsage]
    by_provider: list[ModelUsage]
    daily: list[DailyCost]
    monthly: MonthlyConsumption
    recent_errors: list[UsageError]
    monthly_token_budget: int
    daily_user_limit: int


class ReportRequest(BaseModel):
    days: ReportingDays = 30


# Existing service workers cache GET API responses. This report is private.
@router.post("/analytics/ai", dependencies=[Depends(verify_admin)])
def get_ai_usage(request: ReportRequest, response: Response) -> UsageSummary:
    data = ai_telemetry.get_usage_summary(request.days)
    if data is not None:
        try:
            summary = UsageSummary.model_validate(data)
            if summary.days == request.days:
                response.headers.update(NO_STORE)
                return summary
        except ValidationError:
            logger.warning("AI usage summary has an invalid format")

    raise HTTPException(
        status_code=503, detail="AI usage analytics are unavailable.", headers=NO_STORE
    )
