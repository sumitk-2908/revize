"""Retry text extraction for a document in the moderation workflow."""

import asyncio
import hashlib
import logging

from fastapi import HTTPException

from app import storage
from app.file_types import (
    OCR_PENDING_METHOD,
    extract_document,
    spec_for_filename,
    verify_magic_bytes,
    verify_payload,
)

logger = logging.getLogger(__name__)

# Admin retries can recover scans that exceeded the four-page upload budget.
_MAX_RETRY_OCR_PAGES = 8


async def re_extract(db, doc: dict) -> dict[str, str]:
    if doc["status"] not in {"pending", "approved"}:
        raise HTTPException(
            409, "Only pending or approved documents can be re-extracted."
        )
    if (doc["content_text"] or "").strip():
        raise HTTPException(409, "The document already has extracted text.")

    key = (
        storage.key_from_public_url(doc["file_url"]) if storage.R2_PUBLIC_URL else None
    )
    spec = spec_for_filename(key)
    if not key or spec is None or spec.kind not in {"pdf", "text", "image"}:
        raise HTTPException(422, "This stored file is unavailable for re-extraction.")

    try:
        data = await storage.download_from_r2(key)
    except Exception as error:
        logger.warning(
            "R2 download failed for document %s (%s)", doc["id"], type(error).__name__
        )
        raise HTTPException(502, "The stored file could not be downloaded.") from error

    expected_hash = doc["file_sha256"]
    if expected_hash and hashlib.sha256(data).hexdigest() != expected_hash:
        raise HTTPException(
            409, "The stored file does not match the document checksum."
        )
    if len(data) > spec.max_bytes or not verify_magic_bytes(spec, data):
        raise HTTPException(422, "The stored file is invalid for re-extraction.")

    try:
        verify_payload(spec, data)
        result = await asyncio.to_thread(
            extract_document, spec, data, max_ocr_pages=_MAX_RETRY_OCR_PAGES
        )
    except Exception as error:
        logger.warning(
            "Extraction failed for document %s (%s)", doc["id"], type(error).__name__
        )
        raise HTTPException(
            422, "Text extraction could not read the stored file."
        ) from error

    payload = {
        "content_text": result.content_text,
        "extraction_pages": result.pages,
        "extraction_partial": result.partial,
    }
    if any(doc[field] != value for field, value in payload.items()):
        try:
            update = (
                db.table("documents")
                .update(payload)
                .eq("id", doc["id"])
                .eq("status", doc["status"])
                # The revision covers file identity, text, and page provenance.
                .eq("ai_revision", doc["ai_revision"])
                .execute()
            )
        except Exception as error:
            logger.warning(
                "Extraction save failed for document %s (%s)",
                doc["id"],
                type(error).__name__,
            )
            raise HTTPException(
                500, "The extraction result could not be saved."
            ) from error
        if not update.data:
            raise HTTPException(409, "The document changed during re-extraction.")

    has_text = bool((result.content_text or "").strip())
    pages = result.pages or []
    if len(pages) > _MAX_RETRY_OCR_PAGES and any(
        page["method"] == OCR_PENDING_METHOD for page in pages
    ):
        outcome = (
            "Recovered some readable text."
            if has_text
            else "No readable text was recovered."
        )
        return {
            "message": f"{outcome} OCR was deferred for this PDF because it has more than {_MAX_RETRY_OCR_PAGES} pages."
        }
    if not has_text:
        return {"message": "Re-extraction found no readable text."}
    if result.partial:
        return {"message": "Re-extraction recovered text with incomplete coverage."}
    return {"message": "Re-extraction recovered readable text."}
