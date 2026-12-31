begin;
set local plpgsql.check_asserts = on;
select '1..6';

insert into auth.users (id, email) values
  ('d1520000-0000-4000-8000-000000000001', 'discussion-author@example.invalid'),
  ('d1520000-0000-4000-8000-000000000002', 'discussion-reader@example.invalid'),
  ('d1520000-0000-4000-8000-000000000003', 'discussion-admin@example.invalid'),
  ('d1520000-0000-4000-8000-000000000004', 'discussion-unnamed@example.invalid');
insert into public.profiles (id, full_name) values
  ('d1520000-0000-4000-8000-000000000001', 'Thread Author'),
  ('d1520000-0000-4000-8000-000000000002', 'Reply Author'),
  ('d1520000-0000-4000-8000-000000000003', 'Moderator'),
  ('d1520000-0000-4000-8000-000000000004', E' \n\t ')
on conflict (id) do update set full_name = excluded.full_name;
insert into public.admins (user_id, email) values
  ('d1520000-0000-4000-8000-000000000003', 'discussion-admin@example.invalid');
insert into public.subjects (id, name, slug, is_non_module) values
  (-1521, 'Discussion fixture', 'discussion-fixture', false),
  (-1522, 'Other discussion fixture', 'other-discussion-fixture', true);
insert into public.modules (id, subject_id, module_number) values (-1521, -1521, 2), (-1522, -1521, 3);
insert into public.documents (id, title, subject, category, file_url, status, module_id, page_count) values
  (-1521, 'Discussion document', 'Discussion fixture', 'notes', 'https://example.invalid/discussion.pdf', 'approved', 2, 20),
  (-1524, 'Text document', 'Discussion fixture', 'notes', 'https://example.invalid/discussion.txt', 'approved', 2, null),
  (-1522, 'Pending document', 'Discussion fixture', 'notes', 'https://example.invalid/discussion-pending', 'pending', 2, 20),
  (-1523, 'Other subject document', 'Other discussion fixture', 'notes', 'https://example.invalid/discussion-other', 'approved', null, 20);

create function pg_temp.discussion_user(p_user uuid, p_aal text default 'aal1')
returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

set local role authenticated;
do $$
declare
  input_row record;
  question uuid;
begin
  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000004');
  begin
    perform public.create_discussion_thread(-1521, null, null, null, 'question', 'Unnamed', 'Body');
    raise exception 'A nameless user posted';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000001');
  for input_row in select * from (values
    (-9999, null, null, null),        -- missing subject
    (-1521, -1521, null, null),       -- module ID instead of module number
    (-1522, 2, null, null),           -- subject has no modules
    (-1521, 3, -1521, 4),            -- document belongs to another module
    (-1521, 2, -1522, 4),            -- pending document
    (-1521, null, -1523, 4),         -- document belongs to another subject
    (-1521, 2, -1521, 21),           -- page past the end
    (-1521, 2, -1521, 0),            -- page numbers are one-based
    (-1521, 2, -1524, 1),            -- only PDFs have page links
    (-1521, 2, null, 1)              -- page needs a document
  ) as invalid_context(subject_id, module_number, document_id, page_number)
  loop
    begin
      perform public.create_discussion_thread(input_row.subject_id, input_row.module_number,
        input_row.document_id, input_row.page_number, 'question', 'Invalid anchor', 'Body');
      raise exception 'Invalid discussion anchor accepted %', input_row;
    exception when invalid_parameter_value then null;
    end;
  end loop;

  question := public.create_discussion_thread(-1521, null, -1521, 4, 'question', '  Document question  ', ' A question ');
  perform set_config('discussion_test.question', question::text, true);
  perform set_config('discussion_test.general', public.create_discussion_thread(
    -1522, null, null, null, 'discussion', 'General discussion', 'Subject-wide discussion'
  )::text, true);
  assert (select title = 'Document question' and body = 'A question' and author_name = 'Thread Author'
      and subject_id = -1521 and module_number = 2 and document_id = -1521 and page_number = 4
      and document_title = 'Discussion document' and document_slug = 'discussion-document'
      and document_category = 'notes' and reply_count = 0 and not can_moderate
    from public.discussion_thread_list where id = question);
end $$;
reset role;
select 'ok 1 - named users can post in valid subject, module, document and page scopes';

set local role authenticated;
do $$
declare
  question uuid := current_setting('discussion_test.question')::uuid;
  general_thread uuid := current_setting('discussion_test.general')::uuid;
  reply uuid;
  unrelated_reply uuid;
  original_activity timestamptz;
