"""Reconcile and build lexical indexes with a dedicated Postgres connection.

Run from backend with python -m scripts.backfill_document_chunks. Each invocation
processes one bounded batch. Schedule repeated runs without a cursor to drain
new and expired jobs. No embeddings or provider calls.
"""

import argparse
import os
from collections import Counter

import psycopg
from psycopg.rows import dict_row

from app.rag import CHUNKER_VERSION, chunk_document

MAX_ATTEMPTS = 3

# Reconcile missing generations as well as queued events. A terminal failure
# needs an explicit --resume. The cursor is exclusive and never a row offset.
SCAN = """
select d.id from public.documents d
where d.status='approved'
  and (%(doc)s::int is null or d.id=%(doc)s)
  and (%(cursor)s::int is null or d.id>%(cursor)s)
  and not exists (
    select 1 from public.document_generations g where g.document_id=d.id
    and g.state in ('queued','building') and g.available_at>now())
  and (%(force)s or exists (
    select 1 from public.document_generations g where g.document_id=d.id
    and (g.state in ('queued','building') or (%(resume)s and g.state='failed')))
    or not exists (
    select 1 from public.document_generations g where g.document_id=d.id
    and g.source_revision=d.ai_revision and g.chunker_version=%(version)s
    and g.state in ('active','empty','failed')))
order by d.id limit %(limit)s
"""


def claim(db, doc_id, *, force=False, resume=False):
    with db.transaction():
        doc = db.execute(
            """
            select id,ai_revision,content_text,extraction_pages,extraction_partial
            from public.documents where id=%s and status='approved'
            for update skip locked
        """,
            (doc_id,),
        ).fetchone()
        if not doc:
            return None
        jobs = db.execute(
            """
            select id,state,attempts,available_at<=clock_timestamp() as due,chunker_version
            from public.document_generations where document_id=%s and state<>'retired'
            for update
        """,
            (doc_id,),
        ).fetchall()
        job = next((j for j in jobs if j["state"] in ("queued", "building")), None)
        if job:
            if not job["due"]:
                return None
            if job["attempts"] >= MAX_ATTEMPTS:
                db.execute(
                    """
                    update public.document_generations set state='failed',lease=null
                    where id=%s
                """,
                    (job["id"],),
                )
                return None
            generation = job["id"]
        else:
            failed = any(j["state"] == "failed" for j in jobs)
            if not (force or (resume and failed)) and any(
                j["chunker_version"] == CHUNKER_VERSION for j in jobs
            ):
                return None
            db.execute(
                """
                update public.document_generations set state='retired',retired_at=now()
                where document_id=%s and state in ('failed','empty')
            """,
                (doc_id,),
            )
            generation = db.execute(
                """
                insert into public.document_generations
                  (document_id,source_revision,extraction_version,chunker_version)
                values (%s,%s,%s,%s) returning id
            """,
                (
                    doc_id,
                    doc["ai_revision"],
                    int(doc["extraction_pages"] is not None),
                    CHUNKER_VERSION,
                ),
            ).fetchone()["id"]
        token = db.execute(
            """
            update public.document_generations set state='building',lease=gen_random_uuid(),
              available_at=clock_timestamp()+interval '5 minutes',attempts=attempts+1,
              chunker_version=%s where id=%s returning lease
        """,
            (CHUNKER_VERSION, generation),
        ).fetchone()
        return dict(doc, generation=generation, **token)


