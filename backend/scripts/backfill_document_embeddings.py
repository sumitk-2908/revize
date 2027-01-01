"""Backfill pgvector embeddings for active approved document generations.

Run from backend with:
  python -m scripts.backfill_document_embeddings --limit 5 --dry-run
  python -m scripts.backfill_document_embeddings --limit 5 --confirm-paid

Separate from lexical indexing: requires INDEX_DATABASE_URL, EMBEDDINGS_ENABLED=true,
a Sarvam key and explicit INR caps. Never mixes vector spaces.
"""

import argparse
import asyncio
import os
from collections import Counter
from uuid import UUID, uuid4

import psycopg
from app import ai_admission, llm
from psycopg import sql
from psycopg.rows import dict_row

SYSTEM_ACTOR_ID = "00000000-0000-4000-8000-000000000001"

SCAN = """
SELECT d.id AS document_id,
       d.ai_revision AS source_revision,
       g.id AS generation_id,
       g.embedding_profile
FROM public.documents d
JOIN public.document_generations g
  ON g.document_id = d.id
 AND g.state = 'active'
 AND g.source_revision = d.ai_revision
WHERE d.status = 'approved'
  AND (%(doc)s::int IS NULL OR d.id = %(doc)s)
  AND (%(cursor)s::int IS NULL OR d.id > %(cursor)s)
  AND (%(force)s OR g.embedding_profile IS DISTINCT FROM %(profile)s)
ORDER BY d.id
LIMIT %(limit)s
"""


def _vector_schema(db) -> str:
    row = db.execute(
        """
        SELECT n.nspname AS schema_name
        FROM pg_catalog.pg_extension e
        JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'vector'
        """
    ).fetchone()
    if not row:
        raise RuntimeError("pgvector extension is not installed")
    return row["schema_name"]


def write_generation_embeddings(
    db,
    *,
    document_id: int,
    source_revision,
    generation_id,
    profile: str,
    model: str,
    chunk_ids: list,
    vectors: list[list[float]],
    vector_schema: str | None = None,
) -> bool:
    """Atomically store all chunk vectors and activate the generation profile."""
    if (
        model != llm.EMBEDDING_MODEL
        or not profile.startswith(f"sarvam:{model}:")
        or not profile.endswith(f":{llm.EMBEDDING_DIMENSIONS}")
    ):
        raise ValueError("Invalid embedding profile")
    if not chunk_ids or len(chunk_ids) != len(vectors):
        raise ValueError("Vector count mismatch")
    schema = vector_schema or _vector_schema(db)
    update_sql = sql.SQL(
        """
        UPDATE public.document_chunks
        SET sarvam_embedding = %s::{}.vector,
            sarvam_embedding_profile = %s
        WHERE id = %s AND generation_id = %s
        """
    ).format(sql.Identifier(schema))
    with db.transaction():
        doc_ok = db.execute(
            """
            SELECT 1 FROM public.documents
            WHERE id = %s AND status = 'approved' AND ai_revision = %s
            FOR UPDATE
            """,
            (document_id, source_revision),
        ).fetchone()
        gen_ok = db.execute(
            """
            SELECT 1 FROM public.document_generations
            WHERE id = %s AND document_id = %s AND source_revision = %s
              AND state = 'active'
            FOR UPDATE
            """,
            (generation_id, document_id, source_revision),
        ).fetchone()
        if not doc_ok or not gen_ok:
            return False

        with db.cursor() as cursor:
            for start in range(0, len(chunk_ids), 50):
                batch = [
                    (llm.format_pgvector(vec), profile, chunk_id, generation_id)
                    for chunk_id, vec in zip(
                        chunk_ids[start : start + 50],
                        vectors[start : start + 50],
                        strict=True,
                    )
                ]
                cursor.executemany(update_sql, batch)
                if cursor.rowcount != len(batch):
                    raise RuntimeError("Chunk set changed during backfill")

        db.execute(
            """
            UPDATE public.document_generations
            SET embedding_profile = %s
            WHERE id = %s AND state = 'active'
            """,
            (profile, generation_id),
        )
        return True


