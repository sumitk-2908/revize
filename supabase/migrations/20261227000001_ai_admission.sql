-- A short transaction per transition. Never span provider I/O with a lock.
create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  client_request_id uuid not null,
  feature text not null,
  allowance text not null check (allowance in ('admin','student','index')),
  document_id integer,
  source_revision uuid,
  session_id uuid,
  fingerprint text not null,
  day_start date not null,
  month_start date not null,
  reserved_tokens bigint not null check (reserved_tokens >= 0),
  charged_tokens bigint not null default 0 check (charged_tokens >= 0),
  state text not null check (state in ('reserved','dispatched','success','error','cancelled','interrupted','rate_limited')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  reset_at timestamptz,
  latency_ms integer,
  first_token_ms integer,
  draft_id uuid,
  unique (actor_id, client_request_id)
);
create index on public.ai_requests (month_start);
create index on public.ai_requests (actor_id, day_start, allowance);
create index on public.ai_requests (expires_at) where state in ('reserved','dispatched');
create unique index ai_one_actor on public.ai_requests(actor_id) where state in ('reserved','dispatched');
create unique index ai_one_session on public.ai_requests(session_id) where state in ('reserved','dispatched');

-- Durable billing ledger, independent of best-effort analytics. An unreported
-- dispatch remains charged at its maximum, even if the process dies.
create table public.ai_dispatches (
  request_id uuid references public.ai_requests on delete cascade,
  attempt_number integer,
  provider text not null,
  model text not null,
  tokens bigint not null check (tokens >= 0),
  ceiling_rate numeric not null,
  accounted boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (request_id, attempt_number)
);
create index on public.ai_dispatches (provider,created_at);
alter table public.ai_requests enable row level security;
alter table public.ai_dispatches enable row level security;
revoke all on public.ai_requests, public.ai_dispatches from public, anon, authenticated;
grant select, insert, update on public.ai_requests, public.ai_dispatches to service_role;

alter table public.ai_usage_logs
  add column request_id uuid references public.ai_requests,
  add column attempt_number integer,
  add column is_fallback boolean not null default false,
  add column usage_source text,
  add column price_version date,
  add unique (request_id, attempt_number),
  drop constraint ai_usage_logs_feature_check,
  drop constraint ai_usage_logs_status_check,
  add constraint ai_usage_logs_feature_check check (feature in
    ('summary','flashcards','quiz','rag_chat','tutor_explain','tutor_practice',
     'tutor_grade','triage','embeddings','query_embedding','indexing')),
  add constraint ai_usage_logs_status_check check (status in
    ('success','fallback','error','rate_limited','cancelled','interrupted'));

