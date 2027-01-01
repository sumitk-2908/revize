"""PR7 admin service contract with isolated provider, storage and admission."""

from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app import ai_triage, llm
from app.auth import verify_admin
from app.main import app
from app.routers import ai_content

URL = "/api/v1/documents/12/ai-content/triage"
REQUEST = {"client_request_id": str(uuid4())}
DOC = {
    "id": 12,
    "title": "Exam",
    "subject": "Physics",
    "module_id": 1,
    "category": "notes",
    "status": "pending",
    "content_text": "Private text",
    "ai_revision": str(uuid4()),
    "extraction_partial": True,
    "extraction_pages": [
        {"page_number": 1, "text": "Private text", "confidence": 86},
        {"page_number": 2, "text": "", "confidence": 30},
        {"page_number": 3, "text": "Native"},
    ],
}
SUBJECTS = [
    {"name": "Physics", "is_non_module": False, "modules": [{"module_number": 14}]},
    {"name": "Other", "is_non_module": True, "modules": [{"module_number": 1}]},
]


@pytest.fixture
def db(monkeypatch):
    tables = {
        name: MagicMock()
        for name in ["document_ai_triage", "subjects", "document_generations"]
    }
    client = MagicMock()
    client.table.side_effect = tables.__getitem__
    tables["subjects"].select.return_value.execute.return_value.data = SUBJECTS
    tables[
        "document_ai_triage"
    ].select.return_value.eq.return_value.eq.return_value.execute.return_value.data = []
    monkeypatch.setattr(ai_content, "supabase", client)
    monkeypatch.setattr(ai_content, "_document_or_404", lambda *_: DOC.copy())
    monkeypatch.setattr(ai_triage, "find_duplicates", AsyncMock(return_value=[]))
    monkeypatch.setattr(ai_triage.settings, "AI_TRIAGE_ENABLED", True)
    monkeypatch.setattr(llm, "task_configured", lambda task: task == "triage")
    monkeypatch.setattr(
        llm,
        "triage_document",
        AsyncMock(
            return_value=llm.LLMResult(
                data=llm.DocumentTriageResult(
                    suggested_subject="physics",
                    suggested_module=14,
                    suggested_category="pyq",
                    suggested_tags=["waves"],
                    confidence=0.7,
                    reasoning="Exam questions",
                ),
                model="actual-model",
                sampled=True,
                total_tokens=12,
            )
        ),
    )
    monkeypatch.setattr(
        ai_triage.ai_admission,
        "_transition",
        AsyncMock(
            return_value={
                "id": str(uuid4()),
                "state": "reserved",
            }
        ),
    )
    app.dependency_overrides[verify_admin] = lambda: {"id": str(uuid4())}
    yield client
    app.dependency_overrides.pop(verify_admin)


def test_pending_diagnostics_expose_no_source(db, test_client):
    response = test_client.get(URL)
    assert response.status_code == 200
    assert (
        "Private text" not in response.text and DOC["ai_revision"] not in response.text
    )
    assert response.json() == {
        "enabled": True,
        "configured": True,
        "partial": True,
        "pages_total": 3,
        "pages_with_text": 2,
        "unreadable_pages": [2],
        "ocr_confidence": 58,
        "has_text": True,
        "index_status": "approval_required",
        "source_current": None,
        "suggestion": None,
        "duplicates": [],
    }
    db.table("document_generations").select.assert_not_called()
    llm.triage_document.assert_not_called()


def test_unpaged_text_does_not_invent_page_or_confidence():
    result = ai_triage.extraction(
        dict(DOC, extraction_pages=[{"page_number": None, "text": "text"}])
    )
    assert (
        result["unreadable_pages"]
        is result["pages_with_text"]
        is result["ocr_confidence"]
        is None
    )


@pytest.mark.parametrize(
    "state,fresh,expected",
    [
        ("active", True, ("ready", True)),
        ("active", False, ("unavailable", False)),
        ("building", True, ("pending", None)),
        ("failed", True, ("failed", None)),
    ],
)
def test_index_revision(db, state, fresh, expected):
    job = {"state": state, "source_revision": DOC["ai_revision"] if fresh else "old"}
    db.table(
        "document_generations"
    ).select.return_value.eq.return_value.in_.return_value.execute.return_value.data = [
        job
    ]
    assert ai_triage.index_state(db, dict(DOC, status="approved"), True) == expected


@pytest.mark.parametrize(
    "subject,module,expected",
    [
        (" Physics ", 14, ("Physics", 14)),
        ("Physics", 2, ("Physics", None)),
        ("Other", 1, ("Other", None)),
        ("Invented", 14, (None, None)),
    ],
)
def test_catalog_resolution(db, subject, module, expected):
    result = ai_triage.resolve(
        {"suggested_subject": subject, "suggested_module": module},
        ai_triage.catalog(db),
    )
    assert (result["suggested_subject"], result["suggested_module"]) == expected


def test_generation_stores_advice_only_and_uses_admission(db, test_client):
    response = test_client.post(URL, json=REQUEST)
    assert response.status_code == 200, response.text
    transition = ai_triage.ai_admission._transition
    assert transition.await_count == 1  # the SQL write also settles the request
    assert transition.call_args.kwargs["feature"] == "triage"
    assert llm.triage_document.call_args.kwargs["subjects"] == {
        "Physics": [14],
        "Other": [],
    }
    row = db.table("document_ai_triage").upsert.call_args.args[0]
    assert row["request_id"] == transition.return_value["id"]
    assert row["model"] == "actual-model" and row["sampled"]
    assert row["source_revision"] == DOC["ai_revision"]
    assert row["suggested_module"] == 14 and row["suggested_subject"] == "Physics"
    assert row["suggested_tags"] == ["waves"] and row["suggested_category"] == "pyq"
    assert "ocr_quality_score" not in row and "content_text" not in row


@pytest.mark.parametrize(
    "updates,enabled,code",
    [
        ({"content_text": "  "}, True, 422),
        ({"status": "rejected"}, True, 409),
        ({}, False, 503),
    ],
)
def test_ineligible_never_reserves(
    db, test_client, monkeypatch, updates, enabled, code
):
    monkeypatch.setattr(ai_content, "_document_or_404", lambda *_: dict(DOC, **updates))
    monkeypatch.setattr(ai_triage.settings, "AI_TRIAGE_ENABLED", enabled)
    assert test_client.post(URL, json=REQUEST).status_code == code
    ai_triage.ai_admission._transition.assert_not_called()
    llm.triage_document.assert_not_called()


@pytest.mark.parametrize(
    "state,expected", [("reserved", 202), ("success", 200), ("cancelled", 409)]
)
def test_replay_never_regenerates(db, test_client, state, expected):
    ai_triage.ai_admission._transition.return_value = {"repeat": True, "state": state}
    assert test_client.post(URL, json=REQUEST).status_code == expected
    llm.triage_document.assert_not_called()


def test_stale_write_conflicts_and_settles_failure(db, test_client):
    error = RuntimeError("hidden database error")
    error.code = "40001"
    db.table("document_ai_triage").upsert.return_value.execute.side_effect = error
    response = test_client.post(URL, json=REQUEST)
    assert response.status_code == 409 and "hidden" not in response.text
    assert ai_triage.ai_admission._transition.call_args.kwargs["state"] == "error"
