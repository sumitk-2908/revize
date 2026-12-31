"""Page-aware chunking and scoped lexical evidence retrieval."""

import re
from bisect import bisect_left, bisect_right
from collections.abc import Sequence
from typing import TypedDict

from .file_types import MAX_EXTRACTED_TEXT_CHARS, ExtractionPage

CHUNKER_VERSION = 1
CHUNK_CHARS = 1200
CHUNK_OVERLAP = 160
MAX_PASSAGES = 5
DEFAULT_PROMPT_CHAR_BUDGET = 6000

_HEADING = re.compile(
    r"(?m)^[^\S\n]*(?:#{1,6}[ \t]+(?P<markdown>[^\r\n]{1,96})"
    r"|(?P<plain>[A-Z][A-Z0-9 &'()/,:–-]{2,95}))[^\S\n]*$"
)
_PARAGRAPH = re.compile(r"\n[^\S\n]*\n")
_SENTENCE = re.compile(r"[.!?](?=\s)")
_WORD = re.compile(r"[^\W_]+")
_OVERVIEW = re.compile(
    r"^\s*(?:(?:can|could|would) you\s+)?(?:please\s+)?summari[sz]e\b"
    r"|\b(?:summary|overview|main points|key takeaways) (?:of|from)\b"
    r"|^\s*(?:summary|overview|main points|key takeaways)[?!.\s]*$"
    r"|\bwhat (?:is|are) (?:this|the) (?:document|file|notes|chapter) about\b"
)
_QUERY_FILLER = frozenset(
    "a about am an and are as at be been being by can could did do does explain find "  # noqa: SIM905
    "for from give had has have how i in is it its may me might of on or our please "
    "say says shall should show some tell than that the their them then there these "
    "they this those to us was we were what when where which who why will with would "
    "you your document file passage source notes".split()
)


class Chunk(TypedDict):
    chunk_index: int
    page_number: int | None
    heading: str | None
    content: str
    token_estimate: int
    source_start: int
    source_end: int
    low_confidence: bool


def _chunk_page(
    text: str, page_number: int | None, low_confidence: bool, chunks: list[Chunk]
) -> None:
    headings = list(_HEADING.finditer(text))
    heading_offsets = [match.start() for match in headings]
    boundaries = (
        heading_offsets,
        [match.end() for match in _PARAGRAPH.finditer(text)],
        [match.end() for match in _SENTENCE.finditer(text)],
    )
    start = 0
    previous_end = 0
    while start < len(text):
        end = min(start + CHUNK_CHARS, len(text))
        if end < len(text):
            earliest_split = start + CHUNK_CHARS * 3 // 5
            for offsets in boundaries:
                index = bisect_right(offsets, end) - 1
                if index >= 0 and offsets[index] >= earliest_split:
                    end = offsets[index]
                    break

        raw = text[start:end]
        content = raw.strip()
        if content and text[max(start, previous_end) : end].strip():
            source_start = start + len(raw) - len(raw.lstrip())
            source_end = source_start + len(content)
            # The leading overlap can contain the tail of the previous section.
            heading_index = (
                bisect_right(heading_offsets, max(source_start, previous_end)) - 1
            )
            if heading_index < 0 and bisect_left(heading_offsets, source_end):
                heading_index = 0
            heading = None
            if heading_index >= 0:
                match = headings[heading_index]
                heading = (
                    match.group("markdown") or match.group("plain")
                ).strip() or None
            chunks.append(
                {
                    "chunk_index": len(chunks),
                    "page_number": page_number,
                    "heading": heading,
                    "content": content,
                    "token_estimate": (len(content) + 3) // 4,
                    "source_start": source_start,
                    "source_end": source_end,
                    "low_confidence": low_confidence,
                }
            )
        if end == len(text):
            break
        previous_end = end
        start = max(start + 1, end - CHUNK_OVERLAP)


