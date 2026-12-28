begin;
set local plpgsql.check_asserts = on;

select '1..3';

do $$
begin
  assert not has_function_privilege('anon', 'public.ai_chat(text,jsonb)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.ai_chat(text,jsonb)', 'EXECUTE');
  assert not has_function_privilege('anon', 'public.purge_inactive_ai_chats()', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.purge_inactive_ai_chats()', 'EXECUTE');
end $$;

select 'ok 1 - chat and retention RPCs are restricted to the service role';

insert into auth.users (id, email) values
  ('ad000000-0000-4000-8000-000000000011', 'chat-owner@example.invalid'),
  ('ad000000-0000-4000-8000-000000000012', 'chat-other@example.invalid');
insert into public.documents (id, title, category, file_url, subject, status, content_text) values
  (-2611, 'Chat', 'notes', 'https://example.invalid/chat', 'AI Chat Fixture', 'approved', 'Current content'),
  (-2612, 'Pending chat', 'notes', 'https://example.invalid/chat-pending', 'AI Chat Fixture', 'pending', 'Hidden');

set local role service_role;
do $$
declare
  actor uuid := 'ad000000-0000-4000-8000-000000000011';
  stranger uuid := 'ad000000-0000-4000-8000-000000000012';
  owner_args jsonb := jsonb_build_object('actor_id', actor, 'document_id', -2611, 'limit', 10);
  limits jsonb := '{"student":10, "month":1000000, "rpm":1000, "rpd":10000, "tpm":100000, "tpd":1000000}';
  sources jsonb := '[{"n":1,"excerpt":"Current content","mode":"keyword"}]';
  rev uuid := (select ai_revision from public.documents where id = -2611);
  admission jsonb := owner_args || jsonb_build_object(
    'source_revision', rev, 'feature', 'rag_chat', 'tokens', 100, 'limits', limits, 'fingerprint', 'chat fixture');
  request jsonb;
  session_args jsonb;
  first_session uuid;
  second_session uuid;
  answer uuid;
  rid uuid;
  page jsonb;
  result jsonb;
  cursor_seq bigint;
  old_session uuid;
begin
  assert public.ai_chat('sessions', owner_args || '{"document_id":-2612}')->>'error' = 'missing';
  assert public.ai_chat('quota', owner_args)->>'remaining' = '10';
  for i in 1..4 loop
    request := public.ai_transition('reserve', admission || jsonb_build_object(
      'client_request_id', gen_random_uuid(), 'session_id', first_session));
    assert request->>'state' = 'reserved', request::text;
    rid := (request->>'id')::uuid;
    request := owner_args || jsonb_build_object('id', rid);
    result := public.ai_chat('begin', request || jsonb_build_object('message', 'Question ' || i, 'sources', sources));
    assert result->>'remaining' = (10 - i)::text, result::text;
    first_session := (result->>'session_id')::uuid;
    answer := (result->>'message_id')::uuid;
    session_args := owner_args || jsonb_build_object('session_id', first_session, 'source_revision', rev, 'size', 1);
    assert public.ai_chat('begin', request || jsonb_build_object('message', 'Repeated', 'sources', sources))
      ->>'error' = 'conflict';
    assert public.ai_chat('history', session_args)->>'error' = 'conflict';
    assert public.ai_chat('active', request)->>'active' = 'true';
    page := public.ai_chat('messages', session_args);
    assert jsonb_array_length(page->'items') = 2;
    assert page#>>'{items,0,role}' = 'user' and page#>>'{items,1,state}' = 'pending';
    assert page#>>'{items,1,id}' = answer::text and page#>>'{items,1,turn_id}' = rid::text;
    assert page#>>'{items,0,seq}' = page#>>'{items,1,seq}';
    assert page#>'{items,1,sources}' = sources;
    assert public.ai_chat('messages', session_args || jsonb_build_object('actor_id', stranger))
      ->>'error' = 'missing';
    assert public.ai_chat('delete', session_args || jsonb_build_object('actor_id', stranger))
      ->>'error' = 'missing';
    result := public.ai_transition('dispatch', request || jsonb_build_object(
      'provider', 'groq', 'model', 'test', 'limits', limits, 'tokens', 100));
    assert result->>'attempt_number' = '1', result::text;
    result := public.ai_chat('finish', request || jsonb_build_object(
      'state', 'completed', 'content', 'Answer ' || i, 'cited', '[1]'::jsonb, 'unsupported', false,
      'latency_ms', 10, 'first_token_ms', 4));
    assert result->>'ok' = 'true', result::text;
    assert public.ai_chat('active', request)->>'active' = 'false';
    assert exists (select 1 from public.ai_requests where id = rid and state = 'success'
      and charged_tokens = 100 and reserved_tokens = 0 and latency_ms = 10 and first_token_ms = 4);
    assert public.ai_chat('finish', request || '{"state":"completed"}')->>'ok' = 'true';
  end loop;
  result := public.ai_chat('history', session_args);
  assert jsonb_array_length(result->'items') = 6 and result#>>'{items,0,content}' = 'Question 2'
    and result#>>'{items,5,content}' = 'Answer 4', result::text;
  page := public.ai_chat('messages', session_args);
  assert page#>'{items,1,cited}' = '[1]';
  cursor_seq := (page#>>'{items,1,seq}')::bigint;
  page := public.ai_chat('messages', session_args || jsonb_build_object('before_seq', cursor_seq));
  assert jsonb_array_length(page->'items') = 2 and page#>>'{items,1,content}' = 'Answer 3';
  assert public.ai_chat('quota', owner_args) @> '{"used":4,"reserved":0,"remaining":6,"limit":10}';

  -- Expiry closes the reservation and excludes the pending assistant from history.
  result := public.ai_transition('reserve', admission || jsonb_build_object(
    'client_request_id', gen_random_uuid(), 'session_id', first_session));
  rid := (result->>'id')::uuid;
  request := owner_args || jsonb_build_object('id', rid);
  result := public.ai_chat('begin', request || jsonb_build_object('message', 'Expired', 'sources', sources));
  assert result->>'remaining' = '5';
  update public.ai_requests set expires_at = clock_timestamp() - interval '1 second' where id = rid;
  assert public.ai_chat('active', request)->>'active' = 'false';
  assert public.ai_chat('quota', owner_args) @> '{"used":4,"reserved":0,"remaining":6}';
  assert public.ai_chat('messages', session_args)#>>'{items,1,state}' = 'interrupted';
  assert public.ai_chat('history', session_args)#>>'{items,5,content}' = 'Answer 4';

  -- Stable pagination when two sessions have identical update timestamps.
  select id into second_session from public.create_ai_chat_session(actor, -2611, rev, 'Second');
  update public.ai_chat_sessions set updated_at = statement_timestamp() where id in (first_session, second_session);
  page := public.ai_chat('sessions', owner_args || '{"size":1}');
  assert (page#>>'{items,0,id}')::uuid = greatest(first_session, second_session);
  page := public.ai_chat('sessions', owner_args || jsonb_build_object(
    'size', 1, 'before_time', page#>>'{items,0,updated_at}', 'before_id', page#>>'{items,0,id}'));
  assert (page#>>'{items,0,id}')::uuid = least(first_session, second_session);
  assert public.ai_chat('sessions', owner_args || jsonb_build_object('actor_id', stranger))->'items' = '[]';

  -- Delete interrupts a live request, removes its messages and makes late saves fail.
  result := public.ai_transition('reserve', admission || jsonb_build_object(
    'client_request_id', gen_random_uuid(), 'session_id', second_session));
  rid := (result->>'id')::uuid;
  request := owner_args || jsonb_build_object('id', rid);
  assert public.ai_chat('begin', request || jsonb_build_object('message', 'Delete me', 'sources', sources))
    ->>'session_id' = second_session::text;
  assert public.ai_chat('delete', owner_args || jsonb_build_object('session_id', second_session))->>'ok' = 'true';
  assert not exists (select 1 from public.ai_chat_messages where session_id = second_session);
  assert exists (select 1 from public.ai_requests where id = rid and state = 'interrupted' and reserved_tokens = 0);
  assert public.ai_chat('active', request)->>'active' = 'false';
  assert public.ai_chat('finish', request || '{"state":"completed"}')->>'error' = 'missing';

  -- Replacing the content invalidates an in-flight save and all prior history,
  -- while the session owner can still delete the stale conversation.
  result := public.ai_transition('reserve', admission || jsonb_build_object(
    'client_request_id', gen_random_uuid(), 'session_id', first_session));
  rid := (result->>'id')::uuid;
  request := owner_args || jsonb_build_object('id', rid);
  assert public.ai_chat('begin', request || jsonb_build_object('message', 'Stale', 'sources', sources))
    ->>'session_id' = first_session::text;
  update public.documents set content_text = 'Replacement' where id = -2611;
  assert public.ai_chat('active', request)->>'active' = 'false';
  assert public.ai_chat('finish', request || '{"state":"completed","content":"stale answer"}')->>'error' = 'conflict';
  assert exists (select 1 from public.ai_requests where id = rid and state = 'interrupted' and reserved_tokens = 0);
  assert not exists (select 1 from public.ai_chat_messages where turn_id = rid and content = 'stale answer');
  assert public.ai_chat('messages', session_args)->>'error' = 'conflict';
  assert public.ai_chat('delete', session_args)->>'ok' = 'true';

  select id into old_session from public.create_ai_chat_session(
    actor, -2611, (select ai_revision from public.documents where id = -2611), 'Old session');
  update public.ai_chat_sessions set updated_at = statement_timestamp() - interval '31 days' where id = old_session;
  perform public.purge_inactive_ai_chats();
  assert not exists (select 1 from public.ai_chat_sessions where id = old_session);
end $$;

select 'ok 2 - grounded turns settle admission, paginate by turn and protect history';

do $$
declare
  actor uuid := 'ad000000-0000-4000-8000-000000000011';
  rev uuid := (select ai_revision from public.documents where id = -2611);
  sid uuid;
  args jsonb;
begin
  select id into sid from public.create_ai_chat_session(actor, -2611, rev);
  args := jsonb_build_object('actor_id', actor, 'session_id', sid, 'document_id', -2611, 'source_revision', rev);
  perform public.append_ai_chat_message(actor, -2611, sid, rev, 'user', 'Legacy question');
  assert public.ai_chat('messages', args)#>>'{items,0,content}' = 'Legacy question';
  assert public.ai_chat('history', args)->'items' = '[]';
  update public.documents set status = 'pending' where id = -2611;
  assert public.ai_chat('messages', args)->>'error' = 'missing';
  assert public.ai_chat('history', args)->>'error' = 'missing';
  assert public.ai_chat('delete', args)->>'ok' = 'true';
end $$;

reset role;
select 'ok 3 - legacy messages remain readable and the owner may delete withdrawn history';
rollback;