def publish(db, job, chunks):
    """Stage and swap in one transaction, locking document before generation."""
    with db.transaction():
        current = db.execute(
            """
            select 1 from public.documents where id=%(id)s and status='approved'
              and ai_revision=%(ai_revision)s for update
        """,
            job,
        ).fetchone()
        if (
            not current
            or not db.execute(
                """
            select 1 from public.document_generations where id=%(generation)s
              and document_id=%(id)s and source_revision=%(ai_revision)s
              and state='building' and lease=%(lease)s and available_at>clock_timestamp()
            for update
        """,
                job,
            ).fetchone()
        ):
            return "skipped"
        if not chunks:
            if (job["content_text"] or "").strip():
                raise ValueError("Source text was lost during chunking")
            db.execute(
                """
                update public.document_generations set state='empty',coverage='empty',lease=null
                where id=%(generation)s
            """,
                job,
            )
            return "skipped"
        with db.cursor() as cursor:
            for start in range(0, len(chunks), 50):
                cursor.executemany(
                    """
                    insert into public.document_chunks(document_id,generation_id,chunk_index,
                      content,heading,page_number,source_start,source_end,low_confidence,token_estimate)
                    values (%(doc)s,%(generation)s,%(chunk_index)s,%(content)s,%(heading)s,
                      %(page_number)s,%(source_start)s,%(source_end)s,%(low_confidence)s,%(token_estimate)s)
                """,
                    [
                        dict(c, doc=job["id"], generation=job["generation"])
                        for c in chunks[start : start + 50]
                    ],
                )
        staged = db.execute(
            """
            select chunk_index,content from public.document_chunks
            where generation_id=%(generation)s order by chunk_index
        """,
            job,
        ).fetchall()
        if len(staged) != len(chunks) or any(
            row["chunk_index"] != i
            or row["content"] != chunks[i]["content"]
            or not row["content"].strip()
            for i, row in enumerate(staged)
        ):
            raise ValueError("Invalid staged chunks")
        db.execute(
            """
            update public.document_chunks set source_revision=null
            where document_id=%(id)s and source_revision is not null
        """,
            job,
        )
        db.execute(
            """
            update public.document_generations set state='retired',retired_at=now()
            where document_id=%(id)s and state='active'
        """,
            job,
        )
        db.execute(
            """
            update public.document_chunks set source_revision=%(ai_revision)s
            where generation_id=%(generation)s
        """,
            job,
        )
        coverage = "partial" if job["extraction_partial"] else "ready"
        if not db.execute(
            """
            update public.document_generations set state='active',coverage=%(coverage)s,lease=null
            where id=%(generation)s and lease=%(lease)s and available_at>clock_timestamp()
            returning id
        """,
            dict(job, coverage=coverage),
        ).fetchone():
            raise RuntimeError("Lost build lease")
        return coverage


def build(db, job):
    try:
        chunks = chunk_document(job["content_text"], job["extraction_pages"])
        return publish(db, job, chunks)
    except Exception as error:  # noqa: BLE001 - isolate and retry one failed document
        print(f"document {job['id']}: {type(error).__name__}")
        db.execute(
            """
            update public.document_generations set lease=null,
              state=case when attempts>=%(max)s then 'failed' else 'queued' end,
              available_at=now()+interval '30 seconds'*attempts
            where id=%(generation)s and lease=%(lease)s and state='building'
        """,
            dict(job, max=MAX_ATTEMPTS),
        )
        return "failed"


def collect_retired(db, days, limit, dry_run=False):
    """Remove only retired generations beyond the configured citation window."""
    if days < 1:
        raise ValueError("Citation retention must be positive")
    with db.transaction():
        rows = db.execute(
            """
            select id from public.document_generations
            where state='retired' and retired_at < now()-make_interval(days => %s)
            order by retired_at,id limit %s for update skip locked
        """,
            (days, limit),
        ).fetchall()
        if rows and not dry_run:
            db.execute(
                """
                delete from public.document_generations
                where state='retired' and id=any(%s)
            """,
                ([row["id"] for row in rows],),
            )
        return len(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--document-id", type=int)
    parser.add_argument("--cursor", type=int)
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--resume", action="store_true", help="Retry exhausted jobs")
    parser.add_argument(
        "--lexical-only", action="store_true", help="Default and only supported mode"
    )
    parser.add_argument(
        "--gc-after-days",
        type=int,
        help="Only collect retired generations older than this",
    )
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("limit must be positive")
    if args.gc_after_days is not None and (
        args.gc_after_days < 1
        or args.force
        or args.resume
        or args.document_id is not None
        or args.cursor is not None
    ):
        parser.error("Use a positive retention period without indexing filters")
    counts = Counter(ready=0, partial=0, skipped=0, failed=0)
    with psycopg.connect(
        os.environ["INDEX_DATABASE_URL"], autocommit=True, row_factory=dict_row
    ) as db:
        if args.gc_after_days is not None:
            print(
                "retired generations",
                collect_retired(db, args.gc_after_days, args.limit, args.dry_run),
            )
            return 0
        docs = db.execute(
            SCAN, dict(vars(args), doc=args.document_id, version=CHUNKER_VERSION)
        ).fetchall()
        for row in docs:
            if args.dry_run:
                print("would index", row["id"])
                continue
            job = claim(db, row["id"], force=args.force, resume=args.resume)
            counts[build(db, job) if job else "skipped"] += 1
        print(dict(counts), "cursor", docs[-1]["id"] if docs else args.cursor)
    return int(bool(counts["failed"]))


if __name__ == "__main__":
    raise SystemExit(main())
