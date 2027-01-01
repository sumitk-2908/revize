from itertools import pairwise
from types import SimpleNamespace
from unittest.mock import Mock, call

import pytest
from app.file_types import MAX_EXTRACTED_TEXT_CHARS
from app.rag import (
    CHUNK_CHARS,
    CHUNK_OVERLAP,
    chunk_document,
    practice_query,
    retrieve_document,
)

REVISION = "17c7cbca-cefb-411f-841b-e23d17d60281"
GENERATION = "82d03711-5a8c-4946-8f67-4d6bd648e30f"
DOCUMENT = 42


def _payload(*, state="ready", candidates=None, **fields):
    return {
        "state": state,
        "source_revision": REVISION,
        "generation_id": GENERATION if state == "ready" else None,
        "candidates": candidates or [],
        **fields,
    }


def _client(*payloads):
    client = Mock()
    client.rpc.return_value.execute.side_effect = [
        item if isinstance(item, Exception) else SimpleNamespace(data=item)
        for item in payloads
    ]
    return client


def _candidate(index, content, *, page=1, heading=None, **fields):
    return {
        "id": f"chunk-{index}",
        "document_id": DOCUMENT,
        "generation_id": GENERATION,
        "chunk_index": index,
        "page_number": page,
        "heading": heading,
        "content": content,
        "source_start": 10,
        "source_end": 10 + len(content),
        "low_confidence": False,
        **fields,
    }


def test_chunks_preserve_page_numbers_offsets_and_confidence():
    pages = [
        {"page_number": 1, "text": "  # Intro\nNative text.  ", "method": "pdf_text"},
        {"page_number": 2, "text": "\n\n", "method": "empty"},
        {
            "page_number": 3,
            "text": "  Scanned page.\n",
            "method": "ocr",
            "low_confidence": True,
        },
    ]
    chunks = chunk_document("legacy joined text", pages)

    assert [chunk["page_number"] for chunk in chunks] == [1, 3]
    assert [chunk["chunk_index"] for chunk in chunks] == [0, 1]
    assert [chunk["low_confidence"] for chunk in chunks] == [False, True]
    assert chunks[0]["heading"] == "Intro"
    for chunk in chunks:
        text = pages[chunk["page_number"] - 1]["text"]
        assert text[chunk["source_start"] : chunk["source_end"]] == chunk["content"]


def test_flat_text_never_uses_user_typed_page_numbers():
    content = "Page 23\nA plain text document."

    assert chunk_document(content, None)[0]["page_number"] is None
    assert chunk_document(content, []) == []
    assert chunk_document(None, None) == []


def test_long_unbroken_input_makes_progress_without_an_overlap_only_tail():
    content = "x" * (CHUNK_CHARS * 3) + " " * CHUNK_CHARS
    chunks = chunk_document(content, None)

    assert all(0 < len(chunk["content"]) <= CHUNK_CHARS for chunk in chunks)
    assert chunks[-1]["source_end"] == len(content.rstrip())
    for previous, current in pairwise(chunks):
        assert current["source_end"] > previous["source_end"]
        assert current["source_start"] == previous["source_end"] - CHUNK_OVERLAP


def test_chunk_boundary_prefers_a_section_heading():
    left = "# First\n" + "x" * 800 + "\n\n"
    right = "# Second\n" + "y" * 600

    first, second = chunk_document(left + right, None)

    assert first["content"] == left.rstrip()
    assert first["heading"] == "First"
    assert second["heading"] == "Second"


def test_retrieval_normalizes_question_and_retries_ready_no_hit_as_or():
    hit = _candidate(0, "Photosynthesis takes place in chloroplasts.")
    client = _client(_payload(), _payload(candidates=[hit]))

    result = retrieve_document(
        client, DOCUMENT, "Can you tell me about Photosynthesis and ATP?"
    )

    assert result == {
        "state": "ready",
        "source_revision": REVISION,
        "generation_id": GENERATION,
        "passages": [hit],
    }
    assert client.rpc.call_args_list == [
        call(
            "search_index",
            {
                "p_document_id": DOCUMENT,
                "p_query": "photosynthesis atp",
                "p_overview": False,
            },
        ),
        call(
            "search_index",
            {
                "p_document_id": DOCUMENT,
                "p_query": "|photosynthesis atp",
                "p_overview": False,
            },
        ),
    ]