def chunk_document(
    content_text: str | None, extraction_pages: Sequence[ExtractionPage] | None
) -> list[Chunk]:
    """Build ordered chunks with half-open offsets into the supplied page text."""
    chunks: list[Chunk] = []
    if extraction_pages is None:
        _chunk_page(content_text or "", None, False, chunks)
        return chunks
    for page in extraction_pages:
        page_number = page.get("page_number")
        if type(page_number) is not int or page_number < 1:
            page_number = None
        _chunk_page(
            page["text"], page_number, page.get("low_confidence") is True, chunks
        )
    return chunks


def _terms(query: str) -> list[str]:
    words = _WORD.findall(query[:1024].casefold())
    return list(dict.fromkeys(word for word in words if word not in _QUERY_FILLER))[:12]


_PRACTICE_FILLER = frozenset(
    "quiz practice test ask generate create make prepare want need whole entire "  # noqa: SIM905
    "questions question problems problem mcq mcqs multiple choice short long answer "
    "answers written my grade mark easy medium hard mixed mix one two three four "
    "five six seven eight nine ten".split()
)


def practice_query(prompt: str | None) -> str:
    """Keep format instructions out of lexical search, including its 12-term limit."""
    terms = (
        word for word in _WORD.findall((prompt or "").casefold())
        if word not in _QUERY_FILLER and word not in _PRACTICE_FILLER and not word.isdigit()
    )
    return " ".join(dict.fromkeys(terms)) or "overview"


def grading_query(question: str, rubric: list[str] | None) -> str:
    """Keep rubric terms in the 12-term retrieval window even for long questions."""
    if not rubric:
        return question
    combined = " ".join([question, *rubric])
    if len(combined) <= 1024 and len(_terms(question)) <= 6:
        return combined
    return " ".join([*_terms(question)[:6], *_terms(" ".join(rubric))[:6]])


def _word_form(word: str) -> str:
    if len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
        return word[:-1]
    return word


