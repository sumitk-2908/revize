"""One-time staging verification, isolated from the web server."""
import asyncio
import inspect
import os
import time
from urllib.parse import urlparse
from uuid import UUID, uuid4

import psycopg
from fastapi import Request
from app import ai_admission, ai_telemetry, llm
from app.config import settings
from app.routers import ai_assistant as assistant, ai_search as search, ai_tutor as tutor

ACTOR = "fbaecab4-732e-4b70-8fe2-9bc202612961"
CASES = [[1,"equilateral triangle","exact"],[2,"queue operations","exact"],[3,"breadth first traversal","exact"],[4,"linear approximation","exact"],[5,"conditional probability","exact"],[6,"reliable delivery","exact"],[1,"How many degrees are inside a three sided polygon?","para"],[2,"Which data structure processes the earliest arrival before newer ones?","para"],[3,"How do I explore a graph layer by layer from a starting node?","para"],[4,"Estimate the radical of 26 using a derivative near a perfect square","para"],[5,"What are the odds of picking two blue tokens without putting the first back?","para"],[6,"How can a receiver detect a packet sent twice after an ACK went missing?","para"],[0,"photosynthesis chlorophyll","negative"],[0,"Renaissance fresco painters","negative"]]
def report(*values):
    print("V61", *values, flush=True)


async def query(i, text, category):
    start = time.monotonic()
    result = await inspect.unwrap(search.hybrid_search)(
        request=Request({"type": "http", "headers": []}),
        payload=search.HybridSearchRequest(query=text, limit=8), actor=ACTOR)
    report(category, i, result.mode, result.fallback_reason, round((time.monotonic()-start)*1000),
           "ranking", ",".join(f"{r.document_id}:{r.page_number or 0}" for r in result.items))


async def run_chat():
    question = "What is the sum of the angles of a Euclidean triangle?"
    doc = await assistant.approved_document(1)
    revision = doc["ai_revision"]
    evidence = await assistant.evidence(1,revision,question)
    prepared, sources = assistant._pack(evidence,doc["title"],[],question)
    action = await ai_admission.reserve(actor_id=ACTOR, client_request_id=uuid4(),
        feature="rag_chat", document_id=1, source_revision=revision, tokens=prepared.tokens,
        payload={"message":question})
    async with action.active():
        answer = ""
        events = []
        async for event in llm.stream_prepared_chat(prepared):
            events.append(event.type)
            answer += event.text
        cited, unsupported = assistant._references(answer, len(sources))
        report("chat",prepared.target.model,events[-1],events.count("token"),action.first_token_ms,
               "correct", "180" in answer, "citation",bool(cited) and not unsupported)
        if events[-1] != "done":
            raise RuntimeError("no result")


async def run_tutor():
    payload = tutor.ExplainRequest(request_id=uuid4(), concept="Explain enqueue and dequeue in a queue")
    result = tutor.Explanation.model_validate(await tutor._run(ACTOR,2,payload))
    words = result.explanation.lower()
    report("structured",len(result.cited),len(result.key_takeaways),
           "correct",all(term in words for term in ("enqueue","dequeue")),
           "pages", [result.sources[n-1].page for n in result.cited])


async def checked(label, fn, *args):
    try:
        await fn(*args)
    except Exception as e:
        report(label,"error",type(e).__name__, getattr(e,"status_code",None),getattr(e,"sqlstate",None))


async def main():
    if (os.getenv("RENDER_SERVICE_NAME") != "revize-staging-backend"
            or os.getenv("RENDER_GIT_BRANCH") != "staging"
            or urlparse(os.environ["SUPABASE_URL"]).hostname != "kzdifzdtuyyzlavaibov.supabase.co"):
        return
    with psycopg.connect(os.environ["INDEX_DATABASE_URL"], autocommit=True,
                         prepare_threshold=None, connect_timeout=15) as db:
        snapshot = db.execute("""
            select md5(string_agg(id::text||':'||ai_revision::text,',' order by id))
            from public.documents where status='approved'
            and exists(select from pg_trigger where tgname='revize_staging_registration_closed')
        """).fetchone()[0]
        if snapshot != "68deb9b1c18078aa48b8a1886c389e97":
            report("fixtures changed")
            return
        if db.execute("select count(*) from public.ai_requests where actor_id=%s",(ACTOR,)).fetchone()[0]:
            report("previous run")
            return
        pilots = list(settings.AI_SEARCH_PILOT_USER_IDS)
        report("configured",len(pilots),llm.embeddings_configured(),settings.AI_HYBRID_SEARCH_ENABLED)
        try:
            count = db.execute("select count(*) from auth.users where id=any(%s::uuid[]) and email_confirmed_at is not null",(pilots,)).fetchone()[0]
            report("confirmed pilots",count)
        except psycopg.Error as exc:
            report("pilot lookup",exc.sqlstate)
    if not pilots or not llm.embeddings_configured() or not settings.AI_HYBRID_SEARCH_ENABLED:
        return
    # The worker has no auth.users record. Keep its admission identity in ai_requests.
    record = ai_telemetry.log_ai_usage
    def worker_log(**kw):
        kw["user_id"] = None
        record(**kw)
    ai_telemetry.log_ai_usage = worker_log
    await checked("outside",query,2,"queue operations","outside")
    # Test actor is local to this separate verification process only.
    settings.AI_SEARCH_PILOT_USER_IDS = frozenset([UUID(ACTOR)])
    start = time.monotonic()
    for idx, args in enumerate(CASES):
        if idx == 9:
            await checked("chat",run_chat)
            await checked("tutor",run_tutor)
            await asyncio.sleep(max(0,65-(time.monotonic()-start)))
        await checked("probe"+str(idx),query,*args)
    await llm.close_client()
    report("complete")


if __name__ == "__main__":
    asyncio.run(checked("main",main))

