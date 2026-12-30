import hashlib
from unittest.mock import AsyncMock, MagicMock, Mock

import fitz
import pytest
from fastapi import HTTPException

from app import admin_extraction, file_types, storage


@pytest.fixture
def stored_doc(monkeypatch):
    data = b"Some readable notes"
    monkeypatch.setattr(storage, "R2_PUBLIC_URL", "https://files.example")
    monkeypatch.setattr(storage, "download_from_r2", AsyncMock(return_value=data))
    return {
        "id": 42,
        "status": "pending",
        "ai_revision": "initial-revision",
        "file_url": "https://files.example/notes.txt",
        "file_sha256": hashlib.sha256(data).hexdigest(),
        "content_text": None,
        "extraction_pages": None,
        "extraction_partial": False,
    }


@pytest.fixture
def db():
    db = MagicMock()
    builder = db.table.return_value.update.return_value
    builder.eq.return_value = builder
    builder.execute.return_value.data = [{"id": 42}]
    return db


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["pending", "approved"])
async def test_retry_saves_text_and_provenance(db, stored_doc, status):
    stored_doc["status"] = status
    response = await admin_extraction.re_extract(db, stored_doc)

    assert response == {"message": "Re-extraction recovered readable text."}
    storage.download_from_r2.assert_awaited_once_with("notes.txt")
    update = db.table.return_value.update
    update.assert_called_once_with(
        {
            "content_text": "Some readable notes",
            "extraction_pages": [
                {"text": "Some readable notes", "method": "text", "page_number": None}
            ],
            "extraction_partial": False,
        }
    )
    assert [call.args for call in update.return_value.eq.call_args_list] == [
        ("id", 42),
        ("status", status),
        ("ai_revision", "initial-revision"),
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fields,status",
    [
        ({"status": "rejected"}, 409),
        ({"content_text": "Already read"}, 409),
        ({"file_url": "https://files.example.other/notes.txt"}, 422),
        ({"file_url": "https://files.example/notes.docx"}, 422),
    ],
)
async def test_retry_rejects_ineligible_documents(db, stored_doc, fields, status):
    with pytest.raises(HTTPException) as raised:
        await admin_extraction.re_extract(db, {**stored_doc, **fields})

    assert raised.value.status_code == status
    storage.download_from_r2.assert_not_awaited()
    db.table.assert_not_called()


@pytest.mark.asyncio
async def test_retry_rejects_mismatched_file_before_extracting(
    monkeypatch, db, stored_doc
):
    extractor = Mock()
    monkeypatch.setattr(admin_extraction, "extract_document", extractor)
    storage.download_from_r2.return_value = b"Different bytes"

    with pytest.raises(HTTPException) as raised:
        await admin_extraction.re_extract(db, stored_doc)

    assert raised.value.status_code == 409
    assert "checksum" in raised.value.detail
    extractor.assert_not_called()
    db.table.assert_not_called()


@pytest.mark.asyncio
async def test_retry_detects_document_change(db, stored_doc):
    db.table.return_value.update.return_value.execute.return_value.data = []

    with pytest.raises(HTTPException) as raised:
        await admin_extraction.re_extract(db, stored_doc)

    assert raised.value.status_code == 409
    assert "changed" in raised.value.detail


@pytest.mark.asyncio
@pytest.mark.parametrize("page_count", [5, 9])
async def test_retry_ocr_reaches_more_pages_within_a_budget(
    monkeypatch, db, stored_doc, page_count
):
    with fitz.open() as pdf:
        for _ in range(page_count):
            page = pdf.new_page(width=100, height=100)
            page.draw_rect(fitz.Rect(5, 5, 30, 30), fill=(0, 0, 0))
        storage.download_from_r2.return_value = pdf.tobytes()
    ocr = Mock(return_value=("Readable print", 91.0))
    monkeypatch.setattr(file_types, "_ocr_page", ocr)
    stored_doc.update(file_url="https://files.example/scan.pdf", file_sha256=None)

    response = await admin_extraction.re_extract(db, stored_doc)

    payload = db.table.return_value.update.call_args.args[0]
    assert len(payload["extraction_pages"]) == page_count
    if page_count == 5:
        assert ocr.call_count == 5
        assert payload["content_text"] == "\n".join(["Readable print"] * 5)
        assert not payload["extraction_partial"]
    else:
        ocr.assert_not_called()
        assert payload["content_text"] == ""
        assert payload["extraction_partial"]
        assert "OCR was deferred" in response["message"]