def excerpt_window(text: str, query: str, width: int) -> tuple[int, str]:
    """Keep a query match in the excerpt even near the end of a long chunk."""
    if len(text) <= width or _OVERVIEW.search(query.casefold()):
        return 0, text[:width]
    forms = {_word_form(term) for term in _terms(query)}
    for word in _WORD.finditer(text):
        if _word_form(word.group().casefold()) in forms:
            start = min(len(text) - width, max(0, word.start() - width // 3))
            return start, text[start : start + width]
    return 0, text[:width]


def _local_candidates(
    content: str, query_terms: list[str], overview: bool
) -> list[Chunk]:
    chunks = chunk_document(content[:MAX_EXTRACTED_TEXT_CHARS], None)
    if overview:
        return chunks
    forms = {_word_form(word) for word in query_terms}
    scored = []
    for chunk in chunks:
        words = {
            _word_form(word) for word in _WORD.findall(chunk["content"].casefold())
        }
        matches = len(forms & words)
        if matches:
            scored.append((matches, chunk))
    scored.sort(key=lambda pair: (-pair[0], pair[1]["chunk_index"]))
    return [chunk for _, chunk in scored]


def _shingles(content: str) -> set[tuple[str, ...]]:
    words = _WORD.findall(content.casefold())
    if not words:
        return {(content.casefold(),)}
    width = min(4, len(words))
    return {
        tuple(words[start : start + width]) for start in range(len(words) - width + 1)
    }


def _select_passages(candidates: list, overview: bool, budget: int) -> list:
    remaining = [(chunk, _shingles(chunk["content"])) for chunk in candidates]
    selected = []
    selected_shingles = []
    sections = set()
    while remaining and len(selected) < MAX_PASSAGES:
        if overview and selected:
            # Prefer unrepresented sections, then maximize distance from chosen excerpts.
            def diversity(candidate):
                chunk = candidate[0]
                section = chunk.get("heading") or chunk["page_number"]
                distance = min(
                    abs(chunk["chunk_index"] - item["chunk_index"]) for item in selected
                )
                return section not in sections, distance

            index = max(range(len(remaining)), key=lambda i: diversity(remaining[i]))
        else:
            index = 0
        chunk, shingles = remaining.pop(index)
        size = len(chunk["content"])
        if size > budget or any(
            len(shingles & previous) >= 0.8 * min(len(shingles), len(previous))
            for previous in selected_shingles
        ):
            continue
        selected.append(chunk)
        selected_shingles.append(shingles)
        sections.add(chunk.get("heading") or chunk["page_number"])
        budget -= size
    return selected


def _result(state: str, revision=None, generation=None, passages=None) -> dict:
    return {
        "state": state,
        "source_revision": revision,
        "generation_id": generation,
        "passages": passages or [],
    }


def _read_index(client, document_id: int, query: str, overview: bool) -> dict | None:
    try:
        response = client.rpc(
            "search_index",
            {
                "p_document_id": document_id,
                "p_query": query,
                "p_overview": overview,
            },
        ).execute()
        payload = response.data
    except Exception:  # noqa: BLE001
        # The RPC is the only authorization boundary. Its failure cannot grant fallback.
        return None
    return payload if isinstance(payload, dict) else None


def _valid_candidate(chunk, document_id: int, generation: str) -> bool:
    if not isinstance(chunk, dict):
        return False
    index = chunk.get("chunk_index")
    page = chunk.get("page_number")
    heading = chunk.get("heading")
    content = chunk.get("content")
    start = chunk.get("source_start")
    end = chunk.get("source_end")
    return (
        type(chunk.get("document_id")) is int
        and chunk["document_id"] == document_id
        and chunk.get("generation_id") == generation
        and isinstance(chunk.get("id"), str)
        and bool(chunk["id"])
        and type(index) is int
        and index >= 0
        and "page_number" in chunk
        and (page is None or (type(page) is int and page >= 1))
        and (heading is None or isinstance(heading, str))
        and isinstance(content, str)
        and bool(content.strip())
        and type(start) is int
        and type(end) is int
        and start >= 0
        and end - start == len(content)
        and type(chunk.get("low_confidence")) is bool
    )


def retrieve_document(
    client,
    document_id: int,
    query: str,
    *,
    prompt_char_budget: int = DEFAULT_PROMPT_CHAR_BUDGET,
) -> dict:
    """Retrieve scoped passages through the service-only index RPC."""
    overview = bool(_OVERVIEW.search(query[:1024].casefold()))
    terms = _terms(query)
    search_query = " ".join(terms)
    expected_index = None

    for attempt in range(2):
        payload = _read_index(client, document_id, search_query, overview)
        if payload is None:
            return _result("unavailable")
        state = payload.get("state")
        if state == "pending":
            return _result("pending")
        if state not in ("ready", "unindexed"):
            return _result("unavailable")

        revision = payload.get("source_revision")
        generation = payload.get("generation_id")
        candidates = payload.get("candidates")
        if not isinstance(revision, str) or not revision:
            return _result("unavailable")
        if expected_index is not None and (revision, generation) != expected_index:
            return _result("unavailable")
        if not isinstance(candidates, list):
            return _result("unavailable")

        if state == "unindexed":
            content = payload.get("content_text")
            if generation is not None or candidates or not isinstance(content, str):
                return _result("unavailable")
            candidates = (
                _local_candidates(content, terms, overview) if overview or terms else []
            )
        else:
            if (
                not isinstance(generation, str)
                or not generation
                or not all(
                    _valid_candidate(chunk, document_id, generation)
                    for chunk in candidates
                )
            ):
                return _result("unavailable")
            if not candidates and not overview and len(terms) > 1 and attempt == 0:
                expected_index = (revision, generation)
                search_query = "|" + search_query
                continue
            if not overview and not terms:
                candidates = []

        passages = _select_passages(candidates, overview, prompt_char_budget)
        return _result(
            "ready" if passages else "no_evidence", revision, generation, passages
        )

    return _result("unavailable")
