"""API and fallback tests for POST /api/v1/ai/search/hybrid."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, call
from uuid import UUID, uuid4

import pytest
from app import ai_admission, llm
from app.auth import verify_token
from app.config import Settings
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
    query = state.keyword = MagicMock()
    db.table.return_value.select.return_value = query
    for method in ("eq", "or_", "order", "range"):
        getattr(query, method).return_value = query
    query.execute.return_value.data = [
        {"id": 11, "title": "FIFO Experiments", "category": "notes", "subject": "Queues"}
    ]
    monkeypatch.setattr(ai_search.settings, "AI_SEARCH_PILOT_USER_IDS", frozenset({UUID(ACTOR)}))
    monkeypatch.setattr(ai_search, "supabase", db)
    monkeypatch.setattr(ai_search.settings, "AI_HYBRID_SEARCH_ENABLED", True)
    monkeypatch.setattr(llm, "embedding_profile", lambda: None)
    app.dependency_overrides[verify_token] = lambda: {"id": ACTOR}
    yield state
    app.dependency_overrides.pop(verify_token, None)


def test_pilot_allowlist_from_environment(monkeypatch):
    monkeypatch.setenv("AI_SEARCH_PILOT_USER_IDS", f'["{ACTOR}"]')
    assert Settings(_env_file=None).AI_SEARCH_PILOT_USER_IDS == {UUID(ACTOR)}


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
    assert item["page_number"] is None
    assert item["match_type"] == "keyword"
    assert "FIFO" in item["snippet"]
    assert not setup.rpc_calls
    setup.keyword.range.assert_called_once_with(0, 7)


@pytest.mark.parametrize("pilots", [frozenset(), frozenset({uuid4()})])
def test_nonpilot_uses_ordinary_filters_without_spending(test_client, setup, monkeypatch, pilots):
    monkeypatch.setattr(ai_search.settings, "AI_SEARCH_PILOT_USER_IDS", pilots)
    monkeypatch.setattr(llm, "embedding_profile", lambda: "configured")
    reserve, embed = AsyncMock(), AsyncMock()
    monkeypatch.setattr(ai_admission, "reserve", reserve)
    monkeypatch.setattr(llm, "embed_texts", embed)
    response = test_client.post(
        ENDPOINT, json={"query": "xperim", "category": "notes", "subject": "Queues"}
    )
    assert response.status_code == 200
    assert response.json()["items"][0]["title"] == "FIFO Experiments"
    assert response.json()["fallback_reason"] == "disabled"
    reserve.assert_not_called()
    embed.assert_not_called()
    assert not setup.rpc_calls
    assert setup.keyword.eq.call_args_list == [
        call("status", "approved"), call("category", "notes"), call("subject", "Queues")
    ]
    predicate = setup.keyword.or_.call_args.args[0]
    assert 'title.ilike."*xperim*"' in predicate
    assert 'subject.ilike."*xperim*"' in predicate
    assert 'content_tsv.fts(english)."xperim:*"' in predicate
    setup.keyword.order.assert_called_once_with("created_at", desc=True)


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
    assert res.json()["items"][0]["page_number"] == 3
    assert "FIFO" in res.json()["items"][0]["snippet"]
    setup.keyword.execute.assert_not_called()
    assert res.json()["fallback_reason"] is None
    assert setup.rpc_calls[0][1]["p_embedding_profile"] == "openai:text-embedding-3-small:v1:1536"
    assert setup.rpc_calls[0][1]["p_category"] == "syllabus"

    setup.rpc_error = RuntimeError("function signature mismatch")
    res_fallback = test_client.post(ENDPOINT, json={"query": "fifo queue"})
    assert res_fallback.status_code == 200
    assert res_fallback.json()["mode"] == "keyword"
    assert res_fallback.json()["fallback_reason"] == "unavailable"
    setup.keyword.execute.assert_called_once()
    assert len(setup.rpc_calls) == 2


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