async def _embed_generation(
    db,
    row: dict,
    *,
    profile: str,
    batch_size: int,
    actor_id: str,
) -> str:
    chunks = db.execute(
        """
        SELECT id, content FROM public.document_chunks
        WHERE generation_id = %s
        ORDER BY chunk_index
        """,
        (row["generation_id"],),
    ).fetchall()
    if not chunks:
        return "skipped"

    all_vectors: list[list[float]] = []
    for start in range(0, len(chunks), batch_size):
        batch = chunks[start : start + batch_size]
        texts = [chunk["content"] for chunk in batch]
        est_tokens = sum(len(text[:8_000].encode("utf-8")) for text in texts) + 64
        action = await ai_admission.reserve(
            actor_id=actor_id,
            client_request_id=uuid4(),
            feature="embeddings",
            document_id=row["document_id"],
            source_revision=str(row["source_revision"]),
            tokens=est_tokens,
            payload={
                "generation_id": str(row["generation_id"]),
                "profile": profile,
                "offset": start,
                "count": len(batch),
            },
        )
        if isinstance(action, dict):
            return "failed"
        async with action.active():
            vectors = await llm.embed_texts(texts, feature="embeddings")
            if not vectors or len(vectors) != len(batch):
                return "failed"
            all_vectors.extend(vectors)

    wrote = write_generation_embeddings(
        db,
        document_id=row["document_id"],
        source_revision=row["source_revision"],
        generation_id=row["generation_id"],
        profile=profile,
        model=llm.EMBEDDING_MODEL,
        chunk_ids=[chunk["id"] for chunk in chunks],
        vectors=all_vectors,
    )
    return "ready" if wrote else "skipped"


async def _run(args) -> int:
    profile = llm.embedding_profile()
    if profile is None:
        print(
            "Set SARVAM_ENABLED=true, SARVAM_API_KEY, EMBEDDINGS_ENABLED=true "
            "and positive SARVAM_MONTHLY_BUDGET_INR and SARVAM_TOTAL_BUDGET_INR."
        )
        return 2

    if not args.dry_run and not args.confirm_paid:
        print("Refusing paid embedding run without --confirm-paid.")
        return 2

    counts = Counter(ready=0, skipped=0, failed=0)
    try:
        with psycopg.connect(
            os.environ["INDEX_DATABASE_URL"], autocommit=True, row_factory=dict_row
        ) as db:
            # Verify the target schema before sending any paid batches.
            _vector_schema(db)
            db.execute("SELECT sarvam_embedding, sarvam_embedding_profile FROM public.document_chunks LIMIT 0")
            rows = db.execute(
                SCAN,
                {
                    "doc": args.document_id,
                    "cursor": args.cursor,
                    "limit": args.limit,
                    "force": args.force,
                    "profile": profile,
                },
            ).fetchall()
            for row in rows:
                if args.dry_run:
                    print(
                        f"would embed document {row['document_id']} "
                        f"generation {row['generation_id']} profile {profile}"
                    )
                    continue
                try:
                    status = await _embed_generation(
                        db,
                        row,
                        profile=profile,
                        batch_size=args.batch_size,
                        actor_id=str(args.actor_id),
                    )
                except Exception as error:  # noqa: BLE001 - isolate document failures
                    print(f"document {row['document_id']}: {type(error).__name__}")
                    status = "failed"
                counts[status] += 1
            print(
                dict(counts),
                "profile",
                profile,
                "cursor",
                rows[-1]["document_id"] if rows else args.cursor,
            )
    finally:
        await llm.close_client()
    return int(bool(counts["failed"]))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--confirm-paid", action="store_true")
    parser.add_argument("--document-id", type=int)
    parser.add_argument("--cursor", type=int)
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--actor-id", type=UUID, default=UUID(SYSTEM_ACTOR_ID))
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("limit must be positive")
    if not 1 <= args.batch_size <= 64:
        parser.error("batch-size must be between 1 and 64")
    return asyncio.run(_run(args))


if __name__ == "__main__":
    raise SystemExit(main())
