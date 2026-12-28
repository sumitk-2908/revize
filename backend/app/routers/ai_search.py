"""Authenticated hybrid (lexical + optional semantic) document search."""

from typing import Literal
from uuid import UUID, uuid4

from app import ai_admission, llm, rag
from app.config import settings
from app.db import supabase
from app.routers import ai_assistant as assistant
from app.routers.documents import DocCategory
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter()

SNIPPET_WIDTH = 260
FallbackReason = Literal["disabled", "quota_exceeded", "unavailable"]
MatchMode = Literal["keyword", "semantic", "hybrid"]


class HybridSearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    request_id: UUID | None = None
    query: str = Field(min_length=2, max_length=256, pattern=r"^[^\x00]+$")
    category: DocCategory | None = None
    subject: str | None = Field(None, min_length=1, max_length=120, pattern=r"^[^\x00]+$")
    limit: int = Field(12, strict=True, ge=1, le=20)


class HybridSearchItem(BaseModel):
    document_id: int
    title: str
    subject: str | None = None
    module_id: int | None = None
    category: str
    slug: str | None = None
    snippet: str
    page_number: int | None = None
    score: float
    match_type: MatchMode


class HybridSearchResponse(BaseModel):
    mode: MatchMode
    fallback_reason: FallbackReason | None = None
    items: list[HybridSearchItem]


def _call_search_rpc(params: dict) -> list[dict]:
    data = supabase.rpc("search_documents_hybrid", params).execute().data
    return data if isinstance(data, list) else []


async def _embed_query(
    actor: str,
    payload: HybridSearchRequest,
) -> tuple[str | None, str | None, FallbackReason | None]:
    profile = llm.embedding_profile()
    if profile is None:
        return None, None, "disabled"

    request_id = payload.request_id or uuid4()
    reserved_tokens = len(payload.query.encode("utf-8")) + 32
    try:
        action = await ai_admission.reserve(
            actor_id=actor,
            client_request_id=request_id,
            feature="query_embedding",
            tokens=reserved_tokens,
            payload={
                "query": payload.query,
                "category": payload.category.value if payload.category else None,
                "subject": payload.subject,
                "limit": payload.limit,
            },
        )
    except HTTPException as exc:
        return None, None, "quota_exceeded" if exc.status_code == 429 else "unavailable"

    if isinstance(action, dict):
        return None, None, "quota_exceeded"

    try:
        async with action.active():
            vectors = await llm.embed_texts([payload.query], feature="query_embedding")
            if not vectors:
                return None, None, "unavailable"
            return llm.format_pgvector(vectors[0]), profile, None
    except HTTPException as exc:
        return None, None, "quota_exceeded" if exc.status_code == 429 else "unavailable"
    except ValueError:
        return None, None, "unavailable"


def _format_item(row: dict, query: str) -> HybridSearchItem | None:
    doc_id = row.get("document_id")
    title = row.get("title")
    category = row.get("category")
    match_type = row.get("match_type")
    if (
        type(doc_id) is not int
        or not isinstance(title, str)
        or not isinstance(category, str)
        or match_type not in ("keyword", "semantic", "hybrid")
    ):
        return None
    raw_snippet = row.get("snippet_content")
    snippet_source = raw_snippet if isinstance(raw_snippet, str) else title
    _, snippet = rag.excerpt_window(snippet_source, query, SNIPPET_WIDTH)
    page = row.get("page_number")
    page_number = page if type(page) is int and page >= 1 else None
    raw_score = row.get("score")
    score = float(raw_score) if type(raw_score) in (int, float) else 0.0
    return HybridSearchItem(
        document_id=doc_id,
        title=title,
        subject=row.get("subject") if isinstance(row.get("subject"), str) else None,
        module_id=row.get("module_id") if type(row.get("module_id")) is int else None,
        category=category,
        slug=row.get("slug") if isinstance(row.get("slug"), str) else None,
        snippet=snippet,
        page_number=page_number,
        score=score,
        match_type=match_type,
    )


def _overall_mode(embedding_used: bool, items: list[HybridSearchItem]) -> MatchMode:
    if not embedding_used:
        return "keyword"
    types = {item.match_type for item in items}
    if "hybrid" in types or ("keyword" in types and "semantic" in types):
        return "hybrid"
    if types == {"semantic"}:
        return "semantic"
    return "keyword"


@router.post("/search/hybrid", response_model=HybridSearchResponse)
@ai_admission.limiter.limit("10/minute")
async def hybrid_search(
    request: Request,
    payload: HybridSearchRequest,
    actor: str = Depends(assistant.student),
) -> HybridSearchResponse:
    if not settings.AI_HYBRID_SEARCH_ENABLED:
        raise HTTPException(503, "Hybrid search unavailable.")

    vector_literal, profile, fallback_reason = await _embed_query(actor, payload)
    base_params = {
        "p_query_text": payload.query,
        "p_subject": payload.subject,
        "p_category": payload.category.value if payload.category else None,
        "p_match_count": payload.limit,
        "p_rrf_k": 60,
    }

    rows: list[dict]
    if vector_literal is not None and profile is not None:
        vector_params = {
            **base_params,
            "p_query_embedding": vector_literal,
            "p_embedding_profile": profile,
        }
        try:
            rows = await assistant._db(lambda: _call_search_rpc(vector_params))
        except HTTPException:
            # Lexical-only schemas reject vector arguments; degrade cleanly.
            vector_literal = None
            fallback_reason = "unavailable"
            rows = await assistant._db(lambda: _call_search_rpc(base_params))
    else:
        rows = await assistant._db(lambda: _call_search_rpc(base_params))

    items = [item for row in rows if (item := _format_item(row, payload.query)) is not None]
    mode = _overall_mode(vector_literal is not None, items)
    return HybridSearchResponse(mode=mode, fallback_reason=fallback_reason, items=items)
