-- The revision is shared with admission and history. Provenance changes also
-- invalidate citations, even if concatenating pages produces identical text.
alter table public.documents
  add column extraction_pages jsonb check (jsonb_typeof(extraction_pages) = 'array'),
  add column extraction_partial boolean not null default false;

-- UPDATE OF distinguishes freshly supplied identical pages from a legacy
-- file-only write. The next BEFORE trigger always assigns the final UUID.
create function public.mark_extraction_write()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  new.ai_revision := null;
  return new;
end $$;
revoke all on function public.mark_extraction_write() from public,anon,authenticated;
create trigger mark_extraction_write before update of extraction_pages on public.documents
  for each row execute function public.mark_extraction_write();

create or replace function public.set_document_ai_revision()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  -- Browser roles can insert pending metadata. They cannot attest to file
  -- contents or supply evidence for publication on subsequent approval.
  if current_user in ('anon','authenticated') then
    if tg_op='INSERT' then
      new.content_text := null;
      new.extraction_pages := null;
      new.extraction_partial := false;
    elsif (new.content_text,new.extraction_pages,new.extraction_partial,new.file_url,new.file_sha256)
        is distinct from
          (old.content_text,old.extraction_pages,old.extraction_partial,old.file_url,old.file_sha256) then
      raise insufficient_privilege using message='Extraction requires the document service';
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.ai_revision := gen_random_uuid();
    return new;
  end if;
  if (new.file_url,new.file_sha256,new.content_text) is distinct from
     (old.file_url,old.file_sha256,old.content_text)
     and new.ai_revision is not null then
    -- A legacy writer may have supplied only flat text.
    new.extraction_pages := null;
    new.extraction_partial := false;
    if (new.file_url,new.file_sha256) is distinct from (old.file_url,old.file_sha256)
       and new.content_text is not distinct from old.content_text then
      new.content_text := null;
    end if;
  end if;
  if (new.file_url,new.file_sha256,new.content_text,new.extraction_pages,new.extraction_partial)
      is distinct from
     (old.file_url,old.file_sha256,old.content_text,old.extraction_pages,old.extraction_partial) then
    new.ai_revision := gen_random_uuid();
  else
    new.ai_revision := old.ai_revision;
  end if;
  return new;
end $$;

-- A generation doubles as a durable job. A partial unique index is the
-- document's active pointer. Lease tokens fence out stalled workers.
create table public.document_generations (
  id uuid primary key default gen_random_uuid(),
  document_id integer not null references public.documents on delete cascade,
  source_revision uuid not null,
  extraction_version integer not null,
  chunker_version integer not null,
  embedding_profile text,
  state text not null default 'queued' check
    (state in ('queued','building','active','retired','failed','empty')),
  coverage text check (coverage in ('partial','ready','empty')),
  attempts integer not null default 0,
  lease uuid,
  available_at timestamptz not null default now(),
  retired_at timestamptz,
  unique (document_id,id)
);
create unique index one_active_generation on public.document_generations(document_id)
  where state='active';
create unique index one_index_job on public.document_generations(document_id)
  where state in ('queued','building');
alter table public.document_generations enable row level security;
revoke all on public.document_generations from public,anon,authenticated;
grant select,insert,update,delete on public.document_generations to service_role;

alter table public.document_chunks
  drop constraint document_chunks_doc_idx_key,
  add column generation_id uuid,
  add column source_start integer,
  add column source_end integer,
  add column low_confidence boolean not null default false,
  add foreign key(document_id,generation_id)
    references public.document_generations(document_id,id) on delete cascade,
  add unique(generation_id,chunk_index),
  add check (generation_id is null or (
    chunk_index >= 0 and source_start is not null and source_start >= 0
    and source_end is not null and source_end = source_start + length(content)
    and content ~ '[^[:space:]]' and (page_number is null or page_number > 0)));

-- PR2 vector and lexical functions join chunks by source_revision. Only the
-- active build carries that value. Retired rows retain their revision via FK.
update public.document_chunks set source_revision=null where source_revision is not null;

create function public.schedule_document_index() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='UPDATE' and old.status is not distinct from new.status
     and old.ai_revision = new.ai_revision then return null; end if;
  update public.document_generations set state='retired', retired_at=now(),lease=null
    where document_id=new.id and state <> 'retired';
  update public.document_chunks set source_revision=null
    where document_id=new.id and source_revision is not null;
  if new.status='approved' then
    insert into public.document_generations(document_id,source_revision,extraction_version,chunker_version)
    values(new.id,new.ai_revision,case when new.extraction_pages is null then 0 else 1 end,1);
  end if;
  return null;
end $$;
revoke all on function public.schedule_document_index() from public,anon,authenticated,service_role;
create trigger schedule_index after insert or update on public.documents
  for each row execute function public.schedule_document_index();

-- One snapshot covers authorization, the active pointer and all evidence.
create function public.search_index(p_document_id integer,p_query text,p_overview boolean)
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
  with scope as (
    select d.id,d.ai_revision,d.content_text,g.id as generation_id
    from public.documents d left join public.document_generations g
      on g.document_id=d.id and g.source_revision=d.ai_revision and g.state='active'
    where d.id=p_document_id and d.status='approved'
  ), query as (
    select case when left(p_query,1)='|' then
      websearch_to_tsquery('english',replace(substr(left(p_query,1024),2),' ',' OR '))
      else plainto_tsquery('english',left(p_query,1024)) end as terms
  ), ranked as (
    select c.id,c.document_id,c.generation_id,c.chunk_index,c.page_number,
           c.heading,c.content,c.source_start,c.source_end,c.low_confidence,
           case when p_overview then 0 else ts_rank_cd(c.tsv,q.terms) end as score,
           case when p_overview then row_number() over
             (partition by c.page_number,c.heading order by c.chunk_index,c.id) else 0 end as position
    from scope s join public.document_chunks c on c.document_id=s.id
      and c.generation_id=s.generation_id and c.source_revision=s.ai_revision
    cross join query q where p_overview or c.tsv @@ q.terms
    order by score desc,position,chunk_index,id limit 30
  )
  select coalesce((select jsonb_build_object(
    'state', case when generation_id is not null then 'ready'
                  when content_text ~ '[^[:space:]]' then 'unindexed' else 'pending' end,
    'source_revision',ai_revision,'generation_id',generation_id,
    'content_text',case when generation_id is null then left(content_text,200000) end,
    'candidates',coalesce((select jsonb_agg(r order by score desc,position,chunk_index,id)
                           from ranked r),'[]'::jsonb))
    from scope), '{"state":"unavailable"}'::jsonb)
$$;
revoke all on function public.search_index(integer,text,boolean) from public,anon,authenticated;
grant execute on function public.search_index(integer,text,boolean) to service_role;
