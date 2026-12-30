"""Offline generation contracts using HTTPX with scripted transports."""

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
from app import llm
from fastapi import HTTPException

# --------------------------------------------------------------------------
# Harness
# --------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def usage(monkeypatch):
    from app.config import Settings

    monkeypatch.setenv("LLM_API_KEY", "stale")
    monkeypatch.setenv("LLM_BASE_URL", "https://stale.test")
    for name in Settings.model_fields:
        if name.startswith(
            ("GROQ_", "LLM_GROQ_", "SARVAM_", "EMBEDDINGS_", "AI_HYBRID_", "AI_SEARCH_")
        ):
            monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(
        llm, "settings", Settings(_env_file=None, DATABASE_URL="test", SECRET_KEY="test")
    )
    monkeypatch.setattr(llm, "_cooldowns", {})
    calls = []
    monkeypatch.setattr(llm.ai_telemetry, "log_ai_usage", lambda **kwargs: calls.append(kwargs))
    return calls


@pytest.fixture(autouse=True)
def admission():
    dispatches = []
    accounts = []
    tokens = []

    async def dispatch(provider, model, reserved_tokens):
        dispatches.append((provider, model, reserved_tokens))
        return len(dispatches)

    async def account(number, usage):
        accounts.append((number, usage.copy()))

    action = SimpleNamespace(
        request_id="7c20c9f9-5098-4d54-9cb8-f96555502bc9",
        actor_id="754fb423-2744-47a2-9d48-43a81501edf9",
        document_id=12,
        dispatch=dispatch,
        account=account,
        first_token=lambda: tokens.append(True),
        dispatches=dispatches,
        accounts=accounts,
        tokens=tokens,
    )
    token = llm.ai_admission.current.set(action)
    try:
        yield action
    finally:
        llm.ai_admission.current.reset(token)


def _enable_sarvam(*tasks):
    llm.settings.SARVAM_ENABLED = True
    llm.settings.SARVAM_API_KEY = "sarvam-key"
    llm.settings.SARVAM_TASKS = frozenset(tasks)
    llm.settings.SARVAM_MONTHLY_BUDGET_INR = 25
    llm.settings.SARVAM_TOTAL_BUDGET_INR = 90


def _install(monkeypatch, *script, groq="groq-key", fallback=False):
    recorder = []
    remaining = list(script)

    def handle(request):
        recorder.append(
            {
                "url": str(request.url),
                "headers": request.headers,
                "body": json.loads(request.content),
            }
        )
        assert remaining, "unexpected request"
        response = remaining.pop(0)
        if isinstance(response, BaseException):
            raise response
        return response

    monkeypatch.setattr(llm, "_client", httpx.AsyncClient(transport=httpx.MockTransport(handle)))
    llm.settings.GROQ_API_KEY = groq
    if fallback:
        _enable_sarvam()
        llm.settings.SARVAM_FALLBACK_ENABLED = True
    return recorder


def _ok(payload, *, model="openai/gpt-oss-20b", total_tokens=1234):
    return httpx.Response(
        200,
        json={
            "model": model,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": json.dumps(payload)},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"total_tokens": total_tokens},
        },
    )


def _raw(content):
    """A 200 whose message content is not valid JSON for the target model."""
    return httpx.Response(
        200,
        json={
            "model": "openai/gpt-oss-20b",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content}}],
            "usage": {"total_tokens": 10},
        },
    )


_SUMMARY = {"summary": "A short summary.", "key_points": ["First", "Second"]}
_QUIZ_ONE = {
    "questions": [
        {
            "question": "Which is correct?",
            "options": ["a", "b", "c", "d"],
            "correct_index": 2,
            "explanation": "Because c.",
        }
    ]
}


# --------------------------------------------------------------------------
# Ships dark
# --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_returns_failure_and_makes_no_call_when_unconfigured(monkeypatch):
    recorder = _install(monkeypatch, groq=None)

    assert llm.is_configured() is False
    assert isinstance(await llm.summarise_document("Plenty of text here."), llm.LLMFailure)
    assert recorder == []


