"""Private, formative document tutoring. No publication or progress writes."""

from typing import Literal
from uuid import UUID, uuid4

from app import ai_admission, llm, llm_budget, rag
from app.routers import ai_assistant as assistant
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

router = APIRouter(prefix="/documents/{document_id}/tutor")
TEXT = r"^[^\x00]+$"


class TutorRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID


class ExplainRequest(TutorRequest):
    concept: str = Field(min_length=1, max_length=2000, pattern=TEXT)
    level: Literal["eli5", "undergrad", "exam_prep"] = "undergrad"


class PracticeRequest(TutorRequest):
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    topic: str | None = Field(None, min_length=1, max_length=256, pattern=TEXT)
    mcq_count: int = Field(3, strict=True, ge=0, le=5)
    short_answer_count: int = Field(2, strict=True, ge=0, le=3)

    @model_validator(mode="after")
    def nonempty(self):
        if not self.mcq_count and not self.short_answer_count:
            raise ValueError("Choose at least one question.")
        return self


class GradeRequest(TutorRequest):
    answer: str = Field(min_length=1, max_length=3000, pattern=TEXT)
    practice_id: UUID | None = None
    item_index: int | None = Field(None, strict=True, ge=0, le=2)
    question: str | None = Field(None, min_length=1, max_length=1000, pattern=TEXT)
    rubric_points: list[llm.RubricPoint] | None = Field(None, min_length=1, max_length=8)

    @model_validator(mode="after")
    def one_prompt(self):
        if self.practice_id is not None:
            if (
                self.item_index is None
                or self.question is not None
                or self.rubric_points is not None
            ):
                raise ValueError("Use only the original practice prompt.")
        elif self.question is None or self.item_index is not None:
            raise ValueError("Provide a custom question or a practice item.")
        return self


class Source(BaseModel):
    n: int
    page: int | None
    excerpt: str
    mode: Literal["keyword", "unindexed"]
    generation_id: str | None
    source_start: int
    source_end: int


class Evidence(BaseModel):
    sources: list[Source]
    cited: list[int]
    remaining: int


class Explanation(Evidence, llm.TutorExplanation):
    pass


class Practice(Evidence, llm.TutorPracticeSet):
    practice_id: UUID


class Feedback(Evidence, llm.TutorGradeResult):
    pass


async def _practice_items(actor, document_id, revision, practice_id, items=None):
    params = {
        "p_actor": actor,
        "p_document_id": document_id,
        "p_revision": revision,
        "p_id": str(practice_id),
        "p_items": items,
    }
    data = await assistant._db(
        lambda: assistant.supabase.rpc("ai_tutor_practice", params).execute().data
    )
    if isinstance(data, dict):
        if data.get("error") == "missing":
            raise HTTPException(404, "Practice unavailable or expired.")
        if items is None and isinstance(data.get("items"), list):
            return data["items"]
        if items is not None and data.get("ok") is True:
            return
    raise HTTPException(503, "Practice storage unavailable.")


def _checked(result, sources):
    if isinstance(result, llm.LLMFailure):
        if result.code == "rate_limited":
            raise ai_admission.throttled(delay=result.retry_after or 60)
        if result.code == "budget":
            raise HTTPException(422, {"code": "budget"})
        raise HTTPException(503, "Could not generate tutor feedback.")
    packed = sources[: result.source_count]
    cited = sorted(set(result.data.cited))
    if (
        result.data.result is None
        or not cited
        or min(cited) < 1
        or max(cited) > len(packed)
    ):
        raise HTTPException(422, {"code": "no_evidence"})
    return result.data.result, packed, cited


async def _run(
    actor, document_id, payload: ExplainRequest | PracticeRequest | GradeRequest
):
    flags = assistant.status()
    if not flags["tutor"] or (
        isinstance(payload, GradeRequest) and not flags["grading"]
    ):
        raise HTTPException(503, "Tutor action unavailable.")
    doc = await assistant.approved_document(document_id)
    revision = doc["ai_revision"]
    title = doc["title"][:160]
    if isinstance(payload, ExplainRequest):
        feature = "tutor_explain"
        query = payload.concept
    elif isinstance(payload, PracticeRequest):
        feature = "tutor_practice"
        query = payload.topic or "overview"
    else:
        feature = "tutor_grade"
        question, rubric = payload.question, payload.rubric_points
        if payload.practice_id is not None:
            items = await _practice_items(
                actor, document_id, revision, payload.practice_id
            )
            if payload.item_index >= len(items):
                raise HTTPException(404, "Practice item unavailable.")
            item = items[payload.item_index]
            question, rubric = item["prompt"], item["rubric_points"]
        query = rag.grading_query(question, rubric)

    retrieved = await assistant.evidence(document_id, revision, query)
    sources = assistant.source_windows(retrieved, query)
    action = await ai_admission.reserve(
        actor_id=actor,
        client_request_id=payload.request_id,
        feature=feature,
        document_id=document_id,
        source_revision=revision,
        tokens=llm_budget.TUTOR_INPUT + llm_budget.STRUCTURED_OUTPUT,
        payload=payload.model_dump(mode="json"),
    )
    if isinstance(action, dict):
        raise HTTPException(409, {"code": "duplicate"})
    async with action.active():
        excerpts = [source["excerpt"] for source in sources]
        if isinstance(payload, ExplainRequest):
            result = await llm.explain_concept(
                payload.concept, excerpts, level=payload.level, title=title
            )
        elif isinstance(payload, PracticeRequest):
            result = await llm.generate_practice_set(
                excerpts, title=title, **payload.model_dump(exclude={"request_id"})
            )
        else:
            result = await llm.grade_short_answer(
                question, payload.answer, excerpts, rubric_points=rubric, title=title
            )
        output, packed, cited = _checked(result, sources)
        data = output.model_dump()
        if isinstance(payload, PracticeRequest):
            if (
                output.difficulty != payload.difficulty
                or len(output.mcq_questions) != payload.mcq_count
                or len(output.short_answer_prompts) != payload.short_answer_count
            ):
                raise HTTPException(
                    503, "Generated questions did not match the request."
                )
            data["practice_id"] = uuid4()
            items = [
                item.model_dump(exclude={"sample_answer"})
                for item in output.short_answer_prompts
            ]
            await _practice_items(
                actor, document_id, revision, data["practice_id"], items
            )
        elif (await assistant.approved_document(document_id))[
            "ai_revision"
        ] != revision:
            raise HTTPException(409, "Document changed.")
        quota = await assistant.quota(actor)
        return {
            **data,
            "sources": packed,
            "cited": cited,
            "remaining": quota["remaining"],
        }


@router.post("/explain")
@ai_admission.limiter.limit("5/minute")
async def explain(
    request: Request,
    document_id: int,
    payload: ExplainRequest,
    actor: str = Depends(assistant.student),
) -> Explanation:
    return await _run(actor, document_id, payload)


@router.post("/practice")
@ai_admission.limiter.limit("5/minute")
async def practice(
    request: Request,
    document_id: int,
    payload: PracticeRequest,
    actor: str = Depends(assistant.student),
) -> Practice:
    return await _run(actor, document_id, payload)


@router.post("/grade")
@ai_admission.limiter.limit("5/minute")
async def grade(
    request: Request,
    document_id: int,
    payload: GradeRequest,
    actor: str = Depends(assistant.student),
) -> Feedback:
    return await _run(actor, document_id, payload)
