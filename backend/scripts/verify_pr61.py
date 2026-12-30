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
    print("V64", *values, flush=True)


async def test_one(i, doc_id, question):
    payload = tutor.ExplainRequest(request_id=UUID(f"9d9356de-c18e-447f-812e-0d1a2af0100{i}"),concept=question)
    result = tutor.Explanation.model_validate(await tutor._run(ACTOR,doc_id,payload))
    text = result.explanation.lower()
    report("route",i,len(result.cited),len(result.key_takeaways),
           "expected", ("enqueue" in text and "dequeue" in text) if doc_id==2 else "60" in text)


async def checked(label, fn, *args):
    try:
        await fn(*args)
    except Exception as e:
        report(label,"error",type(e).__name__, getattr(e,"status_code",None),getattr(e,"detail",{}) == {"code":"no_evidence"})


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
        if db.execute("select count(*) from public.ai_requests where actor_id=%s and client_request_id=\'9d9356de-c18e-447f-812e-0d1a2af01001\'",(ACTOR,)).fetchone()[0]:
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
    settings.AI_DAILY_REQUEST_LIMIT_PER_USER = 11
    settings.AI_SEARCH_PILOT_USER_IDS = frozenset([UUID(ACTOR)])
    await checked("retry",test_one,1,2,"Explain enqueue and dequeue in a queue")
    await checked("triangle",test_one,2,1,"Why does an equilateral triangle have three angles of 60 degrees each?")
    await checked("fifo",test_one,3,2,"How does a queue serve requests in first-in, first-out order? Explain enqueue at the tail and dequeue at the head.")
    await checked("unrelated",test_one,4,2,"What year was the queue data structure invented and who invented it?")
    await llm.close_client()
    report("complete")


if __name__ == "__main__":
    asyncio.run(checked("main",main))