def test_retrieval_keeps_ranked_distinct_passages_within_budget():
    best = _candidate(0, "Chlorophyll absorbs red and blue light.")
    duplicate = _candidate(1, best["content"], page=2)
    alternate = _candidate(2, "Plants use sunlight to make glucose.", page=3)
    extra = _candidate(3, "Another relevant sentence.", page=4)
    client = _client(_payload(candidates=[best, duplicate, alternate, extra]))
    budget = len(best["content"]) + len(alternate["content"])

    result = retrieve_document(
        client, DOCUMENT, "chlorophyll", prompt_char_budget=budget
    )

    assert result["passages"] == [best, alternate]
    client.rpc.assert_called_once()


def test_overviews_select_across_sections_and_limit_passage_count():
    rows = [
        _candidate(
            i,
            f"{i} gives a distinct passage.",
            page=i + 1,
            heading="Repeated" if i < 2 else None,
        )
        for i in range(8)
    ]
    client = _client(_payload(candidates=rows))

    result = retrieve_document(
        client, DOCUMENT, "Give me an overview of this document."
    )

    assert [row["chunk_index"] for row in result["passages"]][:3] == [0, 7, 3]
    assert len(result["passages"]) == 5
    assert client.rpc.call_args.args[1]["p_overview"] is True


@pytest.mark.parametrize(
    ("payload", "state"),
    [
        (_payload(state="pending", content_text="chlorophyll"), "pending"),
        (_payload(state="unavailable", content_text="chlorophyll"), "unavailable"),
        (
            _payload(candidates=[_candidate(0, "chlorophyll", document_id=7)]),
            "unavailable",
        ),
        (
            _payload(
                candidates=[_candidate(0, "chlorophyll", generation_id="retired")]
            ),
            "unavailable",
        ),
        (
            _payload(
                state="unindexed", source_revision=None, content_text="chlorophyll"
            ),
            "unavailable",
        ),
        (TimeoutError(), "unavailable"),
    ],
)
def test_uncertainty_and_pending_never_read_a_wider_source(payload, state):
    client = _client(payload)

    assert retrieve_document(client, DOCUMENT, "about chlorophyll")["state"] == state
    client.rpc.assert_called_once()
    client.table.assert_not_called()


def test_relaxed_lookup_fails_closed_if_source_changes():
    client = _client(
        _payload(), _payload(state="unindexed", content_text="chlorophyll")
    )

    result = retrieve_document(client, DOCUMENT, "chlorophyll plants")

    assert result["state"] == "unavailable"
    assert result["passages"] == []


def test_ready_miss_never_uses_text_outside_the_active_generation():
    client = _client(_payload(content_text="chlorophyll"))

    result = retrieve_document(client, DOCUMENT, "chlorophyll")

    assert result["state"] == "no_evidence"
    assert result["passages"] == []
    client.rpc.assert_called_once()


def test_unindexed_matching_uses_only_text_from_authorized_rpc():
    text = "Page 8\nChloroplasts contain chlorophyll."
    client = _client(_payload(state="unindexed", content_text=text))

    result = retrieve_document(client, DOCUMENT, "What does a chloroplast contain?")

    assert result["state"] == "ready"
    assert result["source_revision"] == REVISION
    assert result["generation_id"] is None
    assert result["passages"][0]["page_number"] is None
    assert result["passages"][0]["content"] == text
    client.table.assert_not_called()


def test_unindexed_matching_is_bounded_and_distinguishes_no_evidence_from_pending():
    client = _client(
        _payload(
            state="unindexed",
            content_text=" " * MAX_EXTRACTED_TEXT_CHARS + "chlorophyll",
        )
    )

    result = retrieve_document(client, DOCUMENT, "chlorophyll")

    assert result["state"] == "no_evidence"
    assert result["passages"] == []

@pytest.mark.parametrize("prompt", [None, "Quiz me!", "Give me 2 MCQs and a long answer"])
def test_format_only_practice_uses_overview(prompt):
    assert practice_query(prompt) == "overview"


def test_practice_retrieves_topic_without_format_words():
    assert practice_query("Give me three hard short-answer questions on linear approximation") == "linear approximation"
