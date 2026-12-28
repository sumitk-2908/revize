create table public.ai_tutor_practice_sets (
  id uuid primary key,
  actor_id uuid not null references auth.users(id) on delete cascade,
  document_id integer not null references public.documents(id) on delete cascade,
  source_revision uuid not null,
  expires_at timestamptz not null,
  items jsonb not null check (
    case when jsonb_typeof(items) = 'array' then jsonb_array_length(items) <= 3 else false end
  )
);
create index ai_tutor_practice_sets_actor_id_idx on public.ai_tutor_practice_sets (actor_id);
create index ai_tutor_practice_sets_document_id_idx on public.ai_tutor_practice_sets (document_id);
create index ai_tutor_practice_sets_expires_at_idx on public.ai_tutor_practice_sets (expires_at);
alter table public.ai_tutor_practice_sets enable row level security;
revoke all on public.ai_tutor_practice_sets from public, anon, authenticated, service_role;
grant select, insert, delete on public.ai_tutor_practice_sets to service_role;

create function public.ai_tutor_practice(
  p_actor uuid, p_document_id integer, p_revision uuid, p_id uuid, p_items jsonb default null
)
returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  stored_items jsonb;
  item jsonb;
begin
  if current_user <> 'service_role' then raise insufficient_privilege; end if;
  if p_actor is null or p_document_id is null or p_revision is null or p_id is null then
    return '{"error":"missing"}';
  end if;

  if p_items is null then
    select s.items into stored_items
    from public.ai_tutor_practice_sets s
    join public.documents d on d.id = s.document_id and d.ai_revision = s.source_revision
    where s.id = p_id and s.actor_id = p_actor and s.document_id = p_document_id
      and s.source_revision = p_revision and d.status = 'approved'
      and s.expires_at > clock_timestamp();
    if not found then return '{"error":"missing"}'; end if;
    return jsonb_build_object('items', stored_items);
  end if;

  -- Keep the approval and revision check valid through insertion.
  perform 1 from public.documents d
  where d.id = p_document_id and d.status = 'approved' and d.ai_revision = p_revision
  for share;
  if not found then return '{"error":"missing"}'; end if;

  if jsonb_typeof(p_items) <> 'array' then
    raise invalid_parameter_value using message = 'Invalid practice items';
  end if;
  if jsonb_array_length(p_items) > 3 then
    raise invalid_parameter_value using message = 'Invalid practice items';
  end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item->'prompt') is distinct from 'string'
      or jsonb_typeof(item->'rubric_points') is distinct from 'array' then
      raise invalid_parameter_value using message = 'Invalid practice item';
    end if;
    if item - 'prompt' - 'rubric_points' <> '{}'::jsonb
      or jsonb_array_length(item->'rubric_points') = 0
      or exists (
        select 1 from jsonb_array_elements(item->'rubric_points') r(point)
        where jsonb_typeof(r.point) <> 'string'
      ) then
      raise invalid_parameter_value using message = 'Invalid practice item';
    end if;
  end loop;

  delete from public.ai_tutor_practice_sets where expires_at <= statement_timestamp();
  insert into public.ai_tutor_practice_sets (id, actor_id, document_id, source_revision, expires_at, items)
  values (p_id, p_actor, p_document_id, p_revision, clock_timestamp() + interval '30 minutes', p_items)
  on conflict (id) do nothing;
  if not found then return '{"error":"missing"}'; end if;
  return '{"ok":true}';
end $$;
revoke all on function public.ai_tutor_practice(uuid, integer, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_tutor_practice(uuid, integer, uuid, uuid, jsonb) to service_role;
