"""Use a disposable migrated Postgres database and synthetic R2 objects."""

import hashlib
import os
import shutil
from unittest.mock import AsyncMock
from uuid import uuid4

import psycopg
import pytest
from app import storage
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from scripts import run_document_index as worker

DSN = os.getenv("AI_TEST_DATABASE_URL")
pytestmark = [
    pytest.mark.asyncio,
    pytest.mark.skipif(not DSN, reason="requires local Postgres"),
]


@pytest.fixture
def batch(monkeypatch):
    assert conninfo_to_dict(DSN)["host"] in ("localhost", "127.0.0.1", "::1")
    monkeypatch.setattr(storage, "R2_PUBLIC_URL", "https://example.invalid")
    download = AsyncMock(return_value=b"cobalt deposits")
    monkeypatch.setattr(worker, "download_verified_source", download)
    with psycopg.connect(DSN, autocommit=True, row_factory=dict_row) as db:
        db.execute("""insert into public.document_index_worker_state(worker_name,target,r2_origin)
                      values ('document-index','staging','https://example.invalid')""")
        ids = []

        def add(ext="txt"):
            doc = db.execute(
                """insert into public.documents(title,category,subject,file_url,status,file_sha256)
                values ('Synthetic','notes','Test',%s,'approved',%s) returning id""",
                (
                    f"https://example.invalid/{uuid4()}.{ext}",
                    hashlib.sha256(download.return_value).hexdigest(),
                ),
            ).fetchone()["id"]
            ids.append(doc)
            return doc

        try:
            db.execute("set role service_role")
            yield db, add, download
        finally:
            db.execute("reset role")
            db.execute("delete from public.documents where id=any(%s)", (ids,))
            db.execute("delete from public.document_index_worker_state")


async def test_cursor_retries_and_replacement(batch, monkeypatch):
    db, add, download = batch
    monkeypatch.setattr(worker, "OCR_LIMIT", 1)
    add("unsupported")
    bad = add()
    good = add()
    download.side_effect = [OSError(), b"cobalt deposits", OSError(), OSError()]
    for result in [0, 1, 0, 1, 1, 0]:
        assert await worker.run(db, "staging") == result
    assert download.await_count == 4
    assert worker.health(db)["exhausted_ocr"] == 1
    assert (
        db.execute(
            "select content_text from documents where id=%s", (good,)
        ).fetchone()["content_text"]
        == "cobalt deposits"
    )
    db.execute(
        "update documents set file_url=file_url||'.txt',file_sha256=%s where id=%s",
        (hashlib.sha256(download.return_value).hexdigest(), bad),
    )
    download.side_effect = None
    assert await worker.run(db, "staging") == 0
    assert download.await_count == 5
    assert worker.health(db)["exhausted_ocr"] == 0


async def test_interrupted_worker_and_target_guard(batch, monkeypatch):
    db, add, download = batch
    first, second = add(), add()
    with pytest.raises(RuntimeError, match="Unregistered"):
        await worker.run(db, "production")
    download.assert_not_awaited()
    monkeypatch.setattr(worker, "OCR_LIMIT", 1)
    download.side_effect = SystemExit()
    with pytest.raises(SystemExit):
        await worker.run(db, "staging")
    assert (
        db.execute("select ocr_cursor from document_index_worker_state").fetchone()[
            "ocr_cursor"
        ]
        == first
    )
    download.side_effect = None
    assert await worker.run(db, "staging") == 0
    assert (
        db.execute("select ocr_cursor from document_index_worker_state").fetchone()[
            "ocr_cursor"
        ]
        == second
    )
    assert await worker.run(db, "staging") == 0
    assert (
        db.execute("select count(*) as n from document_ocr_attempts").fetchone()["n"]
        == 0
    )


@pytest.mark.skipif(not shutil.which("tesseract"), reason="requires Tesseract")
async def test_mixed_pdf_idempotence_and_withdrawal(batch):
    import pymupdf

    db, add, download = batch

    with pymupdf.open() as source, pymupdf.open() as pdf:
        source.new_page().insert_text(
            (40, 100), "Cobalt deposits in minerals", fontsize=32
        )
        pdf.new_page().insert_text((40, 100), "First page has a searchable text layer.")
        pdf.new_page()
        page = pdf.new_page()
        page.insert_image(page.rect, pixmap=source[0].get_pixmap())
        download.return_value = pdf.tobytes()
    doc = add("pdf")
    db.execute("set role revize_index_worker")
    assert await worker.run(db, "staging") == 0
    db.execute("set role service_role")

    def search():
        return db.execute(
            "select public.search_index(%s,'cobalt',false) as result", (doc,)
        ).fetchone()["result"]

    indexed = search()
    assert indexed["candidates"][0]["page_number"] == 3
    assert await worker.run(db, "staging") == 0
    assert search()["generation_id"] == indexed["generation_id"]
    assert (
        db.execute(
            "select processed_count from document_index_worker_state"
        ).fetchone()["processed_count"]
        == 0
    )
    download.assert_awaited_once()
    db.execute("update documents set status='pending' where id=%s", (doc,))
    assert search()["state"] == "unavailable"
