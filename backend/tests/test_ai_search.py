"""API and fallback tests for POST /api/v1/ai/search/hybrid."""

from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from app import ai_admission, llm
from app.auth import verify_token
from app.main import app
from app.routers import ai_search
from fastapi import HTTPException

ENDPOINT = "/api/v1/ai/search/hybrid"
ACTOR = str(uuid4())


@pytest.fixture
def setup(monkeypatch):
    state = SimpleNamespace(
        rpc_calls=[],
        rows=[
            {
                "document_id": 11,
                "title": "Queue Notes",
                "subject": "Data Structures",
                "module_id": None,
                "category": "syllabus",
                "slug": None,
                "snippet_content": "filler " * 80 + "Queue operations use FIFO ordering.",
                "page_number": 3,
                "source_start": 0,
                "source_end": 100,
                "score": 0.032,
                "match_type": "keyword",
            }
        ],
        rpc_error=None,
    )
    db = MagicMock()

    def rpc(name, params):
        state.rpc_calls.append((name, params))
        if state.rpc_error and "p_query_embedding" in params:
            raise state.rpc_error
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=state.rows))

    db.rpc.side_effect = rpc
    monkeypatch.setattr(ai_search, "supabase", db)
    monkeypatch.setattr(ai_search.settings, "AI_HYBRID_SEARCH_ENABLED", True)
    monkeypatch.setattr(llm, "embedding_profile", lambda: None)
    app.dependency_overrides[verify_token] = lambda: {"id": ACTOR}
    yield state
    app.dependency_overrides.pop(verify_token, None)


def test_status_and_auth_boundary(test_client, monkeypatch):
    monkeypatch.setattr(ai_search.settings, "AI_HYBRID_SEARCH_ENABLED", True)
    status = test_client.get("/api/v1/ai/status").json()
    assert status["hybrid_search"] is True
    assert "embeddings" not in status
    assert test_client.post(ENDPOINT, json={"query": "fifo queue"}).status_code == 401


def test_disabled_flag_returns_503(test_client, setup, monkeypatch):
    monkeypatch.setattr(ai_search.settings, "AI_HYBRID_SEARCH_ENABLED", False)
    assert test_client.post(ENDPOINT, json={"query": "fifo queue"}).status_code == 503


@pytest.mark.parametrize(
    "payload",
    [
        {"query": "a"},
        {"query": "x" * 257},
        {"query": "bad\x00query"},
        {"query": "fifo", "category": "invalid"},
        {"query": "fifo", "limit": 0},
        {"query": "fifo", "limit": 21},
    ],
)
def test_request_validation(test_client, setup, payload):
    assert test_client.post(ENDPOINT, json=payload).status_code == 422


def test_disabled_embeddings_fall_back_to_keyword(test_client, setup):
    res = test_client.post(ENDPOINT, json={"query": "fifo", "limit": 8})
    assert res.status_code == 200
    assert res.headers["cache-control"] == "private, no-store"
    body = res.json()
    assert body["mode"] == "keyword"
    assert body["fallback_reason"] == "disabled"
    assert len(body["items"]) == 1
    item = body["items"][0]
    assert item["document_id"] == 11
    assert item["module_id"] is None
    assert item["slug"] is None
    assert item["page_number"] == 3
    assert item["match_type"] == "keyword"
    assert "FIFO" in item["snippet"]
    assert "p_query_embedding" not in setup.rpc_calls[0][1]


def test_quota_exhausted_falls_back_to_keyword(test_client, setup, monkeypatch):
    monkeypatch.setattr(llm, "embedding_profile", lambda: "openai:text-embedding-3-small:v1:1536")

    async def deny(**kwargs):
        raise HTTPException(429, "limit")

    monkeypatch.setattr(ai_admission, "reserve", deny)
    res = test_client.post(ENDPOINT, json={"query": "fifo queue"})
    assert res.status_code == 200
    assert res.json()["mode"] == "keyword"
    assert res.json()["fallback_reason"] == "quota_exceeded"


def test_provider_failure_falls_back_to_keyword(test_client, setup, monkeypatch):
    monkeypatch.setattr(llm, "embedding_profile", lambda: "openai:text-embedding-3-small:v1:1536")

    class FakeAction:
        from contextlib import asynccontextmanager

        @asynccontextmanager
        async def active(self):
            yield

    async def reserve(**kwargs):
        return FakeAction()

    async def fail_embed(texts, *, feature="embeddings"):
        return None

    monkeypatch.setattr(ai_admission, "reserve", reserve)
    monkeypatch.setattr(llm, "embed_texts", fail_embed)
    res = test_client.post(ENDPOINT, json={"query": "fifo queue"})
    assert res.status_code == 200
    assert res.json()["mode"] == "keyword"
    assert res.json()["fallback_reason"] == "unavailable"


def test_hybrid_mode_and_lexical_schema_fallback(test_client, setup, monkeypatch):
    monkeypatch.setattr(llm, "embedding_profile", lambda: "openai:text-embedding-3-small:v1:1536")
    setup.rows[0]["match_type"] = "hybrid"

    class FakeAction:
        from contextlib import asynccontextmanager

        @asynccontextmanager
        async def active(self):
            yield

    async def reserve(**kwargs):
        assert kwargs["feature"] == "query_embedding"
        assert kwargs.get("document_id") is None
        return FakeAction()

    async def embed(texts, *, feature="embeddings"):
        assert feature == "query_embedding"
        return [[1.0] + [0.0] * 1535]

    monkeypatch.setattr(ai_admission, "reserve", reserve)
    monkeypatch.setattr(llm, "embed_texts", embed)

    res = test_client.post(ENDPOINT, json={"query": "fifo queue", "category": "syllabus"})
    assert res.status_code == 200
    assert res.json()["mode"] == "hybrid"
    assert res.json()["fallback_reason"] is None
    assert setup.rpc_calls[0][1]["p_embedding_profile"] == "openai:text-embedding-3-small:v1:1536"
    assert setup.rpc_calls[0][1]["p_category"] == "syllabus"

    setup.rpc_error = RuntimeError("function signature mismatch")
    res_fallback = test_client.post(ENDPOINT, json={"query": "fifo queue"})
    assert res_fallback.status_code == 200
    assert res_fallback.json()["mode"] == "keyword"
    assert res_fallback.json()["fallback_reason"] == "unavailable"


def test_burst_rate_limit(test_client, setup):
    for _ in range(10):
        assert test_client.post(ENDPOINT, json={"query": "fifo"}).status_code == 200
    assert test_client.post(ENDPOINT, json={"query": "fifo"}).status_code == 429


@pytest.mark.asyncio
async def test_embedding_backfill_requires_confirm_paid(monkeypatch):
    from scripts import backfill_document_embeddings as script

    monkeypatch.setattr(llm, "embedding_profile", lambda: "openai:text-embedding-3-small:v1:1536")
    args = SimpleNamespace(
        dry_run=False,
        confirm_paid=False,
        document_id=None,
        cursor=None,
        limit=5,
        batch_size=16,
        force=False,
        actor_id=uuid4(),
    )
    assert await script._run(args) == 2

    monkeypatch.setattr(llm, "embedding_profile", lambda: None)
    args.dry_run = True
    assert await script._run(args) == 2
