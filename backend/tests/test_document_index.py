"""Exercise actual worker transactions and RLS against the migrated local DB."""

import os
from uuid import uuid4

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.rag import chunk_document
from scripts.backfill_document_chunks import (
    SCAN,
    build,
    claim,
    collect_retired,
    publish,
)

DSN = os.getenv("AI_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DSN, reason="requires dedicated local Postgres")


@pytest.fixture
def document():
    assert conninfo_to_dict(DSN)["host"] in ("localhost", "127.0.0.1", "::1")
    with psycopg.connect(DSN, autocommit=True, row_factory=dict_row) as db:
        doc = db.execute(
            """
            insert into public.documents(title,category,subject,file_url,status,content_text)
            values ('Index fixture','notes','Test',%s,'pending','Cobalt deposits')
            returning id
        """,
            (f"https://example.invalid/{uuid4()}",),
        ).fetchone()["id"]
        try:
            db.execute("set role service_role")
            yield db, doc
        finally:
            db.execute("reset role")
            db.execute("delete from public.documents where id=%s", (doc,))


def search(db, doc, query="cobalt", overview=False):
    return db.execute(
        "select public.search_index(%s,%s,%s) as result", (doc, query, overview)
    ).fetchone()["result"]


def approve(db, doc):
    db.execute("update public.documents set status='approved' where id=%s", (doc,))


def test_atomic_rebuild_and_lease(document):
    db, doc = document
    assert search(db, doc)["state"] == "unavailable"
    approve(db, doc)
    approve(db, doc)
    assert search(db, doc)["state"] == "unindexed"
    params = {
        "doc": doc,
        "cursor": None,
        "limit": 5,
        "resume": False,
        "force": False,
        "version": 1,
    }
    assert db.execute(SCAN, params).fetchall() == [{"id": doc}]
    first = claim(db, doc)
    with psycopg.connect(DSN, autocommit=True, row_factory=dict_row) as other:
        assert claim(other, doc, force=True) is None
        other.execute(
            "update public.document_generations set available_at=now() where id=%s",
            (first["generation"],),
        )
        second = claim(other, doc)
        assert build(db, first) == "skipped"
        assert build(other, second) == "ready"
    assert claim(db, doc) is None
    assert db.execute(SCAN, params).fetchall() == []
    original = search(db, doc)
    assert original["candidates"][0]["content"] == "Cobalt deposits"
    assert search(db, doc, "cobalt silver")["candidates"] == []
    assert search(db, doc, "|cobalt silver")["candidates"]
    job = claim(db, doc, force=True)
    bad = chunk_document(job["content_text"], None)
    bad[0]["chunk_index"] = 1
    with pytest.raises(ValueError):
        publish(db, job, bad)
    assert original == search(db, doc)
    assert build(db, job) == "ready"
    assert search(db, doc)["generation_id"] != original["generation_id"]
    assert search(db, doc)["source_revision"] == original["source_revision"]
    assert (
        db.execute(
            "select count(*) as n from public.match_document_chunks(%s,'cobalt')",
            (doc,),
        ).fetchone()["n"]
        == 1
    )


def test_revocation_and_replacement(document):
    db, doc = document
    approve(db, doc)
    assert build(db, claim(db, doc)) == "ready"
    old = claim(db, doc, force=True)
    db.execute(
        "update public.documents set file_url=file_url||'/replacement' where id=%s",
        (doc,),
    )
    assert build(db, old) == "skipped"
    assert search(db, doc)["state"] == "pending"
    assert build(db, claim(db, doc)) == "skipped"
    assert claim(db, doc) is None
    pages = [
        {"text": "", "page_number": 1},
        {"text": "", "page_number": 2},
        {"text": "Cobalt deposits", "page_number": 3},
    ]
    db.execute(
        """update public.documents set content_text='Cobalt deposits',
        extraction_pages=%s,extraction_partial=true where id=%s""",
        (Jsonb(pages), doc),
    )
    assert build(db, claim(db, doc)) == "partial"
    assert search(db, doc, "", True)["candidates"][0]["page_number"] == 3
    delayed = claim(db, doc, force=True)
    db.execute("update public.documents set status='rejected' where id=%s", (doc,))
    assert search(db, doc)["state"] == "unavailable"
    assert build(db, delayed) == "skipped"
    for role in ("anon", "authenticated"):
        db.execute(f"set role {role}")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            search(db, doc)
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("select * from public.document_generations")


def test_retries_and_retention(document):
    db, doc = document
    approve(db, doc)
    assert build(db, claim(db, doc)) == "ready"
    original = search(db, doc)
    for attempt in range(3):
        job = claim(db, doc, force=attempt == 0)
        job["extraction_pages"] = [{}]
        assert build(db, job) == "failed"
        assert original == search(db, doc)
        assert claim(db, doc) is None
        db.execute(
            "update public.document_generations set available_at=now() where id=%s",
            (job["generation"],),
        )
    assert claim(db, doc) is None
    assert build(db, claim(db, doc, resume=True)) == "ready"
    replacement = search(db, doc)
    assert replacement["generation_id"] != original["generation_id"]
    with db.transaction(force_rollback=True):
        db.execute(
            """update public.document_generations set retired_at=now()-interval '100 years'
                      where id=%s""",
            (original["generation_id"],),
        )
        assert collect_retired(db, 30000, 1, dry_run=True) == 1
        assert collect_retired(db, 30000, 1) == 1
        assert not db.execute(
            "select id from public.document_chunks where generation_id=%s",
            (original["generation_id"],),
        ).fetchall()
        assert search(db, doc) == replacement


def test_fresh_identical_extraction_on_replacement(document):
    db, doc = document
    approve(db, doc)
    pages = Jsonb([{"page_number": 1, "text": "Cobalt deposits", "method": "pdf_text"}])
    db.execute(
        "update public.documents set extraction_pages=%s where id=%s", (pages, doc)
    )
    assert build(db, claim(db, doc)) == "ready"
    original = search(db, doc)
    db.execute(
        """
        update public.documents set file_url=file_url||'/revised',extraction_pages=%s,
          content_text='Cobalt deposits' where id=%s
    """,
        (pages, doc),
    )
    assert search(db, doc)["source_revision"] != original["source_revision"]
    assert build(db, claim(db, doc)) == "ready"
    assert search(db, doc)["candidates"][0]["page_number"] == 1


def test_browser_insert_cannot_supply_index_evidence(document):
    db, _ = document
    url = f"https://example.invalid/{uuid4()}"
    with db.transaction(force_rollback=True):
        db.execute("reset role")
        db.execute('set local request.jwt.claims = \'{"role":"authenticated"}\'')
        db.execute("set local request.jwt.claim.role = 'authenticated'")
        db.execute("set local role authenticated")
        db.execute(
            """
            insert into public.documents(title,category,subject,file_url,status,content_text,extraction_pages)
            values ('Fixture','notes','Test',%s,'pending','Fabrication',
                    '[{"page_number":42,"text":"Fabrication"}]')
        """,
            (url,),
        )
        db.execute("reset role")
        row = db.execute(
            "select content_text,extraction_pages from public.documents where file_url=%s",
            (url,),
        ).fetchone()
        assert row == {"content_text": None, "extraction_pages": None}