-- Aggregate ledger counters under a single ordered lock. At pilot volumes
-- serializing all buckets also covers UTC rollover and cross-month retries.
create function public.ai_transition(p_op text, p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp
set timezone = 'UTC' as $$
declare
  r ai_requests;
  a ai_dispatches;
  draft document_ai_content;
  t timestamptz;
  d date;
  m date;
  actor uuid := (p_data->>'actor_id')::uuid;
  client_id uuid := (p_data->>'client_request_id')::uuid;
  doc integer := (p_data->>'document_id')::integer;
  rev uuid := (p_data->>'source_revision')::uuid;
  sess uuid := (p_data->>'session_id')::uuid;
  f text := p_data->>'feature';
  bucket text;
  provider_name text := p_data->>'provider';
  amount bigint := (p_data->>'tokens')::bigint;
  n integer := (p_data->>'attempt_number')::integer;
  lim jsonb := p_data->'limits';
  rate numeric := 0;
  retry timestamptz;
  used bigint;
  result_state text := p_data->>'state';
begin
  if current_user <> 'service_role' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(624021,1);
  t := clock_timestamp();
  d := t::date;
  m := date_trunc('month',t)::date;

  update ai_requests set reserved_tokens=0, state='interrupted'
    where state in ('reserved','dispatched') and expires_at <= t;
  if p_op='reconcile' then return '{"ok":true}'; end if;

  if p_op='reserve' then
    select * into r from ai_requests where actor_id=actor and client_request_id=client_id;
    if found then
      if r.fingerprint is distinct from p_data->>'fingerprint' then return '{"error":"conflict"}'; end if;
      return jsonb_build_object('id',r.id,'state',r.state,'draft_id',r.draft_id,'reset_at',r.reset_at,'repeat',true);
    end if;
    bucket := case when f in ('summary','flashcards','quiz','triage') then 'admin'
                   when f in ('indexing','embeddings') then 'index'
                   when f in ('rag_chat','tutor_explain','tutor_practice','tutor_grade','query_embedding') then 'student' end;
    if bucket is null or actor is null or doc is null or rev is null then raise exception 'Invalid action'; end if;
    if not exists(select 1 from documents where id=doc and ai_revision=rev
                  and (bucket='admin' or status='approved')) or
       (sess is not null and not exists(select 1 from ai_chat_sessions
          where id=sess and user_id=actor and document_id=doc and source_revision=rev))
       then return '{"error":"conflict"}'; end if;
    select max(expires_at) into retry from ai_requests
      where (actor_id=actor or session_id=sess) and state in ('reserved','dispatched');
    if retry is null and bucket='student' then
      select min(created_at)+interval '1 minute' into retry from ai_requests
        where actor_id=actor and allowance=bucket and created_at>t-interval '1 minute'
        and (charged_tokens>0 or exists(select from ai_dispatches where request_id=ai_requests.id))
        having count(*)>=5;
    end if;
    if retry is null and (select count(*) from ai_requests
        where actor_id=actor and day_start=d and allowance=bucket and
        (reserved_tokens>0 or exists(select from ai_dispatches where request_id=ai_requests.id)))
        >= coalesce((lim->>bucket)::int,0) then retry := d+1; end if;
  else
    select * into strict r from ai_requests where id=(p_data->>'id')::uuid for update;
    if p_op='account' then
      select * into strict a from ai_dispatches where request_id=r.id and attempt_number=n for update;
      if not a.accounted and amount is not null and amount>=0 then
        update ai_dispatches set tokens=amount,accounted=true where request_id=r.id and attempt_number=n;
        update ai_requests set charged_tokens=charged_tokens+amount-a.tokens where id=r.id;
      end if;
      return '{"ok":true}';
    end if;
    if r.state not in ('reserved','dispatched') then return jsonb_build_object('state',r.state); end if;
    if p_op='finish' then
      if result_state not in ('success','error','cancelled','interrupted','rate_limited') then raise exception 'Invalid outcome'; end if;
      update ai_requests set state=result_state,reserved_tokens=0,
        latency_ms=(p_data->>'latency_ms')::integer,first_token_ms=(p_data->>'first_token_ms')::integer,
        draft_id=(p_data->>'draft_id')::uuid,reset_at=(p_data->>'reset_at')::timestamptz where id=r.id;
      return jsonb_build_object('state',result_state);
    end if;
    -- Source replacement and withdrawal serialize with each dispatch and save.
    perform 1 from documents where id=r.document_id and ai_revision=r.source_revision
      and (r.allowance='admin' or status='approved') for share;
    if not found or (r.session_id is not null and not exists(
        select from ai_chat_sessions where id=r.session_id and user_id=r.actor_id
          and document_id=r.document_id and source_revision=r.source_revision))
      then return '{"error":"conflict"}'; end if;
    if p_op='save' then
      if r.state<>'dispatched' or r.feature not in ('summary','quiz','flashcards')
        then return '{"error":"conflict"}'; end if;
      -- Retry once if a manual editor wins the next-version race.
      for i in 1..2 loop
        begin
          insert into document_ai_content(document_id,kind,version,payload,status,source,model,created_by)
          select r.document_id,r.feature,coalesce(max(version),0)+1,p_data->'draft','draft',
                 'generated',p_data->>'model',r.actor_id
          from document_ai_content where document_id=r.document_id and kind=r.feature
          returning * into draft;
          exit;
        exception when unique_violation then
          if i=2 then return '{"error":"conflict"}'; end if;
        end;
      end loop;
      update ai_requests set state='success', reserved_tokens=0, draft_id=draft.id,
        latency_ms=(p_data->>'latency_ms')::integer where id=r.id;
      return jsonb_build_object('draft',to_jsonb(draft));
    end if;
    if p_op<>'dispatch' or r.day_start<>d then return '{"error":"conflict"}'; end if;
    select count(*)+1 into n from ai_dispatches where request_id=r.id;
    if provider_name='groq' then
      select t+interval '60 seconds' into retry from ai_dispatches
        where provider='groq' and created_at>t-interval '60 seconds'
        having count(*)>=coalesce((lim->>'rpm')::int,0)
            or coalesce(sum(tokens),0)+amount>coalesce((lim->>'tpm')::int,0);
      if (select count(*)>=coalesce((lim->>'rpd')::int,0)
          or coalesce(sum(tokens),0)+amount>coalesce((lim->>'tpd')::int,0)
          from ai_dispatches where provider='groq' and created_at>=d)
        then retry:=d+1; end if;
    else
      rate := coalesce((lim->>'rate')::numeric,0);
      if rate<=0 or (select coalesce(sum(tokens*ceiling_rate),0) from ai_dispatches where created_at>=m)
        +amount*rate>coalesce((lim->>'usd')::numeric,0)*1000000 then retry:=m+interval '1 month'; end if;
    end if;
  end if;
  if amount is null or amount<=0 then raise exception 'Invalid reservation'; end if;
  select coalesce(sum(reserved_tokens+charged_tokens),0) into used from ai_requests where month_start=m;
  if used-coalesce(r.reserved_tokens,0)+amount>coalesce((lim->>'month')::bigint,0) then
    retry:=m+interval '1 month';
  end if;
  if p_op='reserve' then
    insert into ai_requests(actor_id,client_request_id,feature,allowance,document_id,source_revision,
      session_id,fingerprint,day_start,month_start,reserved_tokens,state,created_at,expires_at,reset_at)
    values(actor,client_id,f,bucket,doc,rev,sess,p_data->>'fingerprint',d,m,
      case when retry is null then amount else 0 end,
      case when retry is null then 'reserved' else 'rate_limited' end,t,t+interval '3 minutes',retry)
    returning * into r;
  elsif retry is null then
    insert into ai_dispatches(request_id,attempt_number,provider,model,tokens,ceiling_rate,created_at)
      values(r.id,n,provider_name,p_data->>'model',amount,rate,t);
    update ai_requests set state='dispatched',reserved_tokens=0,charged_tokens=charged_tokens+amount
      where id=r.id;
    return jsonb_build_object('attempt_number',n);
  end if;
  if retry is not null then return jsonb_build_object('state','rate_limited','reset_at',retry); end if;
  return jsonb_build_object('id',r.id,'state',r.state);
end $$;
revoke all on function public.ai_transition(text,jsonb) from public,anon,authenticated;
grant execute on function public.ai_transition(text,jsonb) to service_role;
