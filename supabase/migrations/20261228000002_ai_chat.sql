-- A turn has one cursor and two messages. Legacy messages keep their original
-- order and remain readable as standalone entries.
create sequence public.ai_chat_turn_seq;
alter table public.ai_chat_messages
  add column seq bigint,
  add column turn_id uuid not null default gen_random_uuid(),
  add column state text not null default 'completed'
    check (state in ('pending', 'completed', 'failed', 'interrupted')),
  add column sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array'),
  add column cited jsonb not null default '[]' check (jsonb_typeof(cited) = 'array'),
  add column unsupported boolean not null default false;

with ordered as (
  select id, row_number() over (order by created_at, id) as seq
  from public.ai_chat_messages
)
update public.ai_chat_messages m set seq = o.seq from ordered o where o.id = m.id;
select setval('public.ai_chat_turn_seq', coalesce(max(seq), 1), count(*) > 0)
from public.ai_chat_messages;

alter sequence public.ai_chat_turn_seq owned by public.ai_chat_messages.seq;
revoke all on sequence public.ai_chat_turn_seq from public, anon, authenticated;
grant usage on sequence public.ai_chat_turn_seq to service_role;
alter table public.ai_chat_messages
  alter column seq set default nextval('public.ai_chat_turn_seq'),
  alter column seq set not null,
  add unique (session_id, seq, role),
  add unique (turn_id, role);
create unique index ai_chat_one_pending on public.ai_chat_messages (session_id)
  where state = 'pending';
create index ai_chat_session_cursor on public.ai_chat_sessions
  (user_id, document_id, source_revision, updated_at desc, id desc);

