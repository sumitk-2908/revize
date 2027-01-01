"""Route and authorization checks for the admin triage API."""

from types import SimpleNamespace
from unittest.mock import patch

import pytest
from jose import jwt

from app.auth import verify_token
from app.main import app

ADMIN_ID = "11111111-2222-3333-4444-555555555555"


@pytest.fixture(autouse=True)
def clear_overrides():
    yield
    app.dependency_overrides.clear()


def test_bulk_status_still_resolves_after_the_ai_content_mount(test_client):
    """/bulk-status only works because its shape differs from /{id}/status."""
    response = test_client.patch(
        "/api/v1/documents/bulk-status", json={"document_ids": [1], "status": "approved"}
    )

    # 401 means it reached bulk_update_document_status and stopped at auth.
    # 404/405 would mean the mount stole the route.
    assert response.status_code == 401


def test_document_delete_still_resolves(test_client):
    assert test_client.delete("/api/v1/documents/12").status_code == 401


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/v1/documents/12/ai-content/triage"),
        ("post", "/api/v1/documents/12/ai-content/triage"),
        ("post", "/api/v1/documents/12/ai-content/re-extract"),
    ],
)
def test_every_ai_content_route_is_mounted(test_client, method, path):
    response = test_client.request(method.upper(), path, json={})
    assert response.status_code == 401, response.text


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/v1/documents/12/ai-content"),
        ("post", "/api/v1/documents/12/ai-content/generate"),
        ("put", "/api/v1/documents/12/ai-content"),
        ("post", "/api/v1/documents/12/ai-content/publish"),
        ("delete", "/api/v1/documents/12/ai-content/1?kind=summary"),
    ],
)
def test_legacy_study_content_routes_are_removed(test_client, method, path):
    assert test_client.request(method, path).status_code == 404


def _aal_token(aal: str) -> str:
    # assert_aal2 reads claims without verifying the signature because Supabase has
    # already authenticated the token. Use a structurally valid JWT so this test
    # remains compatible with python-jose's stricter claim decoder.
    return jwt.encode({"aal": aal}, "test-secret", algorithm="HS256")


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/v1/documents/12/ai-content/triage"),
        ("post", "/api/v1/documents/12/ai-content/triage"),
        ("post", "/api/v1/documents/12/ai-content/re-extract"),
    ],
)
@patch("app.auth.supabase")
def test_aal1_admin_is_refused_on_every_endpoint(mock_auth_supabase, test_client, method, path):
    """A real admin without TOTP verification gets nothing, read included."""
    mock_auth_supabase.table().select().eq().execute.return_value = SimpleNamespace(data=[{"id": 1}])
    app.dependency_overrides[verify_token] = lambda: {
        "id": ADMIN_ID,
        "raw_jwt": _aal_token("aal1"),
    }

    response = test_client.request(method, path)

    assert response.status_code == 403
    assert "AAL2" in response.json()["detail"]
