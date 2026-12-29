"""Exercise PR 6 hybrid search SQL, grants, and query-embedding admission on local Postgres."""

import os
from uuid import uuid4

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict
from psycopg.errors import InsufficientPrivilege
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from scripts.backfill_document_embeddings import write_generation_embeddings

DSN = os.getenv("AI_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DSN, reason="requires dedicated local Postgres")

PROFILE_A = "openai:text-embedding-3-small:v1:1536"
PROFILE_B = "openai:text-embedding-3-small:v2:1536"


def _vec(first: float, second: float = 0.0) -> str:
    return "[" + ",".join([repr(first), repr(second), *(["0.0"] * 1534)]) + "]"


def _has_vector_column(db) -> bool:
    return bool(
        db.execute(
            """
            SELECT 1 FROM pg_catalog.pg_attribute a
            WHERE a.attrelid = 'public.document_chunks'::regclass
              AND a.attname = 'embedding'
              AND NOT a.attisdropped
            """
        ).fetchone()
    )


def _connect():
    assert conninfo_to_dict(DSN).get("host") in ("localhost", "127.0.0.1", "::1")
    return psycopg.connect(DSN, autocommit=True, row_factory=dict_row)


def test_search_rpc_is_service_role_only():
    with _connect() as db, db.transaction(force_rollback=True):
        for role in ("anon", "authenticated"):
            db.execute(f"SET LOCAL ROLE {role}")
            with pytest.raises(InsufficientPrivilege), db.transaction():
                db.execute("SELECT * FROM public.search_documents_hybrid('cobalt')")
            db.execute("RESET ROLE")


def test_query_embedding_admission_isolation_and_usd_caps():
    actor = str(uuid4())
    limits = {
        "student": 1,
        "search": 2,
        "search_rpm": 2,
        "month": 1000,
        "rpm": 10,
        "tpm": 1000,
        "rpd": 10,
        "tpd": 1000,
        "usd": 0.00001,
        "rate": 1,
        "emb_usd": 0.0001,
        "emb_rate": 1,
    }
    with _connect() as db, db.transaction(force_rollback=True):
        doc = db.execute(
            """
            INSERT INTO public.documents(title, category, subject, file_url, status, content_text)
            VALUES ('Chat doc', 'notes', 'HybridTest', %s, 'approved', 'Queue operations')
            RETURNING id, ai_revision
            """,
            (f"https://example.invalid/{uuid4()}",),
        ).fetchone()
        db.execute("SET LOCAL ROLE service_role")

        # Start an active student chat reservation.
        chat_res = db.execute(
            "SELECT public.ai_transition('reserve', %s) AS r",
            (
                Jsonb(
                    {
                        "actor_id": actor,
                        "client_request_id": str(uuid4()),
                        "feature": "rag_chat",
                        "document_id": doc["id"],
                        "source_revision": str(doc["ai_revision"]),
                        "fingerprint": "chat-1",
                        "tokens": 50,
                        "limits": limits,
                    }
                ),
            ),
        ).fetchone()["r"]
        assert chat_res["state"] == "reserved"

        # Query embedding succeeds concurrently with active chat and uses search allowance.
        q1 = db.execute(
            "SELECT public.ai_transition('reserve', %s) AS r",
            (
                Jsonb(
                    {
                        "actor_id": actor,
                        "client_request_id": str(uuid4()),
                        "feature": "query_embedding",
                        "fingerprint": "q-1",
                        "tokens": 50,
                        "limits": limits,
                    }
                ),
            ),
        ).fetchone()["r"]
        assert q1["state"] == "reserved"

        d1 = db.execute(
            "SELECT public.ai_transition('dispatch', %s) AS r",
            (
                Jsonb(
                    {
                        "id": q1["id"],
                        "provider": "openai",
                        "model": "text-embedding-3-small",
                        "tokens": 50,
                        "limits": limits,
                    }
                ),
            ),
        ).fetchone()["r"]
        assert d1["attempt_number"] == 1
        db.execute(
            "SELECT public.ai_transition('finish', %s)",
            (Jsonb({"id": q1["id"], "state": "success"}),),
        )

        # Second query embedding succeeds (even though student=1 and fallback usd=0.00001).
        q2 = db.execute(
            "SELECT public.ai_transition('reserve', %s) AS r",
            (
                Jsonb(
                    {
                        "actor_id": actor,
                        "client_request_id": str(uuid4()),
                        "feature": "query_embedding",
                        "fingerprint": "q-2",
                        "tokens": 60,
                        "limits": limits,
                    }
                ),
            ),
        ).fetchone()["r"]
        assert q2["state"] == "reserved"
        # Exceeds emb_usd (50 + 60 = 110 > 100 tokens at rate 1).
        d2 = db.execute(
            "SELECT public.ai_transition('dispatch', %s) AS r",
            (
                Jsonb(
                    {
                        "id": q2["id"],
                        "provider": "openai",
                        "model": "text-embedding-3-small",
                        "tokens": 60,
                        "limits": limits,
                    }
                ),
            ),
        ).fetchone()["r"]
        assert d2["state"] == "rate_limited"


def test_hybrid_search_provenance_filters_and_vectors():
    subject = f"Hybrid-{uuid4().hex[:8]}"
    with _connect() as db, db.transaction(force_rollback=True):
        has_vec = _has_vector_column(db)
        doc_approved = db.execute(
            """
            INSERT INTO public.documents(title, category, subject, file_url, status, content_text)
            VALUES ('Lattice Theory', 'notes', %s, %s, 'approved', 'Lattice lattice lattice lattice lattice')
            RETURNING id, ai_revision
            """,
            (subject, f"https://example.invalid/{uuid4()}"),
        ).fetchone()
        doc_pending = db.execute(
            """
            INSERT INTO public.documents(title, category, subject, file_url, status, content_text)
            VALUES ('Hidden Lattice', 'notes', %s, %s, 'pending', 'Lattice secret pending')
            RETURNING id, ai_revision
            """,
            (subject, f"https://example.invalid/{uuid4()}"),
        ).fetchone()

        gen_a = db.execute(
            """
            SELECT id FROM public.document_generations
            WHERE document_id = %s AND state IN ('queued', 'building')
            """,
            (doc_approved["id"],),
        ).fetchone()["id"]
        db.execute(
            "UPDATE public.document_generations SET state = 'active', coverage = 'ready' WHERE id = %s",
            (gen_a,),
        )
        chunk_a = db.execute(
            """
            INSERT INTO public.document_chunks(
                document_id, generation_id, chunk_index, page_number,
                content, source_start, source_end, source_revision
            )
            VALUES (%s, %s, 0, 7, 'Single lattice mention inside chunk body.', 0, 41, %s)
            RETURNING id
            """,
            (doc_approved["id"], gen_a, doc_approved["ai_revision"]),
        ).fetchone()["id"]

        # Pending chunk must never be returned.
        gen_p = db.execute(
            """
            INSERT INTO public.document_generations(document_id, source_revision, extraction_version, chunker_version, state, coverage)
            VALUES (%s, %s, 0, 1, 'active', 'ready')
            RETURNING id
            """,
            (doc_pending["id"], doc_pending["ai_revision"]),
        ).fetchone()["id"]
        db.execute(
            """
            INSERT INTO public.document_chunks(
                document_id, generation_id, chunk_index, page_number,
                content, source_start, source_end, source_revision
            )
            VALUES (%s, %s, 0, 2, 'Lattice pending chunk.', 0, 22, %s)
            """,
            (doc_pending["id"], gen_p, doc_pending["ai_revision"]),
        )

        db.execute("SET LOCAL ROLE service_role")
        rows = db.execute(
            "SELECT * FROM public.search_documents_hybrid('lattice', p_subject => %s)",
            (subject,),
        ).fetchall()
        assert [r["document_id"] for r in rows] == [doc_approved["id"]]
        # Document-level hit scored higher than the single-mention chunk, so page
        # MUST remain NULL instead of borrowing page 7 from the weaker chunk.
        assert rows[0]["page_number"] is None
        assert rows[0]["snippet_content"].startswith("Lattice lattice")
        assert rows[0]["match_type"] == "keyword"

        # Category filter excludes mismatch.
        assert (
            db.execute(
                "SELECT * FROM public.search_documents_hybrid('lattice', p_subject => %s, p_category => 'pyq')",
                (subject,),
            ).fetchall()
            == []
        )

        if has_vec:
            db.execute("RESET ROLE")
            assert write_generation_embeddings(
                db,
                document_id=doc_approved["id"],
                source_revision=doc_approved["ai_revision"],
                generation_id=gen_a,
                profile=PROFILE_A,
                model="text-embedding-3-small",
                chunk_ids=[chunk_a],
                vectors=[[1.0] + [0.0] * 1535],
            )
            db.execute("SET LOCAL ROLE service_role")
            # Different profile returns no semantic match.
            assert (
                db.execute(
                    """
                    SELECT * FROM public.search_documents_hybrid(
                        '', %s, %s, %s
                    )
                    """,
                    (_vec(1.0), PROFILE_B, subject),
                ).fetchall()
                == []
            )
            # Matching profile finds semantic hit with verified page 7.
            sem = db.execute(
                """
                SELECT * FROM public.search_documents_hybrid(
                    '', %s, %s, %s
                )
                """,
                (_vec(1.0), PROFILE_A, subject),
            ).fetchall()
            assert len(sem) == 1
            assert sem[0]["match_type"] == "semantic"
            assert sem[0]["page_number"] == 7
            # Hybrid match combines lexical + semantic ranks: 1/(60+1) + 1/(60+1).
            hyb = db.execute(
                """
                SELECT * FROM public.search_documents_hybrid(
                    'lattice', %s, %s, %s
                )
                """,
                (_vec(1.0), PROFILE_A, subject),
            ).fetchall()
            assert hyb[0]["match_type"] == "hybrid"
            assert abs(hyb[0]["score"] - (2.0 / 61.0)) < 1e-9


def test_document_excerpt_includes_late_stemmed_match():
    subject = str(uuid4())
    content = "Intro " * 400 + "Experiments demonstrate diffraction." + " More" * 300
    with _connect() as db, db.transaction(force_rollback=True):
        db.execute(
            """
            INSERT INTO public.documents(title, category, subject, file_url, status, content_text)
            VALUES ('Optics', 'notes', %s, %s, 'approved', %s)
            """,
            (subject, f"https://example.invalid/{uuid4()}", content),
        )
        db.execute("SET LOCAL ROLE service_role")
        row = db.execute(
            "SELECT * FROM public.search_documents_hybrid('experiment', p_subject => %s)",
            (subject,),
        ).fetchone()
        assert row["page_number"] is None
        assert row["source_start"] > 1200
        assert "Experiments" in row["snippet_content"]
        assert row["snippet_content"] == content[row["source_start"]:row["source_end"]]
        assert len(row["snippet_content"]) <= 1200
