"""Re-extract approved documents from R2 with page-level provenance.

Run from the backend directory with the Supabase and R2 environment loaded.
The default selection includes legacy rows with no provenance and files with
deferred OCR. Use --include-partial to retry other incomplete extractions.
"""

import argparse
import asyncio
import hashlib
import json
from dataclasses import dataclass

from app.file_types import OCR_PENDING_METHOD, extract_document, spec_for_filename
from app.storage import download_from_r2, key_from_public_url

_BATCH_SIZE = 25
_FIELDS = "id,file_url,file_sha256,ai_revision,content_text,extraction_pages,extraction_partial"
# Quote the JSON array as one PostgREST filter value inside or().
_DEFERRED_OCR = "extraction_pages.cs." + json.dumps(json.dumps([{"method": OCR_PENDING_METHOD}]))


@dataclass
class BackfillCounts:
    ready: int = 0
    partial: int = 0
    empty: int = 0
    skipped: int = 0
    failed: int = 0


async def backfill(
    limit: int | None = None,
    only_null: bool = False,
    *,
    include_partial: bool = False,
    document_id: int | None = None,
    after_id: int | None = None,
    dry_run: bool = False,
) -> BackfillCounts:
    from app.db import supabase

    counts = BackfillCounts()
    selected = 0
    cursor = after_id
    while limit is None or selected < limit:
        batch_size = _BATCH_SIZE if limit is None else min(_BATCH_SIZE, limit - selected)
        query = supabase.table("documents").select(_FIELDS).eq("status", "approved")
        if only_null:
            query = query.is_("content_text", "null")
        else:
            additional = "extraction_partial.eq.true" if include_partial else _DEFERRED_OCR
            query = query.or_(f"extraction_pages.is.null,{additional}")
        if document_id is not None:
            query = query.eq("id", document_id)
        if cursor is not None:
            query = query.gt("id", cursor)
        rows = query.order("id").limit(batch_size).execute().data or []
        for row in rows:
            outcome = await _reextract(row, dry_run)
            setattr(counts, outcome, getattr(counts, outcome) + 1)
        if len(rows) < batch_size:
            break
        selected += len(rows)
        cursor = rows[-1]["id"]
    return counts


def _save(row, payload):
    from app.db import supabase

    updated = (
        supabase.table("documents")
        .update(payload)
        .eq("id", row["id"])
        .eq("status", "approved")
        .eq("ai_revision", row["ai_revision"])
        .select("id")
        .execute()
    )
    return bool(updated.data)


async def _reextract(row: dict, dry_run: bool, *, save=None, download=None) -> str:
    document_id = row["id"]
    key = key_from_public_url(row.get("file_url"))
    spec = spec_for_filename(key)
    if not key or spec is None or spec.kind not in {"pdf", "text", "image"}:
        print(f"skip {document_id}: unsupported or non-R2 URL")
        return "skipped"

    try:
        data = await download(key, spec.max_bytes) if download else await download_from_r2(key)
        if row["file_sha256"] and hashlib.sha256(data).hexdigest() != row["file_sha256"]:
            print(f"failed {document_id}: stored file checksum differs from document")
            return "failed"

        result = await asyncio.to_thread(extract_document, spec, data, max_ocr_pages=None)
        if not (result.content_text or "").strip() and (row["content_text"] or "").strip():
            print(f"failed {document_id}: re-extraction found no text, retaining existing content")
            return "failed"

        payload = {
            "content_text": result.content_text,
            "extraction_pages": result.pages,
            "extraction_partial": result.partial,
        }
        if save is not None and any(page.get("method") == OCR_PENDING_METHOD for page in result.pages or []):
            return "failed"
        if all(row[field] == value for field, value in payload.items()):
            print(f"skip {document_id}: extraction unchanged")
            return "skipped"

        if not dry_run and not (save or _save)(row, payload):
            print(f"skip {document_id}: document changed during extraction")
            return "skipped"

        outcome = "partial" if result.partial else "ready" if (result.content_text or "").strip() else "empty"
        prefix = "would update" if dry_run else "updated"
        print(f"{prefix} {document_id}: {outcome}, {len(result.content_text or '')} chars")
        return outcome
    except Exception as error:  # noqa: BLE001 - continue the backfill after a document fails
        print(f"failed {document_id}: {type(error).__name__}")
        return "failed"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, help="Only process the first N eligible rows")
    parser.add_argument("--only-null", action="store_true", help="Only process rows whose content is NULL")
    parser.add_argument("--include-partial", action="store_true", help="Retry all partial extractions")
    parser.add_argument("--document-id", type=int, help="Process a single approved document")
    parser.add_argument("--after-id", type=int, help="Resume after this document ID")
    parser.add_argument("--dry-run", action="store_true", help="Extract and report without changing rows")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    if args.only_null and args.include_partial:
        parser.error("--only-null and --include-partial are mutually exclusive")
    counts = asyncio.run(
        backfill(
            args.limit,
            args.only_null,
            include_partial=args.include_partial,
            document_id=args.document_id,
            after_id=args.after_id,
            dry_run=args.dry_run,
        )
    )
    print(
        f"Backfill complete: {counts.ready} ready, {counts.partial} partial, "
        f"{counts.empty} without readable text, {counts.skipped} skipped, {counts.failed} failed"
    )


if __name__ == "__main__":
    main()
