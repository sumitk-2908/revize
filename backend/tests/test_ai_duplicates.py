from types import SimpleNamespace

import pytest

from app import ai_duplicates

_BODY = (
    "Choose a coordinate system with its origin at the pivot. Draw each external "
    "force on the beam before summing moments about the chosen point. A clockwise "
    "moment contributes a negative term to the balance equation. If the support "
    "reaction passes through the pivot, its lever arm vanishes. Check vertical "
    "force equilibrium separately and report the reactions with their units."
)
_APPENDIX = (
    "For the next exercise measure the length of the cantilever using the scale "
    "shown in the diagram. Repeat the calculation for a load applied halfway "
    "along the span. State your assumptions and give an estimate of the uncertainty."
)
_SAME_TOPIC = (
    "A distributed load can be replaced by a resultant through the centroid of the "
    "load diagram. Resolve the applied forces into horizontal and vertical components. "
    "Use the shear force diagram to identify locations where bending moments reach "
    "a maximum. Compare the response of a fixed beam to that of a simply supported beam."
)


def _document(document_id=1, title="Beam equilibrium guide", content=_BODY, **fields):
    return {
        "id": document_id,
        "title": title,
        "subject": "mechanics",
        "content_text": content,
        **fields,
    }


class _DocumentQuery:
    def __init__(self, db):
        self.db = db
        self.rows = db.rows.copy()

    def select(self, columns):
        assert columns == "id,title,content_text,file_sha256"
        return self

    def eq(self, key, value):
        self.rows = [row for row in self.rows if row[key] == value]
        return self

    def neq(self, key, value):
        self.rows = [row for row in self.rows if row[key] != value]
        return self

    def gt(self, key, value):
        self.rows = [row for row in self.rows if row[key] > value]
        return self

    def order(self, key):
        self.rows.sort(key=lambda row: row[key])
        return self

    def limit(self, count):
        self.rows = self.rows[:count]
        return self

    def execute(self):
        self.db.page_reads += 1
        return SimpleNamespace(data=self.rows)


class _Database:
    def __init__(self, rows):
        self.rows = rows
        self.page_reads = 0

    def table(self, name):
        assert name == "documents"
        return _DocumentQuery(self)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("source", "candidate", "expected_reason"),
    [
        pytest.param(
            _document(),
            _document(2, "Guide: BEAM equilibrium!", _BODY.upper().replace(" ", "\n")),
            "100% overlap in four-word text sequences",
            id="duplicate-reordered-title-and-reflowed-text",
        ),
        pytest.param(
            _document(),
            _document(2, "Statics reference", _BODY.replace("vanishes", "van1shes")),
            "overlap in four-word text sequences",
            id="duplicate-retitle-with-ocr-noise",
        ),
        pytest.param(
            _document(),
            _document(2, "Beam equilibrium guide revised", f"{_BODY} {_APPENDIX}"),
            "Similar title words",
            id="duplicate-shared-body-with-extra-material",
        ),
        pytest.param(
            _document(content=None),
            _document(2, "ＢＥＡＭ equilibrium GUIDE", "   "),
            "Too little extracted text to compare",
            id="candidate-matching-descriptive-titles-without-text",
        ),
        pytest.param(
            _document(),
            _document(2, content=_SAME_TOPIC),
            None,
            id="distinct-documents-with-identical-title-and-topic",
        ),
        pytest.param(
            _document(),
            _document(2, "Worked example set", f"{_BODY} {_APPENDIX}"),
            None,
            id="distinct-title-with-only-moderate-text-overlap",
        ),
        pytest.param(
            _document(title="Lecture notes", content=None),
            _document(2, "Lecture Notes", ""),
            None,
            id="generic-title-without-evidence",
        ),
        pytest.param(
            _document(
                title="First experiment",
                content="Department of mechanical engineering " * 10,
            ),
            _document(
                2, "Second experiment", "Department of mechanical engineering " * 10
            ),
            None,
            id="repeated-boilerplate-alone",
        ),
    ],
)
async def test_labeled_duplicate_pairs(source, candidate, expected_reason):
    results = await ai_duplicates.find_duplicates(_Database([candidate]), source)

    if expected_reason is None:
        assert results == []
    else:
        assert len(results) == 1
        assert results[0]["id"] == candidate["id"]
        assert results[0]["title"] == candidate["title"]
        assert any(expected_reason in reason for reason in results[0]["reasons"])


@pytest.mark.asyncio
async def test_shortlist_paginates_and_ranks_with_stable_ties(monkeypatch):
    monkeypatch.setattr(ai_duplicates, "_PAGE_SIZE", 3)
    source = _document(file_sha256="a" * 64)
    rows = [
        _document(20, "Exact copy", None, file_sha256=source["file_sha256"]),
        _document(10, content=None),
        _document(
            9, "Other subject", subject="statistics", file_sha256=source["file_sha256"]
        ),
        *[_document(document_id) for document_id in (8, 6, 5, 4, 3, 2)],
        source,
    ]
    db = _Database(rows)

    results = await ai_duplicates.find_duplicates(db, source)

    assert [match["id"] for match in results] == [20, 2, 3, 4, 5]
    assert results[0]["reasons"] == ["Matching file checksum"]
    assert db.page_reads == 3
