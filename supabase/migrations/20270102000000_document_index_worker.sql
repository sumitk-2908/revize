-- Provision one target explicitly after verifying the database. The worker
-- cannot register a target or switch environments.
create table public.document_index_worker_state (
  worker_name text primary key check (worker_name = 'document-index'),
  target text not null check (target in ('staging', 'production')),
  r2_origin text not null check (r2_origin ~ '^https://[a-z0-9.-]+$'),
  ocr_cursor integer,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_success_at timestamptz,
  processed_count integer not null default 0,
  failed_count integer not null default 0,
  last_error_code text
);

create table public.document_ocr_attempts (
  document_id integer primary key references public.documents(id) on delete cascade,
  source_revision uuid not null,
  attempts integer not null,
  outcome text not null check (outcome in ('running','failed','unsupported'))
);

alter table public.document_index_worker_state enable row level security;
alter table public.document_ocr_attempts enable row level security;
revoke all on public.document_index_worker_state, public.document_ocr_attempts
  from public, anon, authenticated, service_role;
grant select, update (ocr_cursor, last_started_at, last_finished_at, last_success_at,
  processed_count, failed_count, last_error_code)
  on public.document_index_worker_state to service_role;
grant select, insert, update, delete on public.document_ocr_attempts to service_role;

-- A separate environment-specific login inherits only these worker grants.
create role revize_index_worker nologin;
grant usage on schema public to revize_index_worker;
grant select (id,status,file_url,file_sha256,ai_revision,content_text,extraction_pages,extraction_partial),
  update (content_text,extraction_pages,extraction_partial)
  on public.documents to revize_index_worker;
create policy index_read on public.documents for select to revize_index_worker
  using (status='approved');
create policy index_extract on public.documents for update to revize_index_worker
  using (status='approved') with check (status='approved');
grant select, insert, update on public.document_chunks, public.document_generations
  to revize_index_worker;
grant select, update (ocr_cursor, last_started_at, last_finished_at, last_success_at,
  processed_count, failed_count, last_error_code)
  on public.document_index_worker_state to revize_index_worker;
grant select, insert, update, delete on public.document_ocr_attempts to revize_index_worker;
create policy index_chunks on public.document_chunks to revize_index_worker using (true);
create policy index_generations on public.document_generations to revize_index_worker using (true);
create policy index_state on public.document_index_worker_state to revize_index_worker using (true);
create policy index_attempts on public.document_ocr_attempts to revize_index_worker using (true);
-- Existing PUBLIC document policies reference these columns. The worker
-- has no reason to see identities, even when a session sets JWT claims.
grant select (user_id,role) on public.user_roles to revize_index_worker;
grant select (user_id) on public.admins to revize_index_worker;
create policy index_no_roles on public.user_roles as restrictive
  for select to revize_index_worker using (false);
create policy index_no_admins on public.admins as restrictive
  for select to revize_index_worker using (false);
create policy index_only_approved on public.documents as restrictive
  to revize_index_worker using (status='approved') with check (status='approved');