@pytest.mark.asyncio
async def test_is_configured_false_with_only_a_fallback(monkeypatch):
    _install(monkeypatch, groq=None, fallback=True)
    assert llm.is_configured() is False


@pytest.mark.asyncio
async def test_blank_text_short_circuits_before_any_request(monkeypatch):
    recorder = _install(monkeypatch)

    assert isinstance(await llm.summarise_document("   \n\t "), llm.LLMFailure)
    assert isinstance(await llm.generate_flashcards(""), llm.LLMFailure)
    assert isinstance(await llm.generate_quiz("\n"), llm.LLMFailure)
    assert recorder == []


# --------------------------------------------------------------------------
# Success path and request shape
# --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_summary_success_returns_parsed_result_with_provenance(monkeypatch):
    recorder = _install(monkeypatch, _ok(_SUMMARY, total_tokens=987))

    result = await llm.summarise_document("Karnaugh maps simplify boolean algebra.")

    assert result is not None
    assert result.data.summary == "A short summary."
    assert result.data.key_points == ["First", "Second"]
    assert result.model == "openai/gpt-oss-20b"
    assert result.total_tokens == 987
    assert len(recorder) == 1


@pytest.mark.asyncio
async def test_request_targets_groq_with_strict_schema_and_reasoning_knobs(monkeypatch):
    recorder = _install(monkeypatch, _ok(_SUMMARY))

    await llm.summarise_document("Some content.", title="DSD Module 1")

    sent = recorder[0]
    assert sent["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert sent["headers"]["Authorization"] == "Bearer groq-key"

    body = sent["body"]
    assert body["model"] == llm.settings.LLM_GROQ_MODEL_FAST
    assert body["max_completion_tokens"] == 2_000
    assert "max_tokens" not in body, "max_tokens is deprecated on Groq"
    assert body["reasoning_effort"] == "low"
    assert "reasoning_format" not in body
    assert body["include_reasoning"] is False

    schema_block = body["response_format"]["json_schema"]
    assert body["response_format"]["type"] == "json_schema"
    assert schema_block["strict"] is True
    assert schema_block["name"] == "document_summary"

    # The title should reach the prompt, since it steers the summary.
    assert "DSD Module 1" in body["messages"][1]["content"]


@pytest.mark.asyncio
async def test_flashcards_and_quiz_use_the_strong_model(monkeypatch):
    recorder = _install(monkeypatch, _ok({"cards": [{"question": "q", "answer": "a"}]}))
    await llm.generate_flashcards("Content.")
    assert recorder[0]["body"]["model"] == llm.settings.LLM_GROQ_MODEL_STRONG

    recorder = _install(monkeypatch, _ok(_QUIZ_ONE))
    await llm.generate_quiz("Content.")
    assert recorder[0]["body"]["model"] == llm.settings.LLM_GROQ_MODEL_STRONG


# --------------------------------------------------------------------------
# Truncation — the cost control
# --------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_input_is_sampled_across_document(monkeypatch):
    recorder = _install(monkeypatch, _ok(_SUMMARY))

    body_text = "HEAD" + "A" * 10000 + "MID" + "A" * 10000 + "TAIL-MARKER"
    assert (await llm.summarise_document(body_text)).sampled

    prompt = recorder[0]["body"]["messages"][1]["content"]
    assert all(marker in prompt for marker in ("HEAD", "MID", "TAIL-MARKER"))
    assert llm.budget.estimate(recorder[0]["body"]) <= 4000


@pytest.mark.asyncio
async def test_text_within_the_cap_is_sent_whole(monkeypatch):
    recorder = _install(monkeypatch, _ok(_SUMMARY))

    await llm.summarise_document("Short body. TAIL-MARKER")

    assert "TAIL-MARKER" in recorder[0]["body"]["messages"][1]["content"]


# --------------------------------------------------------------------------
# Failover
# --------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [400, 401, 403, 429])
async def test_terminal(monkeypatch, status):
    calls = _install(
        monkeypatch,
        httpx.Response(
            status, text="unsupported json_schema strict", headers={"Retry-After": "60"}
        ),
        fallback=True,
    )
    failure = await llm.summarise_document("Content.")
    assert failure.status == status
    if status == 429:
        assert failure.retry_after == 60
        assert (await llm.generate_quiz("Content.")).code == "rate_limited"
    assert len(calls) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("enabled", [False, True])
async def test_outage(monkeypatch, enabled, usage, admission):
    calls = _install(monkeypatch, httpx.Response(503), _ok(_SUMMARY), fallback=enabled)
    result = await llm.summarise_document("secret")
    assert "secret" not in str(usage)
    if enabled:
        assert result.used_fallback and len(calls) == 2
        assert calls[1]["url"] == "https://api.sarvam.ai/v2/chat/completions"
        assert calls[1]["headers"]["api-subscription-key"] == "sarvam-key"
        assert "Authorization" not in calls[1]["headers"]
        body = calls[1]["body"]
        assert body["model"] == "sarvam-105b"
        assert body["max_tokens"] == llm.budget.STRUCTURED_OUTPUT
        assert body["reasoning_effort"] is None
        assert not {"max_completion_tokens", "include_reasoning", "temperature"} & body.keys()
        assert body["response_format"] == calls[0]["body"]["response_format"]
        assert [row["status"] for row in usage] == ["error", "success"]
        assert [row["is_fallback"] for row in usage] == [False, True]
        assert [row["attempt_number"] for row in usage] == [1, 2]
        assert [row["request_id"] for row in usage] == [admission.request_id] * 2
        assert [row["user_id"] for row in usage] == [admission.actor_id] * 2
        assert [row["document_id"] for row in usage] == [admission.document_id] * 2
        assert admission.accounts == [(1, {}), (2, {"total_tokens": 1234})]
    else:
        assert result.code == "unavailable" and len(calls) == 1


@pytest.mark.asyncio
async def test_ceiling(monkeypatch, usage):
    calls = _install(monkeypatch, _raw("junk"), _raw("junk"), fallback=True)
    assert (await llm.summarise_document("Content.")).code == "invalid_output"
    assert len(calls) == len(usage) == 2
    assert all(row["total_tokens"] == 10 and row["provider"] == "groq" for row in usage)


@pytest.mark.asyncio
async def test_schema_shaped_but_empty_output_is_rejected(monkeypatch):
    """Valid JSON, right keys, useless values — the Pydantic gate must catch it."""
    recorder = _install(monkeypatch, _ok({"summary": "", "key_points": []}), _raw("x"))

    assert isinstance(await llm.summarise_document("Content."), llm.LLMFailure)
    assert len(recorder) == 2


@pytest.mark.asyncio
async def test_malformed_envelope_is_rejected(monkeypatch):
    recorder = _install(monkeypatch, httpx.Response(200, json={"choices": []}), _raw("x"))

    assert isinstance(await llm.summarise_document("Content."), llm.LLMFailure)
    assert len(recorder) == 2


@pytest.mark.asyncio
async def test_out_of_range_correct_index_is_rejected(monkeypatch):
    """A quiz whose correct answer points past the options has no right answer."""
    broken = {
        "questions": [
            {
                "question": "Which?",
                "options": ["a", "b", "c", "d"],
                "correct_index": 9,
                "explanation": "e",
            }
        ]
    }
    _install(monkeypatch, _ok(broken), _ok(broken))

    assert isinstance(await llm.generate_quiz("Content."), llm.LLMFailure)


@pytest.mark.asyncio
async def test_valid_quiz_is_accepted(monkeypatch):
    _install(monkeypatch, _ok(_QUIZ_ONE))

    result = await llm.generate_quiz("Content.")

    assert result is not None
    assert result.data.questions[0].correct_index == 2


# --------------------------------------------------------------------------
# Schema rendering
# --------------------------------------------------------------------------


def _walk(node):
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _walk(value)
    elif isinstance(node, list):
        for item in node:
            yield from _walk(item)


@pytest.mark.parametrize(
    "model_cls", [llm.DocumentSummary, llm.FlashcardSet, llm.QuizSet, llm.QuizQuestion]
)
def test_strict_schema_satisfies_groq_strict_mode_rules(model_cls):
    schema = llm._strict_schema(model_cls)

    for node in _walk(schema):
        if node.get("type") == "object":
            assert node["additionalProperties"] is False
            # Strict mode requires *every* property to be listed as required.
            assert sorted(node.get("properties", {})) == node["required"]


@pytest.mark.parametrize("model_cls", [llm.DocumentSummary, llm.FlashcardSet, llm.QuizSet])
def test_strict_schema_omits_keywords_groq_does_not_implement(model_cls):
    schema = llm._strict_schema(model_cls)

    banned = {"minLength", "minItems", "maxItems", "maximum", "minimum", "pattern", "format"}
    for node in _walk(schema):
        assert not banned & set(node), f"unsupported keyword leaked into the schema: {node}"


def test_strict_schema_keeps_nested_models_reachable():
    """Property names must survive the keyword filter, and $defs must remain."""
    schema = llm._strict_schema(llm.QuizSet)

    assert "questions" in schema["properties"]
    assert schema["$defs"], "nested QuizQuestion should be emitted under $defs"

    question = schema["$defs"]["QuizQuestion"]
    assert set(question["properties"]) == {
        "question",
        "options",
        "correct_index",
        "explanation",
    }


@pytest.mark.asyncio
async def test_fenced_json_and_override(monkeypatch):
    fence = "```"
    calls = _install(monkeypatch, _raw(fence + "json\n" + json.dumps(_SUMMARY) + "\n" + fence))
    llm.settings.LLM_GROQ_MODEL_FAST = "custom"
    result = await llm.summarise_document("Content")
    assert result.data.summary == _SUMMARY["summary"]
    assert calls[0]["body"]["model"] == llm.status_info()["models"]["fast"] == "custom"


@pytest.mark.parametrize(
    "name,value",
    [
        ("API_KEY", ""),
        ("API_KEY", "groq-key"),
        ("ENABLED", False),
        ("FALLBACK_ENABLED", False),
    ],
)
def test_fallback_allowlist(monkeypatch, name, value):
    _install(monkeypatch, fallback=True)
    monkeypatch.setattr(llm.settings, "SARVAM_" + name, value)
    assert llm.status_info()["providers"] == ["groq"]


@pytest.mark.parametrize("setting", ["SARVAM_MONTHLY_BUDGET_INR", "SARVAM_TOTAL_BUDGET_INR"])
def test_fallback_requires_positive_limits(monkeypatch, setting):
    _install(monkeypatch, fallback=True)
    monkeypatch.setattr(llm.settings, setting, 0)
    assert llm.status_info()["providers"] == ["groq"]


@pytest.mark.asyncio
async def test_long_title(monkeypatch):
    calls = _install(monkeypatch)
    assert (await llm.generate_quiz("x", title="Z" * 5000)).code == "budget"
    assert not calls


@pytest.mark.asyncio
async def test_private_tasks_do_not_fall_back(monkeypatch):
    calls = _install(monkeypatch, httpx.ReadTimeout("timeout"), fallback=True)
    assert (await llm.grade_short_answer("why", "because", "text")).code == "timeout"
    assert len(calls) == 1
    assert calls[0]["body"]["model"] == llm.settings.LLM_GROQ_MODEL_STRONG
    assert (await llm.summarise_document("text")).retry_after > 0


@pytest.mark.asyncio
async def test_triage(monkeypatch):
    payload = {
        "suggested_subject": None,
        "suggested_module": None,
        "suggested_category": None,
        "suggested_tags": [],
        "confidence": 0.5,
        "reasoning": "ok",
    }
    calls = _install(monkeypatch, _ok(payload, model="provider/model-2026"))
    empty = await llm.triage_document(title="Title", content_text="  ", subjects={})
    assert empty.code == "invalid_input" and not calls
    result = await llm.triage_document(title="Title", content_text="x", subjects={})
    assert result.model == "provider/model-2026"
    assert result.data.suggested_subject is None
    schema = calls[0]["body"]["response_format"]["json_schema"]["schema"]
    assert set(schema["required"]) == payload.keys()
    for name in ("suggested_subject", "suggested_module", "suggested_category"):
        assert {"type": "null"} in schema["properties"][name]["anyOf"]


_QUESTION = [{"role": "user", "content": "question"}]
_DELTA = 'data: {"choices":[{"delta":{"content":"hi","reasoning":"private"}}]}\n\n'
_STOP = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"x_groq":{"usage":{"total_tokens":23}}}\n\n'


