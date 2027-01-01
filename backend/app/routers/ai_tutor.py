"""Private, formative document tutoring. No publication or progress writes."""

from typing import Literal
from uuid import UUID, uuid4

from app import ai_admission, llm, llm_budget, rag
from app.routers import ai_assistant as assistant
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/documents/{document_id}/tutor")
TEXT = r"^[^\x00]+$"


class TutorRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID


class ExplainRequest(TutorRequest):
    concept: str = Field(min_length=1, max_length=2000, pattern=TEXT)
    level: Literal["eli5", "undergrad", "exam_prep"] = "undergrad"


class PracticeRequest(TutorRequest):
    topic: str | None = Field(None, min_length=1, max_length=2000, pattern=TEXT)


class GradeRequest(TutorRequest):
    answer: str = Field(min_length=1, max_length=3000, pattern=TEXT)
    practice_id: UUID
    item_index: int = Field(strict=True, ge=0, lt=llm.MAX_PRACTICE)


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


class WrittenItem(llm.WrittenPrompt):
    item_index: int = Field(ge=0, lt=llm.MAX_PRACTICE)


class Practice(Evidence):
    difficulty: Literal["easy", "medium", "hard"]
    topic_focus: str
    questions: list[llm.PracticeChoice | WrittenItem] = Field(
        min_length=1, max_length=llm.MAX_PRACTICE
    )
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
        query = rag.practice_query(payload.topic)
    else:
        feature = "tutor_grade"
        items = await _practice_items(actor, document_id, revision, payload.practice_id)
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
            result = await llm.grade_answer(
                question, payload.answer, excerpts, rubric_points=rubric, title=title
            )
        output, packed, cited = assistant.checked_tutor_result(result, sources)
        data = output.model_dump(exclude={"questions"})
        if isinstance(payload, PracticeRequest):
            data["practice_id"] = uuid4()
            data["questions"] = []
            items = []
            for question in output.questions:
                if isinstance(question, llm.WrittenQuestion):
                    data["questions"].append(
                        WrittenItem(
                            type=question.type,
                            prompt=question.prompt,
                            item_index=len(items),
                        )
                    )
                    items.append(
                        question.model_dump(include={"prompt", "rubric_points"})
                    )
                else:
                    data["questions"].append(question)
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
