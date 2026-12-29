from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from app import ai_telemetry


def test_cost_requires_an_exact_provider_model_pair_and_known_usage():
    priced = ai_telemetry.estimate_cost_usd

    assert priced("groq", "openai/gpt-oss-20b", 3000, 800) == 0.000798
    assert priced("groq", "openai/gpt-oss-120b", 3000, 800) == 0.001558
    assert priced("groq", "openai/gpt-oss-20b-copy", 3000, 800) is None
    assert priced("openai", "openai/gpt-oss-20b", 3000, 800) is None
    assert priced("groq", "openai/gpt-oss-20b", 3000, None) is None
    assert priced("groq", "openai/gpt-oss-20b", 0, 0) == 0
    assert priced("sarvam", "embeddinggemma-2", 100, None) is None


def test_log_leaves_missing_cost_and_token_fields_unknown(monkeypatch):
    db = Mock()
    monkeypatch.setattr(ai_telemetry, "supabase", db)
    ai_telemetry.log_ai_usage(
        request_id="request",
        attempt_number=2,
        provider="groq",
        model="openai/gpt-oss-20b",
        feature="summary",
        status="cancelled",
        prompt_tokens=123,
        error_code="cancelled",
    )

    row = db.table.return_value.insert.call_args.args[0]
    assert row["status"] == row["error_code"] == "cancelled"
    assert row["request_id"] == "request" and row["attempt_number"] == 2
    assert row["usage_source"] == "provider"
    assert row["price_version"] == "2026-12-27"
    assert row["estimated_cost_usd"] is row["completion_tokens"] is row["total_tokens"] is None


@pytest.mark.parametrize("feature", ["embeddings", "indexing", "query_embedding"])
def test_worker_actor_is_not_an_auth_user(monkeypatch, feature):
    db = Mock()
    monkeypatch.setattr(ai_telemetry, "supabase", db)
    ai_telemetry.log_ai_usage(
        request_id="request",
        attempt_number=1,
        provider="sarvam",
        model="embeddinggemma-2",
        feature=feature,
        status="success",
        user_id="actor",
    )
    row = db.table.return_value.insert.call_args.args[0]
    assert row["user_id"] == ("actor" if feature == "query_embedding" else None)


def test_log_only_records_known_error_codes(monkeypatch):
    db = Mock()
    monkeypatch.setattr(ai_telemetry, "supabase", db)
    ai_telemetry.log_ai_usage(
        request_id="request",
        attempt_number=1,
        provider="groq",
        model="openai/gpt-oss-20b",
        feature="summary",
        status="error",
        error_code="private provider response",
    )

    row = db.table.return_value.insert.call_args.args[0]
    assert row["error_code"] == "unknown_error"
    assert row["usage_source"] == "unknown"


@pytest.mark.parametrize("data", [None, {}, [], {"days": 30, "totals": {}}])
def test_summary_without_freshness_metadata_is_unavailable(monkeypatch, data):
    db = Mock()
    db.rpc.return_value.execute.return_value = SimpleNamespace(data=data)
    monkeypatch.setattr(ai_telemetry, "supabase", db)

    assert ai_telemetry.get_usage_summary(30) is None


def test_summary_retains_server_data_and_adds_limits(monkeypatch):
    db = Mock()
    data = {"generated_at": "2026-12-27T08:00:00Z", "days": 7}
    db.rpc.return_value.execute.return_value = SimpleNamespace(data=data)
    monkeypatch.setattr(ai_telemetry, "supabase", db)

    summary = ai_telemetry.get_usage_summary(7)

    db.rpc.assert_called_once_with("get_ai_usage_summary", {"p_days": 7})
    assert summary == {
        **data,
        "monthly_token_budget": ai_telemetry.settings.AI_MONTHLY_TOKEN_BUDGET,
        "daily_user_limit": ai_telemetry.settings.AI_DAILY_REQUEST_LIMIT_PER_USER,
    }
    assert "monthly_token_budget" not in data


def test_failed_summary_omits_database_error_details(monkeypatch, caplog):
    db = Mock()
    db.rpc.return_value.execute.side_effect = RuntimeError("private database input")
    monkeypatch.setattr(ai_telemetry, "supabase", db)

    assert ai_telemetry.get_usage_summary() is None
    assert "private database input" not in caplog.text
