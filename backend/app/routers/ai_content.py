"""Admin document triage, indexing diagnostics and text extraction."""

import asyncio
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from slowapi import Limiter

from app import admin_extraction, ai_admission, ai_triage
from app.auth import verify_admin
from app.db import supabase

router = APIRouter()


def get_real_ip(request: Request) -> str:
    # Only the ASGI server may resolve headers from trusted proxy peers.
    return request.client.host if request.client else "unknown"


limiter = Limiter(key_func=get_real_ip)


def _document_or_404(document_id: int, columns: str) -> dict:
    response = (
        supabase.table("documents")
        .select(columns)
        .eq("id", document_id)
        .limit(1)
        .execute()
    )
    rows = response.data if isinstance(response.data, list) else []
    if not rows:
        raise HTTPException(status_code=404, detail="Document not found.")
    return rows[0]


async def _paid_admin(request: Request, admin: dict = Depends(verify_admin)):
    request.state.ai_actor = admin["id"]
    return admin


class TriageRequest(BaseModel):
    client_request_id: UUID


async def _triage_document(document_id: int):
    doc = await asyncio.to_thread(_document_or_404, document_id, ai_triage.FIELDS)
    if doc["status"] not in {"pending", "approved"}:
        raise HTTPException(409, "Triage requires a pending or approved document.")
    return doc


@router.get("/{document_id}/ai-content/triage")
@limiter.limit("30/minute")
async def triage_status(request: Request, document_id: int, admin: dict = Depends(verify_admin)):
    try:
        return await ai_triage.status(supabase, await _triage_document(document_id))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "Document diagnostics unavailable.") from None


@router.post("/{document_id}/ai-content/triage")
@ai_admission.limiter.limit("10/minute")
async def run_triage(
    request: Request, document_id: int, payload: TriageRequest, admin: dict = Depends(_paid_admin),
):
    try:
        return await ai_triage.generate(
            supabase, await _triage_document(document_id), admin["id"], payload.client_request_id,
        )
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "Could not complete document triage.") from None


@router.post("/{document_id}/ai-content/re-extract")
@limiter.limit("3/minute")
async def re_extract(request: Request, document_id: int, admin: dict = Depends(verify_admin)):
    try:
        return await admin_extraction.re_extract(supabase, await _triage_document(document_id))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "Could not re-extract document text.") from None
