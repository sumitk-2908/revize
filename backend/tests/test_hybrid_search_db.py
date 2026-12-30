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

PROFILE_A = "sarvam:embeddinggemma-2:v1:768"
PROFILE_B = "sarvam:embeddinggemma-2:v2:768"
LEGACY_PROFILE = "openai:text-embedding-3-small:v1:1536"


def _vec(first: float, dimensions: int = 768, *, second: float = 0.0) -> str:
    return "[" + ",".join([repr(first), repr(second), *(["0.0"] * (dimensions - 2))]) + "]"


def _has_vector_column(db, column: str) -> bool:
    return bool(
        db.execute(
            """
            SELECT 1 FROM pg_catalog.pg_attribute a
            WHERE a.attrelid = 'public.document_chunks'::regclass
              AND a.attname = %s
              AND NOT a.attisdropped
            """,
            (column,),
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


@pytest.mark.parametrize("cap", ["sarvam_month_inr", "sarvam_total_inr"])
def test_query_embedding_admission_isolation_and_inr_caps(cap):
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
        "sarvam_month_inr": 1,
        "sarvam_total_inr": 1,
        "sarvam_embedding_rate": 1,
    }
    limits[cap] = 0.0001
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

        # A prior OpenAI embedding remains charged in the token ledger.
        db.execute(
            """
            WITH legacy_request AS (
                INSERT INTO public.ai_requests (
                    actor_id, client_request_id, feature, allowance, fingerprint, day_start,
                    month_start, reserved_tokens, charged_tokens, state, expires_at
                )
                VALUES (%s, %s, 'query_embedding', 'search', 'legacy-query',
                        (now() AT TIME ZONE 'UTC')::date,
                        date_trunc('month', now() AT TIME ZONE 'UTC')::date,
                        0, 100, 'success', now())
                RETURNING id
            )
            INSERT INTO public.ai_dispatches (
                request_id, attempt_number, provider, model, tokens, ceiling_rate
            )
            SELECT id, 1, 'openai', 'text-embedding-3-small', 100, 1 FROM legacy_request
            """,
            (str(uuid4()), str(uuid4())),
        )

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
                        "provider": "sarvam",
                        "model": "embeddinggemma-2",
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

        # The second search reservation uses the separate search allowance.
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
        # The two Sarvam dispatches would cost 0.00011 INR.
        d2 = db.execute(
            "SELECT public.ai_transition('dispatch', %s) AS r",
            (
                Jsonb(
                    {
                        "id": q2["id"],
                        "provider": "sarvam",
                        "model": "embeddinggemma-2",
                        "tokens": 60,
                        "limits": limits,
                    }
                ),
            ),
        ).fetchone()["r"]
        assert d2["state"] == "rate_limited"
        assert (d2["reset_at"] is not None) == (cap == "sarvam_month_inr")


def test_hybrid_search_provenance_filters_and_vectors():
    subject = f"Hybrid-{uuid4().hex[:8]}"
    with _connect() as db, db.transaction(force_rollback=True):
        has_vec = _has_vector_column(db, "sarvam_embedding")
        has_legacy_vec = _has_vector_column(db, "embedding")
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
            if has_legacy_vec:
                db.execute(
                    "UPDATE public.document_chunks SET embedding = %s, embedding_profile = %s WHERE id = %s",
                    (_vec(1.0, 1536), LEGACY_PROFILE, chunk_a),
                )
                db.execute(
                    "UPDATE public.document_generations SET embedding_profile = %s WHERE id = %s",
                    (LEGACY_PROFILE, gen_a),
                )
                db.execute("SET LOCAL ROLE service_role")
                assert db.execute(
                    "SELECT * FROM public.search_documents_hybrid('', %s, %s, %s)",
                    (_vec(1.0, 1536), LEGACY_PROFILE, subject),
                ).fetchall() == []
                db.execute("RESET ROLE")
                # Vectors from before profile tagging can also be backfilled.
                db.execute(
                    "UPDATE public.document_chunks SET embedding_profile = NULL WHERE id = %s",
                    (chunk_a,),
                )

            assert write_generation_embeddings(
                db,
                document_id=doc_approved["id"],
                source_revision=doc_approved["ai_revision"],
                generation_id=gen_a,
                profile=PROFILE_A,
                model="embeddinggemma-2",
                chunk_ids=[chunk_a],
                vectors=[[1.0] + [0.0] * 767],
            )
            if has_legacy_vec:
                legacy = db.execute(
                    "SELECT embedding::text, embedding_profile FROM public.document_chunks WHERE id = %s",
                    (chunk_a,),
                ).fetchone()
                assert legacy["embedding"] == "[1," + ",".join(["0"] * 1535) + "]"
                assert legacy["embedding_profile"] is None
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
            # Cosine similarities just above and below the 0.68 pilot threshold.
            sem = db.execute(
                """
                SELECT * FROM public.search_documents_hybrid(
                    '', %s, %s, %s
                )
                """,
                (_vec(0.69, second=0.724), PROFILE_A, subject),
            ).fetchall()
            assert len(sem) == 1
            assert sem[0]["match_type"] == "semantic"
            assert sem[0]["page_number"] == 7
            assert db.execute(
                "SELECT * FROM public.search_documents_hybrid('', %s, %s, %s)",
                (_vec(0.67, second=0.742), PROFILE_A, subject),
            ).fetchall() == []
            weak_semantic = db.execute(
                "SELECT * FROM public.search_documents_hybrid('lattice', %s, %s, %s)",
                (_vec(0.1, second=1.0), PROFILE_A, subject),
            ).fetchall()
            assert weak_semantic == rows
            # Function parameters do not enforce vector dimensions in Postgres.
            assert db.execute(
                "SELECT * FROM public.search_documents_hybrid('', %s, %s, %s)",
                (_vec(1.0, 1536), PROFILE_A, subject),
            ).fetchall() == []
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
