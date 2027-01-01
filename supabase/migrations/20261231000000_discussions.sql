create table public.discussion_threads (
  id uuid primary key default gen_random_uuid(),
  subject_id integer not null references public.subjects(id) on delete cascade,
  module_number integer check (module_number > 0),
  document_id integer references public.documents(id) on delete set null,
  page_number integer check (page_number is null or (page_number > 0 and document_id is not null)),
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null check (author_name ~ '[^[:space:]]'),
  post_type text not null check (post_type in ('question', 'discussion')),
  title text not null check (char_length(title) <= 160 and title ~ '[^[:space:]]'),
  body text not null check (char_length(body) <= 10000 and body ~ '[^[:space:]]'),
  accepted_reply_id uuid check (accepted_reply_id is null or post_type = 'question'),
  is_pinned boolean not null default false,
  last_activity_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (subject_id, module_number) references public.modules(subject_id, module_number)
    on delete set null (module_number)
);

-- Keep conversations when the catalog removes their PDF attachment.
create function public.clear_discussion_page()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.page_number := null;
  return new;
end;
$$;

create trigger discussion_threads_clear_detached_page
before update of document_id on public.discussion_threads
for each row when (old.document_id is not null and new.document_id is null)
execute function public.clear_discussion_page();

revoke all on function public.clear_discussion_page() from public, anon, authenticated;

