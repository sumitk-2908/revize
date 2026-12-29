"""Temporary one-shot for the six approved PR6.1 staging fixtures."""
import asyncio
import os
from urllib.parse import urlparse

import psycopg
from psycopg.rows import dict_row

from scripts import backfill_document_embeddings as embeddings
from app import llm
from app.db import supabase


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
        rows = db.execute(embeddings.SCAN, {"doc": 6, "cursor": None, "limit": 1,
                          "force": False, "profile": profile}).fetchall()
        print("PR61 missing", len(rows))
        for row in rows:
            result = await embeddings._embed_generation(
                db, row, profile=profile, batch_size=16, actor_id=embeddings.SYSTEM_ACTOR_ID)
            print("PR61 document", row["document_id"], result)
            if result != "ready":
                return
        probes = db.execute("""
            SELECT c.document_id, c.page_number, c.sarvam_embedding::text AS v
            FROM public.document_chunks c JOIN public.document_generations g ON g.id=c.generation_id
            JOIN public.documents d ON d.id=c.document_id AND d.ai_revision=c.source_revision
            WHERE d.status='approved' AND g.state='active'
              AND c.sarvam_embedding_profile=%s AND g.embedding_profile=%s
            ORDER BY c.document_id, c.chunk_index LIMIT 11
        """, (profile, profile)).fetchall()
        hits = 0
        for probe in probes:
            result = supabase.rpc("search_documents_hybrid", {
                "p_query_text": "", "p_query_embedding": probe["v"],
                "p_embedding_profile": profile, "p_match_count": 1,
            }).execute().data
            if (result and result[0]["document_id"] == probe["document_id"]
                    and result[0]["page_number"] == probe["page_number"]
                    and result[0]["match_type"] == "semantic"):
                hits += 1
        print("PR61 stored vector self checks", hits, "of", len(probes))


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except Exception as exc:
        print("PR61 error", type(exc).__name__, getattr(exc, "status_code", None),
              getattr(exc, "sqlstate", None))

