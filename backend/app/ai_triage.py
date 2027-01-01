"""Service-only document diagnostics and advisory classification."""

import asyncio
import json
import re
from datetime import datetime, timezone

from fastapi import HTTPException
from fastapi.responses import JSONResponse

from app import ai_admission, llm
from app.ai_duplicates import find_duplicates
from app.config import settings
from app.llm_budget import STRUCTURED_INPUT, STRUCTURED_OUTPUT

FIELDS = (
    "id,title,subject,module_id,category,status,content_text,ai_revision,"
    "file_url,file_sha256,extraction_pages,extraction_partial,page_count"
)
SUGGESTION = (
    "suggested_subject,suggested_module,suggested_category,suggested_tags,"
    "confidence,reasoning,model,created_at,sampled"
)


def metadata(doc):
    return {key: doc.get(key) for key in ("title", "subject", "module_id", "category")}


def catalog(db):
    rows = (
        db.table("subjects")
        .select("name,is_non_module,modules(module_number)")
        .execute()
        .data
    )
    return {
        row["name"]: []
        if row["is_non_module"]
        else sorted(
            m["module_number"] for m in row["modules"] if m["module_number"] > 0
        )
        for row in rows
    }


def shortlist(subjects, doc):
    # Leave room for evidence within the structured request's byte budget.
    terms = set(
        re.findall(r"\w+", (doc["title"] + " " + doc["content_text"][:2000]).casefold())
    )

    def rank(name):
        words = re.findall(r"\w+", name.casefold())
        return (name == doc["subject"], len(terms.intersection(words)), name)

    choices = {}
    remaining = 1000
    for name in sorted(subjects, key=rank, reverse=True):
        cost = len(json.dumps({name: subjects[name]}).encode()) + 6
        if cost <= remaining:
            choices[name] = subjects[name]
            remaining -= cost
    return choices


def resolve(data, subjects):
    name = data["suggested_subject"]
    if name and name not in subjects:
        matches = [s for s in subjects if s.casefold() == name.strip().casefold()]
        name = matches[0] if len(matches) == 1 else None
    data["suggested_subject"] = name or None
    if data["suggested_module"] not in subjects.get(name, []):
        data["suggested_module"] = None
    return data


def extraction(doc):
    pages = doc.get("extraction_pages")
    numbered = [p for p in pages or [] if p["page_number"] is not None]
    missing = (
        [p["page_number"] for p in numbered if not p["text"].strip()]
        if numbered
        else None
    )
    scores = [p["confidence"] for p in pages or [] if p.get("confidence") is not None]
    return {
        "has_text": bool((doc.get("content_text") or "").strip()),
        "partial": doc["extraction_partial"],
        "pages_total": max(len(numbered), doc.get("page_count") or 0) or None,
        "pages_with_text": len(numbered) - len(missing) if numbered else None,
        "unreadable_pages": missing,
        "ocr_confidence": round(sum(scores) / len(scores), 1) if scores else None,
    }


def index_state(db, doc, has_text):
    if doc["status"] != "approved":
        return "approval_required", None
    if not has_text:
        return "missing_text", None
    jobs = (
        db.table("document_generations")
        .select("source_revision,state")
        .eq("document_id", doc["id"])
        .in_("state", ["active", "queued", "building", "failed"])
        .execute()
        .data
    )
    current = {j["state"] for j in jobs if j["source_revision"] == doc["ai_revision"]}
    if "active" in current:
        return "ready", True
    fresh = False if any(j["state"] == "active" for j in jobs) else None
    if current.intersection({"queued", "building"}):
        return "pending", fresh
    return ("failed" if "failed" in current else "unavailable"), fresh


def diagnostics(db, doc):
    info = extraction(doc)
    state, fresh = index_state(db, doc, info["has_text"])
    rows = (
        db.table("document_ai_triage")
        .select(SUGGESTION)
        .eq("document_id", doc["id"])
        .eq("source_revision", doc["ai_revision"])
        .execute()
        .data
    )
    return dict(
        info,
        index_status=state,
        source_current=fresh,
        enabled=settings.AI_TRIAGE_ENABLED,
        configured=llm.task_configured("triage"),
        suggestion=resolve(rows[0], catalog(db)) if rows else None,
    )


async def status(db, doc):
    result = await asyncio.to_thread(diagnostics, db, doc)
    result["duplicates"] = await find_duplicates(db, doc)
    return result


def save(db, doc, result, request_id):
    data = resolve(result.data.model_dump(mode="json"), catalog(db))
    row = dict(
        data,
        request_id=request_id,
        document_id=doc["id"],
        source_revision=doc["ai_revision"],
        source_metadata=metadata(doc),
        model=result.model,
        sampled=result.sampled,
        created_at=datetime.now(timezone.utc).isoformat(),
    )
    try:
        db.table("document_ai_triage").upsert(row, on_conflict="document_id").execute()
    except Exception as exc:
        if getattr(exc, "code", None) == "40001":
            raise HTTPException(
                409, "Triage request is stale. Refresh before retrying."
            ) from None
        raise


async def generate(db, doc, actor, request_id):
    if not settings.AI_TRIAGE_ENABLED or not llm.task_configured("triage"):
        raise HTTPException(503, "AI triage is unavailable.")
    if not (doc.get("content_text") or "").strip():
        raise HTTPException(422, "No searchable text. Try re-extraction first.")
    subjects = shortlist(await asyncio.to_thread(catalog, db), doc)
    if not subjects:
        raise HTTPException(503, "Subject catalog unavailable.")
    action = await ai_admission.reserve(
        actor_id=actor,
        client_request_id=request_id,
        feature="triage",
        document_id=doc["id"],
        source_revision=doc["ai_revision"],
        tokens=STRUCTURED_INPUT + STRUCTURED_OUTPUT,
        payload=metadata(doc),
    )
    if isinstance(action, dict):
        if action["state"] in ("reserved", "dispatched"):
            return JSONResponse({"message": "Triage in progress."}, status_code=202)
        if action["state"] == "success":
            return {"message": "Triage already completed."}
        raise HTTPException(409, "Previous attempt failed. Retry with a new request.")
    async with action.active():
        result = await llm.triage_document(
            title=doc["title"][:200],
            content_text=doc["content_text"],
            subjects=subjects,
            current_subject=doc["subject"],
            current_category=doc["category"],
        )
        if isinstance(result, llm.LLMFailure):
            if result.code == "rate_limited":
                raise ai_admission.throttled(delay=result.retry_after or 60)
            raise HTTPException(502, "The model returned no usable classification.")
        await asyncio.to_thread(save, db, doc, result, action.request_id)
        action.settled = True
    return {"message": "Suggestions saved for review."}
