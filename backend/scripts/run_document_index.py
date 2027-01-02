"""Run one bounded OCR and lexical batch on a dedicated Postgres session."""

import asyncio
import os
import shutil
from contextlib import redirect_stderr, redirect_stdout
from urllib.parse import quote

import httpx
import psycopg
from app import storage
from app.file_types import OCR_PENDING_METHOD, spec_for_filename
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from scripts.backfill_document_text import _reextract

from scripts import backfill_document_chunks as chunks

OCR_LIMIT = 5
CHUNK_LIMIT = 10

# Wrap once in the same query. A replacement is eligible even if its
# predecessor was unsupported or exhausted its retries.
OCR_SCAN = """
select d.id,d.file_url,d.file_sha256,d.ai_revision,d.content_text,
       d.extraction_pages,d.extraction_partial
from public.documents d
left join public.document_ocr_attempts a
  on a.document_id=d.id and a.source_revision=d.ai_revision
where d.status='approved' and
  (d.extraction_pages is null or d.extraction_pages @> %s)
  and (a.document_id is null or (a.outcome <> 'unsupported' and a.attempts < %s))
order by (d.id <= %s::integer), d.id limit %s
"""


def save_extraction(db, row, payload):
    return (
        db.execute(
            """update public.documents
           set content_text=%s, extraction_pages=%s, extraction_partial=%s
           where id=%s and status='approved' and ai_revision=%s""",
            (
                payload["content_text"],
                Jsonb(payload["extraction_pages"]),
                payload["extraction_partial"],
                row["id"],
                row["ai_revision"],
            ),
        ).rowcount
        == 1
    )


async def download_verified_source(key, limit):
    # Construct every request from the provisioned origin. Never follow redirects.
    async with (
        httpx.AsyncClient(timeout=30, follow_redirects=False, trust_env=False) as client,
        client.stream("GET", storage.public_url_for(quote(key))) as response,
    ):
        response.raise_for_status()
        data = bytearray()
        async for block in response.aiter_bytes():
            if len(data) + len(block) > limit:
                raise ValueError("Source exceeds upload limit")
            data.extend(block)
        return bytes(data)


async def process_ocr(db, row):
    spec = spec_for_filename(storage.key_from_public_url(row["file_url"]))
    supported = spec and spec.kind in {"pdf", "text", "image"}
    # Commit before downloading. Even a hard timeout consumes one attempt
    # and the next run starts beyond the offending file.
    with db.transaction():
        db.execute(
            "update public.document_index_worker_state set ocr_cursor=%s", (row["id"],)
        )
        claimed = db.execute(
            """insert into public.document_ocr_attempts as a
               (document_id,source_revision,attempts,outcome)
               select id,ai_revision,1,%s from public.documents
               where id=%s and ai_revision=%s and status='approved'
               on conflict (document_id) do update set
                 attempts=case when a.source_revision=excluded.source_revision
                            then a.attempts+1 else 1 end,
                 source_revision=excluded.source_revision, outcome=excluded.outcome""",
            ("running" if supported else "unsupported", row["id"], row["ai_revision"]),
        ).rowcount
    if not claimed or not supported:
        return "skipped"

    outcome = "failed"
    if row["file_sha256"]:
        outcome = await _reextract(
            row,
            False,
            save=lambda r, p: save_extraction(db, r, p),
            download=download_verified_source,
        )
    statement = (
        "update public.document_ocr_attempts set outcome='failed'"
        if outcome == "failed"
        else "delete from public.document_ocr_attempts"
    )
    db.execute(
        statement + " where document_id=%s and source_revision=%s",
        (row["id"], row["ai_revision"]),
    )
    return outcome


def health(db):
    return db.execute(
        """
        select last_success_at,
          coalesce(last_success_at < now()-interval '1 hour',true) as overdue,
          (select count(*) from public.document_generations
           where state='building' and available_at<=now()) as expired_leases,
          (select count(*) from public.document_generations where state='failed') as failed_chunks,
          (select count(*) from public.document_ocr_attempts a join public.documents d
             on d.id=a.document_id and d.ai_revision=a.source_revision
           where d.status='approved' and a.outcome<>'unsupported' and a.attempts >= %s)
             as exhausted_ocr
        from public.document_index_worker_state
    """,
        (chunks.MAX_ATTEMPTS,),
    ).fetchone()


async def run(db, target):
    # Session lock is released on disconnect, including runner cancellation.
    if not db.execute(
        "select pg_try_advisory_lock(hashtext('revize.document-index')) as ok"
    ).fetchone()["ok"]:
        raise RuntimeError("Worker already running")
    try:
        return await run_locked(db, target)
    finally:
        db.execute("select pg_advisory_unlock(hashtext('revize.document-index'))")


async def run_locked(db, target):
    state = db.execute(
        """
        update public.document_index_worker_state set last_started_at=now(),
          last_finished_at=null, last_error_code='in_progress'
        where target=%s and r2_origin=%s returning ocr_cursor
    """,
        (target, storage.R2_PUBLIC_URL),
    ).fetchone()
    if not state:
        raise RuntimeError("Unregistered database target")
    processed = failed = 0
    error = "worker_error"
    try:
        before = health(db)
        print("Before batch", before, flush=True)
        if before["overdue"] or before["expired_leases"]:
            print("::warning::Index worker overdue or expired leases detected")
        rows = db.execute(
            OCR_SCAN,
            (
                Jsonb([{"method": OCR_PENDING_METHOD}]),
                chunks.MAX_ATTEMPTS,
                state["ocr_cursor"],
                OCR_LIMIT,
            ),
        ).fetchall()
        # Public Actions logs should contain only aggregate information.
        with redirect_stdout(None), redirect_stderr(None):
            for row in rows:
                failed += await process_ocr(db, row) == "failed"
                processed += 1
            docs = db.execute(
                chunks.SCAN,
                {
                    "doc": None,
                    "cursor": None,
                    "force": False,
                    "resume": False,
                    "version": chunks.CHUNKER_VERSION,
                    "limit": CHUNK_LIMIT,
                },
            ).fetchall()
            for doc in docs:
                job = chunks.claim(db, doc["id"])
                if job:
                    failed += chunks.build(db, job) == "failed"
                    processed += 1
        error = "document_failed" if failed else None
    finally:
        db.execute(
            """
            update public.document_index_worker_state set last_finished_at=now(),
              processed_count=%s, failed_count=%s, last_error_code=%s,
              last_success_at=case when %s::text is null then now() else last_success_at end
        """,
            (processed, failed, error, error),
        )
    after = health(db)
    print("After batch", after, "operations", processed, "failed", failed)
    if after["failed_chunks"] or after["exhausted_ocr"]:
        print("::warning::Index jobs have exhausted their retries")
    return int(bool(failed))


def main():
    required = ("INDEX_DATABASE_URL", "INDEX_TARGET", "R2_PUBLIC_URL")
    if not all(os.getenv(k) for k in required) or not shutil.which("tesseract"):
        print("Missing worker credentials or Tesseract")
        return 1
    try:
        with psycopg.connect(
            os.environ["INDEX_DATABASE_URL"],
            row_factory=dict_row,
            autocommit=True,
            connect_timeout=15,
            sslmode="require",
        ) as db:
            return asyncio.run(run(db, os.environ["INDEX_TARGET"]))
    except Exception as exc:  # noqa: BLE001 - never emit credentials in public logs
        print(
            "Index worker failed. Check target, grants and worker state.",
            type(exc).__name__,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