create function public.ai_chat(p_op text, p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog
set timezone = 'UTC' as $$
declare
  actor uuid := (p_data->>'actor_id')::uuid;
  doc integer := (p_data->>'document_id')::integer;
  rev uuid := (p_data->>'source_revision')::uuid;
  sid uuid := (p_data->>'session_id')::uuid;
  rid uuid := (p_data->>'id')::uuid;
  page_size integer := greatest(1, least(101, coalesce((p_data->>'size')::integer, 21)));
  before_time timestamptz := (p_data->>'before_time')::timestamptz;
  before_id uuid := (p_data->>'before_id')::uuid;
  before_seq bigint := (p_data->>'before_seq')::bigint;
  daily_limit integer := greatest(0, coalesce((p_data->>'limit')::integer, 0));
  r public.ai_requests;
  s public.ai_chat_sessions;
  m public.ai_chat_messages;
  document_revision uuid;
  document_approved boolean;
  items jsonb;
  used integer;
  reserved integer;
  t timestamptz;
  turn_seq bigint;
  message_text text := p_data->>'message';
  final_state text := p_data->>'state';
  ledger_state text;
  settlement jsonb;
  access_error text;
begin
  if current_user <> 'service_role' then raise insufficient_privilege; end if;
  if actor is null then return '{"error":"missing"}'; end if;

  if p_op = 'quota' then
    t := clock_timestamp();
    select count(*) filter (where dispatched),
           count(*) filter (where not dispatched and held)
    into used, reserved
    from (
      select exists(select 1 from public.ai_dispatches a where a.request_id = q.id) as dispatched,
             q.state in ('reserved', 'dispatched') and q.reserved_tokens > 0 and q.expires_at > t as held
      from public.ai_requests q
      where q.actor_id = actor and q.allowance = 'student' and q.day_start = t::date
    ) counters;
    return jsonb_build_object(
      'used', used, 'reserved', reserved, 'remaining', greatest(0, daily_limit - used - reserved),
      'limit', daily_limit, 'reset_at', (t::date + 1)::timestamptz);
  end if;

  -- Acquire admission's lock before any row locks. A stream owns no DB locks
  -- between requests, and deletion and finalization serialize with dispatch.
  if p_op in ('begin', 'finish', 'delete') then
    perform public.ai_transition('reconcile', '{}');
  end if;

  if p_op = 'delete' then
    perform 1 from public.ai_chat_sessions where id = sid and user_id = actor for update;
    if not found then return '{"error":"missing"}'; end if;
    for r in
      select * from public.ai_requests
      where session_id = sid and actor_id = actor and feature = 'rag_chat'
        and state in ('reserved', 'dispatched')
    loop
      perform public.ai_transition('finish', jsonb_build_object('id', r.id, 'state', 'interrupted'));
    end loop;
    delete from public.ai_chat_sessions where id = sid;
    return '{"ok":true}';
  end if;

  if p_op in ('begin', 'finish', 'active') then
    select * into r from public.ai_requests where id = rid and actor_id = actor and feature = 'rag_chat';
    if not found then return '{"error":"missing"}'; end if;
    doc := r.document_id;
    rev := r.source_revision;
    sid := r.session_id;
  elsif p_op in ('history', 'messages') then
    select * into s from public.ai_chat_sessions where id = sid and user_id = actor;
    if not found or (p_op = 'history' and s.document_id is distinct from doc) then
      return '{"error":"missing"}';
    end if;
    doc := s.document_id;
    if p_op = 'messages' then rev := s.source_revision; end if;
  elsif p_op is distinct from 'sessions' then
    raise exception 'Invalid chat operation';
  end if;

  if p_op = 'active' then
    return jsonb_build_object('active', exists (
        select 1 from public.documents d
        join public.ai_chat_sessions cs on cs.document_id = d.id and cs.source_revision = d.ai_revision
        join public.ai_chat_messages a on a.session_id = cs.id
        join public.ai_requests q on q.id = a.turn_id and q.session_id = cs.id
        where d.id = doc and d.status = 'approved' and d.ai_revision = rev
          and cs.id = sid and cs.user_id = actor and a.turn_id = rid and a.state = 'pending'
          and q.state in ('reserved', 'dispatched') and q.expires_at > clock_timestamp()
    ));
  end if;

  select d.ai_revision, d.status = 'approved' into document_revision, document_approved
  from public.documents d where d.id = doc for share;
  if not found or document_approved is not true then
    access_error := 'missing';
  elsif p_op <> 'sessions' and (rev is null or document_revision <> rev) then
    access_error := 'conflict';
  end if;

  if access_error is null and sid is not null and p_op <> 'sessions' then
    if p_op in ('begin', 'finish') then
      select * into s from public.ai_chat_sessions
      where id = sid and user_id = actor and document_id = doc for no key update;
    else
      select * into s from public.ai_chat_sessions
      where id = sid and user_id = actor and document_id = doc for share;
    end if;
    if not found then
      access_error := 'missing';
    elsif s.source_revision is distinct from rev then
      access_error := 'conflict';
    end if;
  end if;

  if access_error is not null then
    if p_op = 'finish' then
      perform public.ai_transition('finish', jsonb_build_object(
        'id', rid, 'state', 'interrupted', 'latency_ms', p_data->'latency_ms',
        'first_token_ms', p_data->'first_token_ms'));
      update public.ai_chat_messages set state = 'interrupted'
      where turn_id = rid and session_id = sid and role = 'assistant' and state = 'pending';
    end if;
    return jsonb_build_object('error', access_error);
  end if;

  if p_op = 'sessions' then
    select coalesce(jsonb_agg(to_jsonb(page) order by page.updated_at desc, page.id desc), '[]')
    into items
    from (
      select cs.id, cs.title, cs.updated_at from public.ai_chat_sessions cs
      where cs.user_id = actor and cs.document_id = doc and cs.source_revision = document_revision
        and (before_time is null or (cs.updated_at, cs.id) < (before_time, before_id))
      order by cs.updated_at desc, cs.id desc limit page_size
    ) page;
    return jsonb_build_object('items', items);
  end if;

  if p_op = 'messages' then
    with page as (
      select distinct a.seq from public.ai_chat_messages a
      where a.session_id = sid and (before_seq is null or a.seq < before_seq)
      order by a.seq desc limit page_size
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'seq', a.seq, 'turn_id', a.turn_id, 'role', a.role, 'content', a.content,
      'state', case when a.state = 'pending'
        and (q.id is null or q.state not in ('reserved', 'dispatched') or q.expires_at <= clock_timestamp())
        then 'interrupted' else a.state end,
      'sources', a.sources, 'cited', a.cited, 'unsupported', a.unsupported
    ) order by a.seq desc, a.role desc), '[]') into items
    from page join public.ai_chat_messages a on a.session_id = sid and a.seq = page.seq
    left join public.ai_requests q on q.id = a.turn_id and q.session_id = sid;
    return jsonb_build_object('items', items, 'source_revision', rev, 'document_id', doc);
  end if;

  if p_op = 'history' then
    if exists (
      select 1 from public.ai_requests q
      where q.session_id = sid and q.state in ('reserved', 'dispatched') and q.expires_at > clock_timestamp()
    ) then return '{"error":"conflict"}'; end if;
    with page as (
      select a.seq from public.ai_chat_messages a
      where a.session_id = sid and a.role = 'assistant' and a.state = 'completed'
        and exists (
          select 1 from public.ai_chat_messages u
          where u.session_id = sid and u.turn_id = a.turn_id and u.role = 'user' and u.state = 'completed'
        )
      order by a.seq desc limit 3
    )
    select coalesce(jsonb_agg(jsonb_build_object('role', a.role, 'content', a.content)
      order by a.seq, a.role desc), '[]') into items
    from page join public.ai_chat_messages a on a.session_id = sid and a.seq = page.seq;
    return jsonb_build_object('items', items);
  end if;

  if p_op = 'begin' then
    if r.state <> 'reserved' or r.expires_at <= clock_timestamp()
      or message_text is null or length(btrim(message_text)) not between 1 and 2000
      or jsonb_typeof(p_data->'sources') is distinct from 'array'
      or exists (select 1 from public.ai_chat_messages where turn_id = rid)
    then return '{"error":"conflict"}'; end if;

    if sid is null then
      insert into public.ai_chat_sessions (user_id, document_id, source_revision, title)
      values (actor, doc, rev, left(btrim(message_text), 80)) returning id into sid;
      update public.ai_requests set session_id = sid where id = rid;
    else
      update public.ai_chat_messages set state = 'interrupted'
      where session_id = sid and state = 'pending' and not exists (
        select 1 from public.ai_requests q where q.id = ai_chat_messages.turn_id
          and q.session_id = sid and q.state in ('reserved', 'dispatched')
      );
      if exists (select 1 from public.ai_chat_messages where session_id = sid and state = 'pending')
      then return '{"error":"conflict"}'; end if;
    end if;
    turn_seq := nextval('public.ai_chat_turn_seq');
    insert into public.ai_chat_messages (session_id, seq, turn_id, role, content)
    values (sid, turn_seq, rid, 'user', btrim(message_text));
    insert into public.ai_chat_messages (session_id, seq, turn_id, role, content, state, sources)
    values (sid, turn_seq, rid, 'assistant', '', 'pending', p_data->'sources') returning id into m.id;
    update public.ai_chat_sessions set updated_at = clock_timestamp() where id = sid;
    return jsonb_build_object('session_id', sid, 'message_id', m.id,
      'remaining', public.ai_chat('quota', p_data)->'remaining');
  end if;

  ledger_state := case final_state when 'completed' then 'success' when 'failed' then 'error'
    when 'interrupted' then 'interrupted' end;
  if ledger_state is null then raise exception 'Invalid chat outcome'; end if;
  select * into m from public.ai_chat_messages where turn_id = rid and session_id = sid and role = 'assistant';
  if not found then return '{"error":"conflict"}'; end if;
  if m.state = final_state and r.state = ledger_state then return '{"ok":true}'; end if;
  if m.state <> 'pending' or (final_state = 'completed' and r.state <> 'dispatched') then
    return '{"error":"conflict"}';
  end if;
  if final_state = 'completed' and (
    coalesce(btrim(p_data->>'content'), '') = '' or jsonb_typeof(p_data->'cited') is distinct from 'array'
    or jsonb_typeof(p_data->'unsupported') is distinct from 'boolean'
  ) then return '{"error":"conflict"}'; end if;

  settlement := public.ai_transition('finish', jsonb_build_object(
    'id', rid, 'state', ledger_state, 'latency_ms', p_data->'latency_ms',
    'first_token_ms', p_data->'first_token_ms'));
  if settlement->>'state' is distinct from ledger_state then
    if settlement->>'state' = 'interrupted' then
      update public.ai_chat_messages set state = 'interrupted' where id = m.id;
    end if;
    return '{"error":"conflict"}';
  end if;
  update public.ai_chat_messages
  set state = final_state,
      content = case when final_state = 'completed' then p_data->>'content' else '' end,
      cited = case when final_state = 'completed' then p_data->'cited' else '[]' end,
      unsupported = case when final_state = 'completed' then (p_data->>'unsupported')::boolean else false end,
      latency_ms = (p_data->>'latency_ms')::integer
  where id = m.id;
  update public.ai_chat_sessions set updated_at = clock_timestamp() where id = sid;
  return '{"ok":true}';
end $$;
revoke all on function public.ai_chat(text,jsonb) from public, anon, authenticated;
grant execute on function public.ai_chat(text,jsonb) to service_role;

create function public.purge_inactive_ai_chats()
returns bigint language plpgsql security invoker set search_path = pg_catalog as $$
declare
  removed bigint;
begin
  if current_user <> 'service_role' then raise insufficient_privilege; end if;
  perform public.ai_transition('reconcile', '{}');
  delete from public.ai_chat_sessions s
  where s.updated_at < statement_timestamp() - interval '30 days'
    and not exists (
      select 1 from public.ai_requests r where r.session_id = s.id and r.state in ('reserved', 'dispatched')
    );
  get diagnostics removed = row_count;
  return removed;
end $$;
revoke all on function public.purge_inactive_ai_chats() from public, anon, authenticated;
grant execute on function public.purge_inactive_ai_chats() to service_role;
