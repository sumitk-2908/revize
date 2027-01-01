import hashlib
from unittest.mock import AsyncMock, MagicMock

import pytest

from scripts import backfill_document_text as script


@pytest.fixture
def pdf_row(monkeypatch):
    monkeypatch.setattr(script, "key_from_public_url", lambda url: url.removeprefix("https://files.example/"))
    monkeypatch.setattr(script, "download_from_r2", AsyncMock(return_value=b"the PDF bytes"))
    result = MagicMock(
        content_text="Existing text",
        pages=[{"page_number": 1, "text": "Existing text", "method": "pdf_text"}],
        partial=False,
    )
    monkeypatch.setattr(script, "extract_document", MagicMock(return_value=result))
    return {
        "id": 42,
        "file_url": "https://files.example/notes.pdf",
        "file_sha256": hashlib.sha256(b"the PDF bytes").hexdigest(),
        "ai_revision": "4dcc8cd2-042d-4121-a12f-2e10baa0476e",
        "content_text": "Existing text",
        "extraction_pages": None,
        "extraction_partial": False,
    }


@pytest.mark.asyncio
async def test_backfill_populated_pdf_compares_current_approved_revision(monkeypatch, pdf_row):
    db = MagicMock()
    monkeypatch.setattr(script, "supabase", db)
    table = db.table.return_value
    selection = table.select.return_value.eq.return_value.or_.return_value
    selection.order.return_value.limit.return_value.execute.return_value.data = [pdf_row]
    update = table.update.return_value
    row_by_id = update.eq.return_value
    approved_row = row_by_id.eq.return_value
    approved_row.eq.return_value.select.return_value.execute.return_value.data = []

    counts = await script.backfill(limit=1)

    assert counts.skipped == 1
    assert counts.ready == 0
    table.select.return_value.eq.return_value.or_.assert_called_once_with(
        f"extraction_pages.is.null,{script._DEFERRED_OCR}",
    )
    extract_args = script.extract_document.call_args
    assert extract_args.kwargs == {"max_ocr_pages": None}
    update.eq.assert_called_once_with("id", 42)
    row_by_id.eq.assert_called_once_with("status", "approved")
    approved_row.eq.assert_called_once_with("ai_revision", pdf_row["ai_revision"])
    payload = table.update.call_args.args[0]
    assert payload["content_text"] == pdf_row["content_text"]
    assert payload["extraction_pages"] == script.extract_document.return_value.pages


@pytest.mark.asyncio
async def test_backfill_unchanged_input_does_not_update(monkeypatch, pdf_row):
    db = MagicMock()
    monkeypatch.setattr(script, "supabase", db)
    pdf_row["extraction_pages"] = script.extract_document.return_value.pages

    outcome = await script._reextract(pdf_row, dry_run=False)

    assert outcome == "skipped"
    db.table.assert_not_called()


@pytest.mark.asyncio
async def test_backfill_rejects_different_storage_payload(monkeypatch, pdf_row):
    db = MagicMock()
    monkeypatch.setattr(script, "supabase", db)
    script.download_from_r2.return_value = b"a replacement"

    outcome = await script._reextract(pdf_row, dry_run=False)

    assert outcome == "failed"
    script.extract_document.assert_not_called()
    db.table.assert_not_called()
