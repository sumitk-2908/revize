"""Local, advisory duplicate matching for admin triage."""

import asyncio
import re
import unicodedata
from heapq import nlargest

_WORDS = re.compile(r"[^\W_]+")
_SHINGLE_SIZE = 4
_MIN_TEXT_SHINGLES = 12
_MIN_TITLE_WORDS = 3
# Calibrated against the labeled copy, OCR, revision, and distinct-document pairs
# in test_ai_duplicates.py.
_TITLE_OVERLAP = 2 / 3
_STRONG_TEXT_OVERLAP = 0.60
_TEXT_OVERLAP_WITH_TITLE = 0.40
_PAGE_SIZE = 16
_RESULT_LIMIT = 5
_CANDIDATE_COLUMNS = "id,title,content_text,file_sha256"


def _words(text: str | None) -> list[str]:
    return _WORDS.findall(unicodedata.normalize("NFKC", text or "").casefold())


def _shingles(text: str | None) -> set[tuple[str, ...]]:
    words = _words(text)
    return set(zip(*(words[offset:] for offset in range(_SHINGLE_SIZE))))


def _overlap(left: set, right: set) -> float:
    shared = len(left & right)
    return shared / (len(left) + len(right) - shared) if shared else 0.0


def _rank_candidate(
    source_title: set[str],
    source_text: set[tuple[str, ...]],
    source_hash: str | None,
    candidate: dict,
) -> tuple[tuple[bool, float, float, int], dict] | None:
    candidate_id = candidate["id"]
    title_overlap = _overlap(source_title, set(_words(candidate["title"])))
    same_file = bool(source_hash and source_hash == candidate.get("file_sha256"))
    if same_file:
        return (True, 0.0, title_overlap, -candidate_id), {
            "id": candidate_id,
            "title": candidate["title"],
            "reasons": ["Matching file checksum"],
        }

    candidate_text = _shingles(candidate.get("content_text"))
    text_comparable = min(len(source_text), len(candidate_text)) >= _MIN_TEXT_SHINGLES
    text_overlap = _overlap(source_text, candidate_text) if text_comparable else 0.0
    title_match = len(source_title) >= _MIN_TITLE_WORDS and title_overlap == 1.0
    similar_title = (
        len(source_title) >= _MIN_TITLE_WORDS and title_overlap >= _TITLE_OVERLAP
    )
    if text_overlap >= _STRONG_TEXT_OVERLAP or (
        similar_title and text_overlap >= _TEXT_OVERLAP_WITH_TITLE
    ):
        reasons = [f"{text_overlap:.0%} overlap in four-word text sequences"]
        if similar_title:
            reasons.append(
                "Matching title words" if title_match else "Similar title words"
            )
    elif title_match and not text_comparable:
        reasons = ["Matching title words", "Too little extracted text to compare"]
    else:
        return None

    return (False, text_overlap, title_overlap, -candidate_id), {
        "id": candidate_id,
        "title": candidate["title"],
        "reasons": reasons,
    }


def _find_duplicates(db, doc: dict) -> list[dict]:
    title = set(_words(doc["title"]))
    shingles = _shingles(doc.get("content_text"))
    file_hash = doc.get("file_sha256")
    if (
        not file_hash
        and len(title) < _MIN_TITLE_WORDS
        and len(shingles) < _MIN_TEXT_SHINGLES
    ):
        return []

    matches = []
    last_id = None
    while True:
        query = (
            db.table("documents")
            .select(_CANDIDATE_COLUMNS)
            .eq("subject", doc["subject"])
            .neq("id", doc["id"])
        )
        if last_id is not None:
            query = query.gt("id", last_id)
        rows = query.order("id").limit(_PAGE_SIZE).execute().data
        if not rows:
            break

        for candidate in rows:
            match = _rank_candidate(title, shingles, file_hash, candidate)
            if match is not None:
                matches.append(match)
        if len(rows) < _PAGE_SIZE:
            break
        last_id = rows[-1]["id"]

    return [
        result
        for _, result in nlargest(_RESULT_LIMIT, matches, key=lambda match: match[0])
    ]


async def find_duplicates(db, doc: dict) -> list[dict]:
    """Compare same-subject documents without blocking the event loop."""
    return await asyncio.to_thread(_find_duplicates, db, doc)