@pytest.mark.asyncio
async def test_stream(monkeypatch, usage, admission):
    calls = _install(
        monkeypatch, httpx.Response(200, text=_DELTA + _DELTA + _STOP + "data: [DONE]\n\n")
    )
    messages = [
        {"role": "system", "content": "rules"},
        {"role": "user", "content": "old" * 900},
        {"role": "assistant", "content": "reply"},
        *_QUESTION,
    ]
    events = [
        e
        async for e in llm.stream_chat_completion(
            messages, passages=["best", "next", "weak" * 1000]
        )
    ]
    assert [e.type for e in events] == ["token", "token", "done"]
    assert events[0].text == "hi" and events[-1].source_count == 2
    assert events[-1].total_tokens == usage[0]["total_tokens"] == 23
    body = calls[0]["body"]
    assert llm.budget.estimate(body) <= 3000
    assert body["messages"][0]["content"] == "rules" and len(body["messages"]) == 2
    assert "[1] best\n\n[2] next" in body["messages"][-1]["content"]
    assert body["model"] == "openai/gpt-oss-20b" and body["stream"]
    assert body["reasoning_effort"] == "low" and body["include_reasoning"] is False
    assert body["max_completion_tokens"] == 800
    assert not {"reasoning_format", "response_format"} & body.keys()
    assert admission.dispatches == [("groq", body["model"], llm.budget.estimate(body) + 800)]
    assert admission.accounts == [(1, {"total_tokens": 23})]
    assert admission.tokens == [True]