create table public.discussion_replies (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.discussion_threads(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null check (author_name ~ '[^[:space:]]'),
  body text not null check (char_length(body) <= 5000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (thread_id, id)
);

alter table public.discussion_threads add constraint discussion_threads_accepted_reply_fkey
  foreign key (id, accepted_reply_id) references public.discussion_replies(thread_id, id)
  on delete set null (accepted_reply_id);

create table public.discussion_votes (
  thread_id uuid references public.discussion_threads(id) on delete cascade,
  reply_id uuid references public.discussion_replies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  check (num_nonnulls(thread_id, reply_id) = 1),
  unique (thread_id, user_id),
  unique (reply_id, user_id)
);

create table public.discussion_reports (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid references public.discussion_threads(id) on delete cascade,
  reply_id uuid references public.discussion_replies(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (char_length(reason) <= 1000 and reason ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  check (num_nonnulls(thread_id, reply_id) = 1),
  unique (thread_id, reporter_id),
  unique (reply_id, reporter_id)
);

create index discussion_threads_subject_activity_idx
  on public.discussion_threads (subject_id, is_pinned desc, last_activity_at desc, id) where deleted_at is null;
create index discussion_threads_subject_module_idx on public.discussion_threads (subject_id, module_number);
create index discussion_threads_document_idx on public.discussion_threads (document_id, page_number);
create index discussion_threads_author_idx on public.discussion_threads (author_id);
create index discussion_replies_thread_created_idx
  on public.discussion_replies (thread_id, created_at, id) where deleted_at is null;
create index discussion_replies_author_idx on public.discussion_replies (author_id);
create index discussion_votes_user_idx on public.discussion_votes (user_id);
create index discussion_reports_reporter_idx on public.discussion_reports (reporter_id);

alter table public.discussion_threads enable row level security;
alter table public.discussion_replies enable row level security;
alter table public.discussion_votes enable row level security;
alter table public.discussion_reports enable row level security;

revoke all on public.discussion_threads, public.discussion_replies, public.discussion_votes,
  public.discussion_reports from public, anon, authenticated;

-- Apply the same admin membership and MFA requirements as document moderation.
create function public.is_discussion_moderator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt()->>'aal' = 'aal2', false)
    and exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;

revoke all on function public.is_discussion_moderator() from public, anon, authenticated;
grant execute on function public.is_discussion_moderator() to anon, authenticated;

grant select on public.discussion_reports to authenticated;
create policy "MFA-verified admins can read discussion reports"
  on public.discussion_reports for select to authenticated
  using ((select public.is_discussion_moderator()));

-- The views expose aggregate votes and published names without granting access to
-- individual votes, deleted posts, or the rest of a user's profile.
create view public.discussion_thread_list with (security_barrier = true) as
select t.id, t.subject_id, t.module_number, t.document_id, t.page_number, t.author_id,
       t.author_name, t.post_type, t.title, t.body, t.accepted_reply_id, t.is_pinned,
       t.last_activity_at, t.created_at, d.title as document_title, d.slug as document_slug,
       d.category as document_category,
       (select public.is_discussion_moderator()) as can_moderate,
       (select count(*) from public.discussion_replies r
         where r.thread_id = t.id and r.deleted_at is null) as reply_count,
       (select count(*) from public.discussion_votes v where v.thread_id = t.id) as vote_count,
       exists (select 1 from public.discussion_votes v
         where v.thread_id = t.id and v.user_id = (select auth.uid())) as has_voted
from public.discussion_threads t
left join public.documents d on d.id = t.document_id and d.status = 'approved'
where t.deleted_at is null and (t.document_id is null or d.id is not null);

create view public.discussion_reply_list with (security_barrier = true) as
select r.id, r.thread_id, r.author_id, r.author_name, r.body, r.created_at,
       (select count(*) from public.discussion_votes v where v.reply_id = r.id) as vote_count,
       exists (select 1 from public.discussion_votes v
         where v.reply_id = r.id and v.user_id = (select auth.uid())) as has_voted
from public.discussion_replies r
join public.discussion_threads t on t.id = r.thread_id
left join public.documents d on d.id = t.document_id and d.status = 'approved'
where r.deleted_at is null and t.deleted_at is null and (t.document_id is null or d.id is not null);

revoke all on public.discussion_thread_list, public.discussion_reply_list from public, anon, authenticated;
grant select on public.discussion_thread_list, public.discussion_reply_list to anon, authenticated;

create function public.discussion_author_name()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  author_name text;
begin
  select btrim(p.full_name) into author_name
  from public.profiles p where p.id = (select auth.uid());

  if author_name is null or author_name !~ '[^[:space:]]' then
    raise exception 'Set your display name before posting.' using errcode = '42501';
  end if;

  return author_name;
end;
$$;

create function public.create_discussion_thread(
  p_subject_id integer, p_module_number integer, p_document_id integer, p_page_number integer,
  p_post_type text, p_title text, p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  thread_id uuid;
  subject_name text;
  subject_is_non_module boolean;
  context_module integer := p_module_number;
  document_module integer;
  document_page_count integer;
  document_url text;
  author_name text := public.discussion_author_name();
begin
  select s.name, coalesce(s.is_non_module, false) into subject_name, subject_is_non_module
  from public.subjects s where s.id = p_subject_id for share;

  if not found then
    raise exception 'Choose a valid subject.' using errcode = '22023';
  end if;

  if p_document_id is not null then
    select d.module_id, d.page_count, d.file_url into document_module, document_page_count, document_url
    from public.documents d
    where d.id = p_document_id and d.subject = subject_name and d.status = 'approved'
    for share;

    if not found or (p_module_number is not null and p_module_number is distinct from document_module) then
      raise exception 'Choose an approved document from this subject and module.' using errcode = '22023';
    end if;
    context_module := document_module;
  end if;

  if context_module is not null and (subject_is_non_module or context_module <= 0 or not exists (
    select 1 from public.modules m where m.subject_id = p_subject_id
      and m.module_number = context_module
  )) then
    raise exception 'Choose a valid module from this subject.' using errcode = '22023';
  end if;

  if p_page_number is not null and (
    p_document_id is null or p_page_number < 1 or document_url !~* '[.]pdf([?#]|$)'
      or (document_page_count is not null and p_page_number > document_page_count)
  ) then
    raise exception 'Choose a valid page from this document.' using errcode = '22023';
  end if;

  insert into public.discussion_threads (
    subject_id, module_number, document_id, page_number, author_id, author_name, post_type, title, body
  ) values (
    p_subject_id, context_module, p_document_id, p_page_number, auth.uid(), author_name,
    p_post_type, btrim(p_title), btrim(p_body)
  ) returning id into thread_id;
  return thread_id;
end;
$$;

-- Lock the parent first so replies, votes, deletions, and answer changes agree
-- about target visibility even when multiple writes arrive together.
create function public.lock_discussion_target(p_thread_id uuid, p_reply_id uuid)
returns public.discussion_threads
language plpgsql
set search_path = ''
as $$
declare
  thread public.discussion_threads;
begin
  if num_nonnulls(p_thread_id, p_reply_id) <> 1 then
    raise exception 'Choose one thread or reply.' using errcode = '22023';
  end if;

  select t.* into thread from public.discussion_threads t
  where t.id = coalesce(p_thread_id, (select r.thread_id from public.discussion_replies r where r.id = p_reply_id))
    and t.deleted_at is null
    and (t.document_id is null or exists (
      select 1 from public.documents d where d.id = t.document_id and d.status = 'approved'
    ))
  for update of t;

  if not found or (p_reply_id is not null and not exists (
    select 1 from public.discussion_replies r where r.id = p_reply_id and r.deleted_at is null
  )) then
    raise exception 'Discussion post is unavailable.' using errcode = 'P0002';
  end if;

  return thread;
end;
$$;

create function public.create_discussion_reply(p_thread_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  reply_id uuid;
  author_name text := public.discussion_author_name();
begin
  perform public.lock_discussion_target(p_thread_id, null);

  insert into public.discussion_replies (thread_id, author_id, author_name, body)
  values (p_thread_id, auth.uid(), author_name, btrim(p_body))
  returning id into reply_id;

  update public.discussion_threads set last_activity_at = clock_timestamp() where id = p_thread_id;
  return reply_id;
end;
$$;

create function public.set_discussion_answer(p_thread_id uuid, p_reply_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  thread public.discussion_threads := public.lock_discussion_target(p_thread_id, null);
begin
  if thread.author_id is distinct from auth.uid() and not public.is_discussion_moderator() then
    raise exception 'Only the question author or a moderator can set the answer.' using errcode = '42501';
  end if;
  if thread.post_type <> 'question' then
    raise exception 'Only questions can have an accepted answer.' using errcode = '22023';
  end if;
  if p_reply_id is not null and not exists (
    select 1 from public.discussion_replies where id = p_reply_id
      and thread_id = p_thread_id and deleted_at is null
  ) then
    raise exception 'Choose a reply from this question.' using errcode = '22023';
  end if;

  update public.discussion_threads set accepted_reply_id = p_reply_id, last_activity_at = clock_timestamp()
  where id = p_thread_id and accepted_reply_id is distinct from p_reply_id;
end;
$$;

create function public.toggle_discussion_vote(p_thread_id uuid, p_reply_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  voter_id uuid := auth.uid();
begin
  if voter_id is null then
    raise exception 'Sign in to vote.' using errcode = '42501';
  end if;
  perform public.lock_discussion_target(p_thread_id, p_reply_id);

  delete from public.discussion_votes v where v.user_id = voter_id
    and (v.thread_id = p_thread_id or v.reply_id = p_reply_id);
  if found then
    return false;
  end if;

  insert into public.discussion_votes (thread_id, reply_id, user_id)
  values (p_thread_id, p_reply_id, voter_id);
  return true;
end;
$$;

create function public.manage_discussion(
  p_thread_id uuid, p_reply_id uuid, p_action text, p_body text, p_title text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  thread public.discussion_threads;
  post_author_id uuid;
  is_moderator boolean := public.is_discussion_moderator();
begin
  if actor_id is null then
    raise exception 'Sign in to manage discussion posts.' using errcode = '42501';
  end if;
  thread := public.lock_discussion_target(p_thread_id, p_reply_id);
  if p_reply_id is null then
    post_author_id := thread.author_id;
  else
    select r.author_id into post_author_id from public.discussion_replies r where r.id = p_reply_id;
  end if;

  case p_action
    when 'edit' then
      if actor_id is distinct from post_author_id then
        raise exception 'Only the author can edit this post.' using errcode = '42501';
      end if;
      if p_reply_id is null then
        update public.discussion_threads set title = btrim(p_title), body = btrim(p_body) where id = thread.id;
      else
        update public.discussion_replies set body = btrim(p_body) where id = p_reply_id;
      end if;
    when 'delete' then
      if actor_id is distinct from post_author_id and not is_moderator then
        raise exception 'Only the author or a moderator can remove this post.' using errcode = '42501';
      end if;
      if p_reply_id is null then
        update public.discussion_threads set deleted_at = clock_timestamp() where id = thread.id;
      else
        update public.discussion_replies set deleted_at = clock_timestamp() where id = p_reply_id;
        update public.discussion_threads set accepted_reply_id = null
        where id = thread.id and accepted_reply_id = p_reply_id;
      end if;
    when 'pin', 'unpin' then
      if not is_moderator then
        raise exception 'Only a moderator can pin or unpin a thread.' using errcode = '42501';
      end if;
      if p_reply_id is not null then
        raise exception 'Choose a thread to pin or unpin.' using errcode = '22023';
      end if;
      update public.discussion_threads set is_pinned = (p_action = 'pin') where id = thread.id;
    when 'report' then
      if actor_id = post_author_id then
        raise exception 'Choose a post by another user to report.' using errcode = '22023';
      end if;
      insert into public.discussion_reports (thread_id, reply_id, reporter_id, reason)
      values (p_thread_id, p_reply_id, actor_id, btrim(p_body)) on conflict do nothing;
    else
      raise exception 'Unknown discussion action.' using errcode = '22023';
  end case;
end;
$$;

revoke all on function public.discussion_author_name(), public.lock_discussion_target(uuid, uuid),
  public.create_discussion_thread(integer, integer, integer, integer, text, text, text),
  public.create_discussion_reply(uuid, text), public.set_discussion_answer(uuid, uuid),
  public.toggle_discussion_vote(uuid, uuid), public.manage_discussion(uuid, uuid, text, text, text)
  from public, anon, authenticated;

grant execute on function public.create_discussion_thread(integer, integer, integer, integer, text, text, text),
  public.create_discussion_reply(uuid, text), public.set_discussion_answer(uuid, uuid),
  public.toggle_discussion_vote(uuid, uuid), public.manage_discussion(uuid, uuid, text, text, text)
  to authenticated;