begin
  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000004');
  begin
    perform public.create_discussion_reply(question, 'Nameless reply');
    raise exception 'A nameless user replied';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000002');
  select last_activity_at into original_activity from public.discussion_thread_list where id = question;
  reply := public.create_discussion_reply(question, 'Likely answer');
  unrelated_reply := public.create_discussion_reply(general_thread, 'Other post');
  perform set_config('discussion_test.reply', reply::text, true);
  assert (select reply_count = 1 and last_activity_at >= original_activity from public.discussion_thread_list where id = question);
  assert (select author_name = 'Reply Author' from public.discussion_reply_list where id = reply);
  assert public.toggle_discussion_vote(question, null);
  assert public.toggle_discussion_vote(null, reply);
  assert not public.toggle_discussion_vote(null, reply);
  assert public.toggle_discussion_vote(null, reply);
  assert (select vote_count = 1 and has_voted from public.discussion_thread_list where id = question);
  assert (select vote_count = 1 and has_voted from public.discussion_reply_list where id = reply);
  begin
    perform public.set_discussion_answer(question, reply);
    raise exception 'A non-author accepted an answer';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.manage_discussion(question, null, 'edit', 'Impersonation', 'Edited title');
    raise exception 'A non-author edited a thread';
  exception when insufficient_privilege then null;
  end;
  perform public.manage_discussion(question, null, 'report', 'Check this thread', null);
  perform public.manage_discussion(question, null, 'report', 'Duplicate report', null);
  assert not exists (select from public.discussion_reports);

  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000001');
  assert (select vote_count = 1 and not has_voted from public.discussion_thread_list where id = question);
  begin
    perform public.set_discussion_answer(question, unrelated_reply);
    raise exception 'An answer from another thread was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.set_discussion_answer(general_thread, unrelated_reply);
    raise exception 'An answer was accepted on a discussion';
  exception when invalid_parameter_value then null;
  end;
  perform public.set_discussion_answer(question, reply);
  assert (select accepted_reply_id = reply from public.discussion_thread_list where id = question);
  perform public.set_discussion_answer(question, null);
  assert (select accepted_reply_id is null from public.discussion_thread_list where id = question);
  perform public.manage_discussion(question, null, 'edit', 'Edited question body', 'Edited question');
  assert (select title = 'Edited question' and body = 'Edited question body' from public.discussion_thread_list where id = question);
end $$;
reset role;
select 'ok 2 - replies, votes, edits, reports and accepting an in-thread answer are scoped to the caller';

set local role anon;
do $$
declare
  question uuid := current_setting('discussion_test.question')::uuid;
  reply uuid := current_setting('discussion_test.reply')::uuid;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  assert (select vote_count = 1 and not has_voted and not can_moderate from public.discussion_thread_list where id = question);
  assert (select vote_count = 1 and not has_voted from public.discussion_reply_list where id = reply);
  assert not has_table_privilege('public.discussion_threads', 'select');
  assert not has_table_privilege('public.discussion_replies', 'select');
  assert not has_table_privilege('public.discussion_votes', 'select');
  assert not has_table_privilege('public.discussion_reports', 'select');
  assert not has_function_privilege('public.create_discussion_reply(uuid,text)', 'execute');
end $$;
reset role;
select 'ok 3 - anonymous access exposes published content and counts';

set local role authenticated;
do $$
declare
  question uuid := current_setting('discussion_test.question')::uuid;
  reply uuid := current_setting('discussion_test.reply')::uuid;
  general_thread uuid := current_setting('discussion_test.general')::uuid;
begin
  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000003');
  assert not exists (select from public.discussion_reports);
  begin
    perform public.manage_discussion(question, null, 'pin', null, null);
    raise exception 'A moderator without MFA pinned a thread';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000003', 'aal2');
  assert (select count(*) = 1 and min(reason) = 'Check this thread' from public.discussion_reports where thread_id = question);
  assert (select can_moderate from public.discussion_thread_list where id = question);
  perform public.manage_discussion(question, null, 'pin', null, null);
  assert (select is_pinned from public.discussion_thread_list where id = question);
  perform public.manage_discussion(question, null, 'unpin', null, null);
  assert (select not is_pinned from public.discussion_thread_list where id = question);
  perform public.set_discussion_answer(question, reply);
  perform public.manage_discussion(null, reply, 'delete', null, null);
  assert (select accepted_reply_id is null and reply_count = 0 from public.discussion_thread_list where id = question);
  assert not exists (select from public.discussion_reply_list where id = reply);
  begin
    perform public.toggle_discussion_vote(null, reply);
    raise exception 'A deleted reply received a vote';
  exception when no_data_found then null;
  end;
  perform public.manage_discussion(general_thread, null, 'delete', null, null);
  assert not exists (select from public.discussion_thread_list where id = general_thread);
  assert not exists (select from public.discussion_reply_list where thread_id = general_thread);
  assert not has_table_privilege('public.discussion_threads', 'update');
end $$;
reset role;
select 'ok 4 - verified moderators can review reports, pin, accept answers and remove posts';

update public.documents set status = 'pending' where id = -1521;
set local role authenticated;
do $$
declare
  question uuid := current_setting('discussion_test.question')::uuid;
begin
  perform pg_temp.discussion_user('d1520000-0000-4000-8000-000000000001');
  assert not exists (select from public.discussion_thread_list where id = question);
  assert not exists (select from public.discussion_reply_list where thread_id = question);
  begin
    perform public.create_discussion_reply(question, 'Reply to unavailable material');
    raise exception 'A reply was added to a thread about unavailable material';
  exception when no_data_found then null;
  end;
end $$;
reset role;
select 'ok 5 - unapproved material hides its threads and prevents new activity';

delete from public.documents where id = -1521;
set local role authenticated;
do $$
declare
  question uuid := current_setting('discussion_test.question')::uuid;
begin
  assert (select subject_id = -1521 and module_number = 2 and document_id is null
      and page_number is null and title = 'Edited question' and vote_count = 1
    from public.discussion_thread_list where id = question);
  perform public.create_discussion_reply(question, 'Continuing after attachment removal');
end $$;
reset role;

delete from public.modules where subject_id = -1521 and module_number = 2;
do $$
begin
  assert (select subject_id = -1521 and module_number is null and reply_count = 1
    from public.discussion_thread_list where id = current_setting('discussion_test.question')::uuid);
end $$;
select 'ok 6 - document and module deletion preserve the conversation and detach removed catalog entries';

rollback;