@pytest.mark.asyncio
@pytest.mark.parametrize("ending", ["", _STOP, "data: [DONE]\n\n"])
async def test_partial_stream(monkeypatch, ending):
    calls = _install(monkeypatch, httpx.Response(200, text=_DELTA + ending), fallback=True)
    events = [e async for e in llm.stream_chat_completion(_QUESTION)]
    assert [e.type for e in events] == ["token", "error"]
    assert events[-1].failure.code == "truncated" and len(calls) == 1


@pytest.mark.asyncio
async def test_cancellation(monkeypatch, usage, admission):
    calls = _install(monkeypatch, asyncio.CancelledError(), fallback=True)
    with pytest.raises(asyncio.CancelledError):
        await llm.summarise_document("x")
    assert len(calls) == 1 and usage[0]["error_code"] == "cancelled"
    assert usage[0]["status"] == "cancelled"
    assert admission.accounts == [(1, {})]


@pytest.mark.asyncio
async def test_close_stream(monkeypatch, usage, admission):
    _install(monkeypatch, httpx.Response(200, text=_DELTA))
    stream = llm.stream_chat_completion(_QUESTION)
    assert (await anext(stream)).text == "hi"
    await stream.aclose()
    assert usage[0]["error_code"] == "cancelled"
    assert admission.accounts == [(1, {})]
    client = llm._http()
    await llm.close_client()
    assert client.is_closed


