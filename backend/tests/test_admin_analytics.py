from unittest.mock import Mock

import pytest

from app import ai_telemetry
from app.auth import verify_token
from app.main import app

PATH = "/api/v1/admin/analytics/ai"
REQUEST_ID = "e64657b5-3e39-4c67-84be-a8516c7dac43"


@pytest.fixture
def admin_session(monkeypatch, mock_auth_header_generator):
    db = Mock()
    monkeypatch.setattr("app.auth.supabase", db)

    def set_user(aal="aal2", is_admin=True):
        db.table().select().eq().execute.return_value.data = [{"id": 1}] if is_admin else []
        app.dependency_overrides[verify_token] = lambda: {
            "id": "admin-user",
            "raw_jwt": mock_auth_header_generator(aal),
        }

    yield set_user
    app.dependency_overrides.pop(verify_token, None)


def test_ai_analytics_requires_authentication(test_client, monkeypatch):
    read = Mock()
    monkeypatch.setattr(ai_telemetry, "get_usage_summary", read)
    assert test_client.post(PATH, json={}).status_code == 401
    read.assert_not_called()


@pytest.mark.parametrize(("aal", "is_admin"), [("aal1", True), ("aal2", False)])
def test_ai_analytics_requires_admin_with_mfa(test_client, admin_session, monkeypatch, aal, is_admin):
    admin_session(aal, is_admin)
    read = Mock()
    monkeypatch.setattr(ai_telemetry, "get_usage_summary", read)
    assert test_client.post(PATH, json={}).status_code == 403
    read.assert_not_called()


def test_ai_analytics_returns_allowlisted_error_fields(test_client, admin_session, monkeypatch):
    admin_session()
    rpc = Mock()
    monkeypatch.setattr(ai_telemetry.supabase, "rpc", rpc)
    rpc.return_value.execute.return_value.data = {
        "days": 7,
        "generated_at": "2026-12-27T10:00:00Z",
        "coverage_started_at": None,
        "totals": {
            "actions": 1,
            "successful_actions": 0,
            "failed_actions": 1,
            "throttled_actions": 0,
            "interrupted_actions": 0,
            "successful_fallbacks": 0,
            "attempts": 1,
            "legacy_attempts": 0,
            "failed_attempts": 1,
            "throttled_attempts": 0,
            "priced_attempts": 0,
            "reported_usage_attempts": 0,
            "first_token_p50_ms": None,
            "first_token_p95_ms": None,
            "latency_p50_ms": None,
            "latency_p95_ms": None,
        },
        "by_feature": [{"feature": "quiz", "actions": 1}],
        "by_provider": [],
        "daily": [],
        "monthly": {"month_start": "2026-12-01", "charged_tokens": 120, "reserved_tokens": 10},
        "recent_errors": [
            {"request_id": REQUEST_ID, "code": "timeout", "message": "raw provider response"}
        ],
    }

    response = test_client.post(PATH, json={"days": 7})
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.json()["recent_errors"] == [{"request_id": REQUEST_ID, "code": "timeout"}]
    assert response.json()["totals"]["first_token_p50_ms"] is None
    rpc.assert_called_once_with("get_ai_usage_summary", {"p_days": 7})


def test_ai_analytics_rejects_unsupported_window(test_client, admin_session, monkeypatch):
    admin_session()
    read = Mock()
    monkeypatch.setattr(ai_telemetry, "get_usage_summary", read)
    assert test_client.post(PATH, json={"days": 5}).status_code == 422
    read.assert_not_called()


@pytest.mark.parametrize("bad_rpc", [None, {"generated_at": "2026-12-27T10:00:00Z"}])
def test_ai_analytics_reports_unavailable_instead_of_empty_metrics(
    test_client, admin_session, monkeypatch, bad_rpc
):
    admin_session()
    rpc = Mock()
    monkeypatch.setattr(ai_telemetry.supabase, "rpc", rpc)
    if bad_rpc is None:
        rpc.return_value.execute.side_effect = RuntimeError("raw provider response")
    else:
        rpc.return_value.execute.return_value.data = bad_rpc

    response = test_client.post(PATH, json={})
    assert response.status_code == 503
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.json() == {"detail": "AI usage analytics are unavailable."}
