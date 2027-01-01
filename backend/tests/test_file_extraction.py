import io

import fitz
import pytest
from PIL import Image

from app import file_types


def _pdf_with_sparse_pages() -> bytes:
    scan = io.BytesIO()
    Image.new("RGB", (60, 60), "black").save(scan, format="PNG")
    with fitz.open() as document:
        document.new_page().insert_text((25, 25), "The first page contains a full paragraph of searchable notes.")
        document.new_page()
        document.new_page().insert_image(fitz.Rect(20, 20, 80, 80), stream=scan.getvalue())
        document.new_page().insert_image(fitz.Rect(20, 20, 80, 80), stream=scan.getvalue())
        document.new_page().insert_text((25, 25), "A final chapter closes the handout with a summary and references.")
        return document.tobytes()


def test_mixed_pdf_defers_inline_ocr_then_records_sparse_pages_offline(monkeypatch):
    spec = file_types.spec_for_filename("mixed.pdf")
    data = _pdf_with_sparse_pages()
    ocr_reads = iter([("Printed notes from the third page", 93.2), ("Unreadable handwriting", 31.0)])
    calls = []

    def read_ocr(image):
        calls.append(image.size)
        return next(ocr_reads)

    monkeypatch.setattr(file_types, "_ocr_page", read_ocr)
    inline = file_types.extract_document(spec, data)

    assert calls == []
    assert inline.partial
    assert inline.pages[1] == {"page_number": 2, "text": "", "method": "pdf_text"}
    assert [page["method"] for page in inline.pages[2:4]] == ["ocr_pending", "ocr_pending"]

    offline = file_types.extract_document(spec, data, max_ocr_pages=None)

    assert len(calls) == 2
    assert [page["page_number"] for page in offline.pages] == [1, 2, 3, 4, 5]
    assert offline.pages[2] == {
        "page_number": 3,
        "method": "ocr",
        "text": "Printed notes from the third page",
        "confidence": 93.2,
    }
    assert offline.pages[3] == {
        "page_number": 4,
        "method": "ocr",
        "text": "",
        "confidence": 31.0,
        "low_confidence": True,
    }
    assert offline.partial
    assert "Printed notes" in offline.content_text
    assert "Unreadable handwriting" not in offline.content_text
    assert "A final chapter" in offline.content_text


def test_pdf_character_budget_preserves_slots_and_marks_partial(monkeypatch):
    def unexpected_ocr(image):
        pytest.fail("OCR should be deferred after the character budget is exhausted")

    monkeypatch.setattr(file_types, "_ocr_page", unexpected_ocr)
    result = file_types.extract_document(
        file_types.spec_for_filename("mixed.pdf"), _pdf_with_sparse_pages(),
        max_chars=12, max_ocr_pages=None,
    )

    assert result.content_text == "The first pa"
    assert result.partial
    assert len(result.pages) == 5
    assert [page["text"] for page in result.pages[1:]] == ["", "", "", ""]
    assert all(page["method"] != "ocr_pending" for page in result.pages)


def test_non_paginated_text_does_not_treat_typed_heading_as_page_number():
    result = file_types.extract_document(
        file_types.spec_for_filename("notes.md"), b"Page 14\nSome revision notes",
    )

    assert result.pages == [{"page_number": None, "method": "text", "text": result.content_text}]
    assert not result.partial