@pytest.mark.asyncio
async def test_deadline_covers_whole_action(monkeypatch):
    _install(monkeypatch, fallback=True)
    monkeypatch.setattr(llm, "_DEADLINE", 0.05)
    calls = []

    async def stall(request):
        calls.append(request)
        await asyncio.sleep(5)

    monkeypatch.setattr(llm, "_client", httpx.AsyncClient(transport=httpx.MockTransport(stall)))
    assert (await llm.summarise_document("doc")).code == "timeout"
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_repeated_outages_back_off(monkeypatch):
    calls = _install(monkeypatch, httpx.Response(503), httpx.Response(500))
    now = [100]

    monkeypatch.setattr(llm, "time", SimpleNamespace(monotonic=lambda: now[0]))
    for delay in (1, 2):
        assert (await llm.generate_quiz("doc")).code == "unavailable"
        assert (await llm.generate_quiz("doc")).retry_after == delay
        now[0] += delay
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_local_string_bounds(monkeypatch):
    invalid = _ok({"summary": "a" * 16385, "key_points": ["ok"]})
    calls = _install(monkeypatch, invalid, _ok(_SUMMARY))
    assert (await llm.summarise_document("doc")).data.summary == _SUMMARY["summary"]
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_fallback_cannot_retry_invalid_data(monkeypatch):
    calls = _install(monkeypatch, httpx.ConnectError("failed"), _raw("junk"), fallback=True)
    assert (await llm.generate_quiz("doc")).code == "invalid_output"
    assert len(calls) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["summary", "stream", "embeddings"])
