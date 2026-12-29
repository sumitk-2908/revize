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
def report(*values):
    print("V61", *values, flush=True)


async def test_one(i, doc_id, question):
    doc = await assistant.approved_document(doc_id)
    evidence = await assistant.evidence(doc_id, doc["ai_revision"], question)
    sources = assistant.source_windows(evidence,question)
    excerpts = [s["excerpt"] for s in sources]
    report("evidence",i,len(excerpts),[s["page"] for s in sources])
    action = await ai_admission.reserve(actor_id=ACTOR, client_request_id=UUID(f"0c7356de-c18e-447f-812e-0d1a2af0100{i}"),
        feature="tutor_explain", document_id=doc_id, source_revision=doc["ai_revision"], tokens=8000,
        payload={"concept":question})
    if isinstance(action,dict):
        return
    async with action.active():
        result = await llm.explain_concept(question,excerpts,level="undergrad",title=doc["title"])
        if isinstance(result,llm.LLMFailure):
            report("failure",i,result.code,result.status)
        else:
            report("result",i,result.provider,result.data.result is not None,result.data.cited,result.source_count)
        output, packed, cited = tutor._checked(result,sources)
        text = output.explanation.lower()
        report("explanation",i,len(text),len(output.key_takeaways),[s["page"] for s in packed],
               "expected", ("enqueue" in text and "dequeue" in text) if doc_id==2 else "60" in text)


async def summary():
    doc = await assistant.approved_document(1)
    action = await ai_admission.reserve(actor_id=ACTOR, client_request_id=UUID("0c7356de-c18e-447f-812e-0d1a2af01009"),
        feature="summary", document_id=1, source_revision=doc["ai_revision"], tokens=6000,
        payload={"test":"triangle"})
    if isinstance(action,dict):
        return
    async with action.active():
        result = await llm.summarise_document("A triangle has three sides. The angles of a Euclidean triangle add up to 180 degrees. An equilateral triangle has three equal sides and three angles of 60 degrees each.",title=doc["title"])
        if isinstance(result,llm.LLMFailure):
            report("summary failed",result.code,result.status)
            raise RuntimeError()
        report("summary", result.provider, len(result.data.key_points), "180" in result.data.summary)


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

    record = ai_telemetry.log_ai_usage
    def worker_log(**kw):
        kw["user_id"] = None
        record(**kw)
    ai_telemetry.log_ai_usage = worker_log
    await checked("retry",test_one,1,2,"Explain enqueue and dequeue in a queue")
    await checked("triangle",test_one,2,1,"Why does an equilateral triangle have three angles of 60 degrees each?")
    await checked("fifo",test_one,3,2,"How does a queue serve requests in first-in, first-out order? Explain enqueue at the tail and dequeue at the head.")
    if llm._targets("summary")[0].label == "sarvam":
        await checked("summary",summary)
    await llm.close_client()
    report("diagnostic complete")


if __name__ == "__main__":
    asyncio.run(checked("main",main))

