"""Temporary one-shot for the six approved PR6.1 staging fixtures."""
import asyncio
import os
from urllib.parse import urlparse

import psycopg
from psycopg.rows import dict_row

from scripts import backfill_document_chunks as chunks
from scripts import backfill_document_embeddings as embeddings
from app import llm


async def run():
    if (os.getenv("RENDER_SERVICE_NAME") != "revize-staging-backend"
            or os.getenv("RENDER_GIT_BRANCH") != "staging"
            or urlparse(os.environ["SUPABASE_URL"]).hostname != "kzdifzdtuyyzlavaibov.supabase.co"):
        print("PR61 staging target mismatch")
        return
    profile = llm.embedding_profile()
    if not profile:
        print("PR61 Sarvam configuration missing")
        return
    with psycopg.connect(os.environ["INDEX_DATABASE_URL"], autocommit=True,
                         row_factory=dict_row, prepare_threshold=None, connect_timeout=15) as db:
        stamp = db.execute("""
            select md5(string_agg(id::text||':'||ai_revision::text,',' order by id)) as snapshot
            from public.documents where status='approved'
            and exists(select from pg_trigger where tgname='revize_staging_registration_closed')
        """).fetchone()
        if stamp["snapshot"] != "68deb9b1c18078aa48b8a1886c389e97":
            print("PR61 fixture mismatch")
            return
        db.execute("select sarvam_embedding from public.document_chunks limit 0")
        job = chunks.claim(db, 1)
        if job:
            print("PR61 lexical", chunks.build(db, job))
        rows = db.execute(embeddings.SCAN, {"doc": None, "cursor": None, "limit": 6,
                          "force": False, "profile": profile}).fetchall()
        print("PR61 missing", len(rows))
        for row in rows:
            result = await embeddings._embed_generation(
                db, row, profile=profile, batch_size=16, actor_id=embeddings.SYSTEM_ACTOR_ID)
            print("PR61 document", row["document_id"], result)
            if result != "ready":
                return
        print("PR61 completed")


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except Exception as exc:
        print("PR61 error", type(exc).__name__, getattr(exc, "status_code", None),
              getattr(exc, "sqlstate", None))