async def test_paid_calls_fail_when_admission_is_missing(monkeypatch, method, usage):
    calls = _install(monkeypatch)
    llm.settings.EMBEDDINGS_ENABLED = True
    _enable_sarvam()
    token = llm.ai_admission.current.set(None)
    try:
        with pytest.raises(HTTPException) as exc:
            if method == "summary":
                await llm.summarise_document("doc")
            elif method == "stream":
                await anext(llm.stream_chat_completion(_QUESTION))
            else:
                await llm.embed_texts(["doc"])
    finally:
        llm.ai_admission.current.reset(token)
    assert exc.value.status_code == 503
    assert calls == usage == []


@pytest.mark.asyncio
async def test_denied_retry_does_not_dispatch_or_log_second_attempt(monkeypatch, admission, usage):
    calls = _install(monkeypatch, _raw("junk"))
    dispatch = admission.dispatch

    async def deny_retry(*args):
        if admission.dispatches:
            raise HTTPException(status_code=429, detail="AI budget exhausted")
        return await dispatch(*args)

    admission.dispatch = deny_retry
    with pytest.raises(HTTPException) as exc:
        await llm.summarise_document("doc")

    assert exc.value.status_code == 429
    assert len(calls) == len(usage) == 1
    assert admission.accounts == [(1, {"total_tokens": 10})]


@pytest.mark.asyncio
async def test_embedding_attempt_uses_provider_usage(monkeypatch, admission, usage):
    vec = [0.5] + [0.0] * 767
    calls = _install(
        monkeypatch,
        httpx.Response(
            200,
            json={
                "data": [{"embedding": vec, "index": 0}],
                "usage": {"prompt_tokens": 2, "total_tokens": 2},
            },
        ),
    )
    llm.settings.EMBEDDINGS_ENABLED = True
    _enable_sarvam()

    assert await llm.embed_texts(["doc"], feature="query_embedding") == [vec]
    assert calls[0]["url"] == "https://api.sarvam.ai/v2/embeddings"
    assert calls[0]["body"] == {"model": "embeddinggemma-2", "input": ["task: search result | query: doc"]}
    assert calls[0]["headers"]["api-subscription-key"] == "sarvam-key"
    provider, model, reserved_tokens = admission.dispatches[0]
    assert (provider, model) == ("sarvam", "embeddinggemma-2")
    assert reserved_tokens >= len(calls[0]["body"]["input"][0].encode())
    assert admission.accounts == [(1, {"prompt_tokens": 2, "total_tokens": 2})]
    assert usage[0]["feature"] == "query_embedding"
    assert usage[0]["is_fallback"] is False
    assert llm.embedding_profile() == "sarvam:embeddinggemma-2:v1:768"


