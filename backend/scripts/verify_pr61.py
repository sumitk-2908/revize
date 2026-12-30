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
    print("V62", *values, flush=True)


async def test_one(i, doc_id, question):
    doc = await assistant.approved_document(doc_id)
    evidence = await assistant.evidence(doc_id, doc["ai_revision"], question)
    sources = assistant.source_windows(evidence,question)
    excerpts = [s["excerpt"] for s in sources]
    report("evidence",i,len(excerpts),[s["page"] for s in sources])
    action = await ai_admission.reserve(actor_id=ACTOR, client_request_id=UUID(f"7d9356de-c18e-447f-812e-0d1a2af0100{i}"),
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



async def calibrate():
    texts = [case[1] for case in CASES]
    action = await ai_admission.reserve(actor_id=ACTOR, client_request_id=UUID("7d9356de-c18e-447f-812e-0d1a2af01000"),
        feature="query_embedding",tokens=1800,payload={"queries":texts})
    async with action.active():
        vectors = await llm.embed_texts(texts,feature="query_embedding")
        if not vectors:
            report("embedding failed")
            return
    with psycopg.connect(os.environ["INDEX_DATABASE_URL"],autocommit=True,prepare_threshold=None,connect_timeout=15) as db:
        for (i,_,kind),v in zip(CASES,vectors,strict=True):
            scores=db.execute("""
                select c.document_id,max(1-(c.sarvam_embedding operator(extensions.<=>) %s::extensions.vector))
                from public.document_chunks c join public.document_generations g on g.id=c.generation_id and g.state='active'
                where c.sarvam_embedding_profile=%s group by 1 order by 2 desc
            """,(llm.format_pgvector(v),llm.embedding_profile())).fetchall()
            report("scores",kind,i,",".join(f"{key}:{val:.4f}" for key,val in scores))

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
        if db.execute("select count(*) from public.ai_requests where actor_id=%s and client_request_id=\'7d9356de-c18e-447f-812e-0d1a2af01000\'",(ACTOR,)).fetchone()[0]:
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
    await checked("calibration",calibrate)
    await checked("retry",test_one,1,2,"Explain enqueue and dequeue in a queue")
    await checked("triangle",test_one,2,1,"Why does an equilateral triangle have three angles of 60 degrees each?")
    await checked("fifo",test_one,3,2,"How does a queue serve requests in first-in, first-out order? Explain enqueue at the tail and dequeue at the head.")
    await llm.close_client()
    report("complete")


if __name__ == "__main__":
    asyncio.run(checked("main",main))
