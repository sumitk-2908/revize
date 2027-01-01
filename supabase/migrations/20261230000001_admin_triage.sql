-- Legacy suggestions have no verifiable provenance. Keep them hidden until rerun.
alter table public.document_ai_triage
  drop constraint document_ai_triage_suggested_module_check,
  add constraint triage_positive_module check (suggested_module > 0),
  add column request_id uuid,
  add column source_revision uuid,
  add column source_metadata jsonb,
  add column sampled boolean not null default false;

-- Lock the source through the upsert so a concurrent replacement either
-- invalidates this result or causes the write to fail.
create function public.check_triage_source() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare
  subject_key integer;
begin
  perform 1 from public.documents d
    where d.id = new.document_id and d.status in ('pending', 'approved')
      and d.ai_revision = new.source_revision
      and jsonb_build_object('title', d.title, 'category', d.category,
          'subject', d.subject, 'module_id', d.module_id) = new.source_metadata
    for share;
  if not found then
    raise exception 'Stale triage source' using errcode = '40001';
  end if;
  if new.suggested_subject is not null then
    select s.id into subject_key from public.subjects s
      where s.name = new.suggested_subject
        and (new.suggested_module is null or s.is_non_module is not true)
      for share;
    if not found then
      raise exception 'Invalid subject' using errcode = '40001';
    end if;
    if new.suggested_module is not null then
      perform 1 from public.modules m where m.subject_id = subject_key
        and m.module_number = new.suggested_module for share;
      if not found then
        raise exception 'Invalid module' using errcode = '40001';
      end if;
    end if;
  elsif new.suggested_module is not null then
    raise exception 'A module requires a subject' using errcode = '40001';
  end if;
  return new;
end $$;
revoke all on function public.check_triage_source() from public, anon, authenticated;
create trigger check_triage_source before insert or update on public.document_ai_triage
  for each row execute function public.check_triage_source();

create function public.invalidate_document_triage() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  delete from public.document_ai_triage where document_id = new.id;
  return null;
end $$;
revoke all on function public.invalidate_document_triage() from public, anon, authenticated;
create trigger invalidate_document_triage after update on public.documents
  for each row when (
    (old.ai_revision, old.title, old.category, old.subject, old.module_id)
    is distinct from (new.ai_revision, new.title, new.category, new.subject, new.module_id)
    or new.status is null or new.status not in ('pending','approved')
  ) execute function public.invalidate_document_triage();

-- AFTER runs once for an upsert. Settle in the same transaction, and reject
-- late replies from cancelled, expired or superseded requests.
create function public.settle_triage_request() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  update public.ai_requests r set state = 'success', reserved_tokens = 0,
    latency_ms = round(extract(epoch from clock_timestamp() - r.created_at) * 1000)
    where r.id = new.request_id and r.feature = 'triage' and r.allowance = 'admin'
      and r.document_id = new.document_id and r.source_revision = new.source_revision
      and r.state = 'dispatched' and r.expires_at > clock_timestamp()
      and not exists (select 1 from public.ai_requests newer
        where newer.id = old.request_id and newer.created_at > r.created_at);
  if not found then
    raise exception 'Inactive triage request' using errcode = '40001';
  end if;
  return null;
end $$;
revoke all on function public.settle_triage_request() from public, anon, authenticated;
create trigger settle_triage_request after insert or update on public.document_ai_triage
  for each row execute function public.settle_triage_request();