def test_embeddings_configured_rejects_unsafe_or_shared_settings():
    _enable_sarvam()
    assert not llm.embeddings_configured()
    llm.settings.EMBEDDINGS_ENABLED = True
    assert llm.embeddings_configured()
    llm.settings.GROQ_API_KEY = llm.settings.SARVAM_API_KEY
    assert llm.embedding_profile() is None
    llm.settings.GROQ_API_KEY = "other"
    llm.settings.SARVAM_MONTHLY_BUDGET_INR = 0
    assert not llm.embeddings_configured()


@pytest.mark.asyncio
async def test_sarvam_document_prefix_and_dimension(monkeypatch):
    calls = _install(monkeypatch, httpx.Response(200, json={
        "data": [{"index": 0, "embedding": [1.0] * 1536}]
    }))
    _enable_sarvam()
    llm.settings.EMBEDDINGS_ENABLED = True
    assert await llm.embed_texts(["chapter"]) is None
    assert calls[0]["body"]["input"] == ["title: none | text: chapter"]


@pytest.mark.asyncio
async def test_sarvam_primary_by_task(monkeypatch, admission):
    calls = _install(monkeypatch, _ok(_SUMMARY, model="sarvam-105b"))
    _enable_sarvam("summary", "tutor_explain", "tutor_practice", "triage")
    result = await llm.summarise_document("source")
    assert result.provider == "sarvam" and not result.used_fallback
    assert calls[0]["body"]["response_format"]["type"] == "json_schema"
    assert admission.dispatches[0][:2] == ("sarvam", "sarvam-105b")
    assert llm.status_info()["task_models"]["tutor_grade"] == "openai/gpt-oss-120b"
    assert llm.status_info()["task_models"]["triage"] == "sarvam-105b"


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", ["sarvam", "groq"])
async def test_explanation_wire_format(monkeypatch, provider):
    answer = dict(explanation="FIFO", key_takeaways=["First in, first out"],
                  example="A waiting line", common_pitfall="Confusing a queue with a stack")
    flat = provider == "sarvam"
    payload = dict(cited=[1], **answer) if flat else dict(cited=[1], result=answer)
    calls = _install(monkeypatch, _ok(payload))
    if flat:
        _enable_sarvam("tutor_explain")
    result = await llm.explain_concept("Queue", ["A queue is FIFO."])
    assert result.data.cited == [1]
    assert result.data.result.model_dump() == answer
    body = calls[0]["body"]
    schema = body["response_format"]["json_schema"]["schema"]
    assert set(schema["required"]) == set(payload)
    assert ("result null" in body["messages"][0]["content"]) == (not flat)


@pytest.mark.asyncio
async def test_sarvam_explanation_abstains_without_retry(monkeypatch):
    calls = _install(monkeypatch, _ok(dict(cited=[], explanation="", key_takeaways=[],
                                           example="", common_pitfall="")))
    _enable_sarvam("tutor_explain")
    result = await llm.explain_concept("Queue", ["Triangle angles"])
    assert result.data.cited == [] and result.data.result is None
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_sarvam_explanation_rejects_null_and_empty_cited_answers(monkeypatch):
    _install(monkeypatch, _ok(dict(cited=[1], result=None)),
             _ok(dict(cited=[1], explanation="", key_takeaways=[], example="", common_pitfall="")))
    _enable_sarvam("tutor_explain")
    result = await llm.explain_concept("Queue", ["A queue is FIFO."])
    assert result.code == "invalid_output"


@pytest.mark.asyncio
async def test_sarvam_stream(monkeypatch, admission):
    wire = (
        'data: {"choices":[{"delta":{"reasoning_content":"private"}}]}\n\n'
        + _DELTA + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'
        'data: {"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":2,"total_tokens":11}}\n\n'
        'data: [DONE]\n\n'
    )
    calls = _install(monkeypatch, httpx.Response(200, text=wire))
    _enable_sarvam("rag_chat")
    events = [e async for e in llm.stream_chat_completion(_QUESTION, passages=["source"])]
    assert [e.text for e in events] == ["hi", ""]
    assert events[-1].total_tokens == 11
    assert admission.dispatches[0][:2] == ("sarvam", "sarvam-105b-conversations")
    assert calls[0]["body"]["max_tokens"] == 800
    assert "reasoning_effort" not in calls[0]["body"]


