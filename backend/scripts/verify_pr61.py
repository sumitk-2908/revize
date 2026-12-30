"""Temporary isolated staging evaluation. No document is committed."""
import asyncio, hashlib, json, os, time, traceback
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID

import psycopg
from psycopg.rows import dict_row
from app import ai_admission, ai_telemetry, llm
from app.config import settings
from app.routers import ai_search as search
from app.routers.documents import _prefix_tsquery

ACTOR = "fbaecab4-732e-4b70-8fe2-9bc202612961"
LABEL = "Eval10-2491bfad"
PROFILE = llm.embedding_profile()
text = Path(__file__).with_name("eval10.json").read_text().strip()
assert hashlib.sha256(text.encode()).hexdigest()=="2491bfadbc83079f13b070890bd6d3e55fdb9eac758323227d9ca454e594440b"
docs,cases=json.loads(text)

def rid(n):
    return UUID(f"ad83688d-a502-4051-b35a-a9925efc00{n:02}")

def log(*args):
    print("R10A",*args,flush=True)

def connect():
    return psycopg.connect(os.environ["INDEX_DATABASE_URL"],autocommit=True,prepare_threshold=None,
                           row_factory=dict_row,connect_timeout=15)

def seed(db,vectors):
    ids={}
    it=iter(vectors)
    for n,(title,kind,content,chunks) in enumerate(docs,1):
        doc=db.execute("""insert into public.documents(id,title,category,subject,file_url,status,content_text)
        values(%s,%s,'notes',%s,%s,'approved',%s) returning id,ai_revision""",
            (1500000000+n,title,LABEL,f"https://example.invalid/{LABEL}/{n}",content)).fetchone()
        ids[doc["id"]]=n
        gen=db.execute("""update public.document_generations set state='active',coverage='ready',
            embedding_profile=%s where document_id=%s and state='queued' returning id""",
            (PROFILE,doc["id"])).fetchone()
        for c in chunks:
            db.execute("""insert into public.document_chunks(document_id,generation_id,chunk_index,page_number,
            content,source_start,source_end,source_revision,sarvam_embedding,sarvam_embedding_profile)
            values (%s,%s,%s,%s,%s,%s,%s,%s,%s::extensions.vector,%s)""",
            (doc["id"],gen["id"],c["chunk_index"],c["page_number"],c["content"],c["source_start"],
             c["source_end"],doc["ai_revision"],next(it),PROFILE))
    return ids

def measure(db,ids,i,vector,embed_ms):
    mode,q,expected,anchor=cases[i-1]
    start=time.monotonic()
    prefix=_prefix_tsquery(q)
    rows=db.execute("""select id from public.documents where status='approved' and subject=%s
        and (fts @@ to_tsquery('english',%s) or content_tsv @@ to_tsquery('english',%s)
        or title ilike %s or subject ilike %s) order by created_at desc limit 5""",
        (LABEL,prefix,prefix,"%"+q+"%","%"+q+"%")).fetchall()
    visitor=".".join(str(ids[r["id"]]) for r in rows) or "-"
    out=[i,visitor,round(1000*(time.monotonic()-start),2)]
    for v in [None,vector]:
        start=time.monotonic()
        rows=db.execute("""select * from public.search_documents_hybrid(
                %s,%s::extensions.vector,%s,%s,null,5,60)""",(q,v,PROFILE if v else None,LABEL)).fetchall()
        items=[search._format_item(row,q) for row in rows]
        rank=".".join(str(ids[r.document_id]) for r in items) or "-"
        support=any(ids[r.document_id] in expected and anchor and anchor in " ".join(r.snippet.lower().split()) for r in items)
        out.extend([rank,int(support),round(1000*(time.monotonic()-start),2)])
    return [*out,embed_ms]

async def run():
    if (os.getenv("RENDER_SERVICE_NAME")!="revize-staging-backend" or os.getenv("RENDER_GIT_BRANCH")!="staging"
        or urlparse(os.environ["SUPABASE_URL"]).hostname!="kzdifzdtuyyzlavaibov.supabase.co"
        or not PROFILE or not settings.AI_HYBRID_SEARCH_ENABLED):
        return
    fake=llm.format_pgvector([1]+[0]*767)
    with connect() as db:
        stamp=db.execute("""select md5(string_agg(id::text||':'||ai_revision::text,',' order by id)) as snapshot
            from public.documents where status='approved'
            and exists(select from pg_trigger where tgname='revize_staging_registration_closed')""").fetchone()
        if stamp["snapshot"]!="68deb9b1c18078aa48b8a1886c389e97":
            log("guard")
            return
        if db.execute("select 1 from public.ai_requests where actor_id=%s and client_request_id=%s",(ACTOR,rid(0))).fetchone():
            log("repeat")
            return
        with db.transaction(force_rollback=True):
            ids=seed(db,[fake]*15)
            assert measure(db,ids,1,fake,0)[3]=="1"
    log("preflight")
    record=ai_telemetry.log_ai_usage
    def safe_log(**kw):
        kw["user_id"]=None
        record(**kw)
    ai_telemetry.log_ai_usage=safe_log
    settings.AI_SEARCH_DAILY_LIMIT_PER_USER=70
    settings.AI_SEARCH_PILOT_USER_IDS=frozenset([UUID(ACTOR)])
    corpus=[c["content"] for d in docs for c in d[-1]]
    # Cross-document benchmark has no persistent document ID. Charge its global
    # setup batch to the test search allowance, with normal document prefixes.
    start=time.monotonic()
    action=await ai_admission.reserve(actor_id=ACTOR,client_request_id=rid(0),feature="query_embedding",
        tokens=len(json.dumps(corpus).encode())+1024,payload={"benchmark":LABEL,"setup":"document vectors","chunks":len(corpus)})
    async with action.active():
        vs=await llm.embed_texts(corpus,feature="embeddings")
        assert vs and len(vs)==15
    vectors=[llm.format_pgvector(v) for v in vs]
    log("embedded",len(vectors))
    pending=[]
    for i,(_,q,_,_) in enumerate(cases,1):
        if i%10==0:
            await asyncio.sleep(max(0,63-(time.monotonic()-start)))
            start=time.monotonic()
        payload=search.HybridSearchRequest(query=q,request_id=rid(i),subject=LABEL,limit=5)
        t=time.monotonic()
        v,p,reason=await search._embed_query(ACTOR,payload)
        elapsed=round(1000*(time.monotonic()-t),2)
        if not v or p!=PROFILE:
            log("failed",i,reason)
        else:
            pending.append((i,v,elapsed))
        if i%10==9 or i==len(cases):
            with connect() as db:
                with db.transaction(force_rollback=True):
                    ids=seed(db,vectors)
                    results=[measure(db,ids,*args) for args in pending]
                assert not db.execute("select 1 from public.documents where subject=%s",(LABEL,)).fetchone()
            for row in results:
                log("row",*row)
            pending.clear()
    log("done")

async def main():
    try:
        await run()
    except Exception as exc:
        log("error",type(exc).__name__,getattr(exc,"status_code",None),getattr(exc,"sqlstate",None),
            [e.lineno for e in traceback.extract_tb(exc.__traceback__) if e.filename==__file__])
    finally:
        await llm.close_client()

if __name__=="__main__":
    asyncio.run(main())