@pytest.mark.asyncio
async def test_exhausted_sarvam_credits_do_not_retry_or_block_groq(monkeypatch):
    calls = _install(monkeypatch, httpx.Response(402), _ok(_SUMMARY))
    _enable_sarvam("quiz")
    llm.settings.EMBEDDINGS_ENABLED = True
    assert (await llm.generate_quiz("source")).status == 402
    assert await llm.embed_texts(["chapter"]) is None
    assert (await llm.summarise_document("source")).provider == "groq"
    assert len(calls) == 2


@pytest.mark.parametrize(
    "envelope",
    [
        {"data": []},
        {"data": [{"index": 0, "embedding": [1.0, 0.0]}, {"index": 0, "embedding": [0.0, 1.0]}]},
        {"data": [{"index": True, "embedding": [1.0, 0.0]}]},
        {"data": [{"index": 2, "embedding": [1.0, 0.0]}]},
        {"data": [{"index": 0, "embedding": [1.0]}]},
        {"data": [{"index": 0, "embedding": [float("nan"), 1.0]}]},
        {"data": [{"index": 0, "embedding": [float("inf"), 1.0]}]},
        {"data": [{"index": 0, "embedding": [True, 1.0]}]},
        {"data": [{"index": 0, "embedding": [0.0, 0.0]}]},
    ],
)
def test_validate_embedding_vectors_rejects_bad_payloads(envelope):
    with pytest.raises(ValueError):
        llm._validate_embedding_vectors(envelope, 1, 2)


def test_validate_embedding_vectors_reorders_by_index_and_formats_pgvector():
    envelope = {
        "data": [
            {"index": 1, "embedding": [0, 2.0]},
            {"index": 0, "embedding": [1.0, -0.5]},
        ]
    }
    vectors = llm._validate_embedding_vectors(envelope, 2, 2)
    assert vectors == [[1.0, -0.5], [0.0, 2.0]]
    assert llm.format_pgvector(vectors[0]) == "[1.0,-0.5]"

def test_render_sarvam_configuration(monkeypatch):
    from app.config import Settings

    for key, value in {
        "GROQ_API_KEY": "synthetic-groq",
        "SARVAM_ENABLED": "true",
        "SARVAM_API_KEY": "synthetic-sarvam",
        "SARVAM_TASKS": '["summary","tutor_explain"]',
        "SARVAM_MONTHLY_BUDGET_INR": "25",
        "SARVAM_TOTAL_BUDGET_INR": "90",
        "EMBEDDINGS_ENABLED": "true",
        "LLM_FALLBACK_ENABLED": "true",
        "LLM_FALLBACK_API_KEY": "retired",
        "EMBEDDINGS_DIMENSIONS": "1536",
    }.items():
        monkeypatch.setenv(key, value)
    settings = Settings(_env_file=None, DATABASE_URL="test", SECRET_KEY="test")
    monkeypatch.setattr(llm, "settings", settings)
    monkeypatch.setattr(llm.ai_admission, "settings", settings)
    routes = llm.status_info()["task_models"]
    assert routes["summary"] == routes["tutor_explain"] == "sarvam-105b"
    assert [target.label for target in llm._targets("quiz")] == ["groq"]
    assert llm.embedding_profile() == "sarvam:embeddinggemma-2:v1:768"
    limits = llm.ai_admission._limits()
    assert limits["sarvam_month_inr"] == 25
    assert limits["sarvam_total_inr"] == 90
    assert limits["sarvam_embedding_rate"] == 2
    assert limits["sarvam_text_rate"] == 25
    settings.SARVAM_ENABLED = False
    assert llm.status_info()["providers"] == ["groq"]
    assert not llm.embeddings_configured()
