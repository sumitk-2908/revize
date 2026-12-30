begin;
set local plpgsql.check_asserts = on;
select '1..1';
do $$
declare
  rev uuid;
  req uuid := gen_random_uuid();
  next_req uuid := gen_random_uuid();
  refresh_req uuid := gen_random_uuid();
  meta jsonb := '{"title":"Test","subject":"Triage fixture","module_id":null,"category":"notes"}';
begin
  assert not has_table_privilege('anon','public.document_ai_triage','select');
  assert not has_table_privilege('authenticated','public.document_ai_triage','insert,select,update,delete');
  insert into public.subjects(id,name,slug,is_non_module) values
    (-701,'Triage fixture','triage-fixture',false),(-702,'No modules','triage-none',true);
  insert into public.modules(id,subject_id,module_number) values (-701,-701,14),(-702,-702,14);
  insert into public.documents(id,title,subject,category,file_url,status,content_text)
    values (-701,'Test','Triage fixture','notes','https://example.invalid/pr7','pending','Example')
    returning ai_revision into rev;
  assert not exists(select from public.document_generations where document_id=-701);
  insert into public.ai_requests(id,actor_id,client_request_id,feature,allowance,document_id,
    source_revision,fingerprint,day_start,month_start,reserved_tokens,state,expires_at)
    select id,gen_random_uuid(),gen_random_uuid(),'triage','admin',-701,rev,'test',current_date,
      current_date,0,'dispatched',now()+interval '3 minutes' from unnest(array[req,next_req,refresh_req]) id;
  insert into public.document_ai_triage(request_id,document_id,source_revision,source_metadata,suggested_subject,suggested_module)
    values (req,-701,rev,meta,'Triage fixture',14);
  assert (select state='success' from public.ai_requests where id=req);
  begin
    update public.document_ai_triage set suggested_tags=array['replayed'] where document_id=-701;
    raise exception 'Accepted completed request';
  exception when serialization_failure then null;
  end;
  begin
    update public.document_ai_triage set suggested_module=1 where document_id=-701;
    raise exception 'Accepted unknown module';
  exception when serialization_failure then null;
  end;
  begin
    update public.document_ai_triage set suggested_subject='No modules' where document_id=-701;
    raise exception 'Accepted module on non-module subject';
  exception when serialization_failure then null;
  end;
  insert into public.document_ai_triage(request_id,document_id,source_revision,source_metadata,suggested_subject,suggested_module)
    values (refresh_req,-701,rev,meta,'Triage fixture',14)
    on conflict (document_id) do update set request_id=excluded.request_id;
  assert (select state='success' from public.ai_requests where id=refresh_req);
  update public.ai_requests set created_at=now()-interval '1 minute' where id=next_req;
  begin
    update public.document_ai_triage set request_id=next_req where document_id=-701;
    raise exception 'Accepted an older result';
  exception when serialization_failure then null;
  end;
  update public.documents set status='approved' where id=-701;
  assert exists(select from public.document_generations where document_id=-701 and state='queued');
  assert exists(select from public.document_ai_triage where document_id=-701);
  update public.documents set title='Changed' where id=-701;
  assert not exists(select from public.document_ai_triage where document_id=-701);
  begin
    insert into public.document_ai_triage(request_id,document_id,source_revision,source_metadata) values (next_req,-701,rev,meta);
    raise exception 'Accepted obsolete metadata';
  exception when serialization_failure then null;
  end;
  meta := meta || '{"title":"Changed"}'::jsonb;
  insert into public.document_ai_triage(request_id,document_id,source_revision,source_metadata) values (next_req,-701,rev,meta);
  update public.documents set content_text='New extraction' where id=-701;
  assert not exists(select from public.document_ai_triage where document_id=-701);
  begin
    insert into public.document_ai_triage(request_id,document_id,source_revision,source_metadata) values (next_req,-701,rev,meta);
    raise exception 'Accepted obsolete revision';
  exception when serialization_failure then null;
  end;
end $$;
select 'ok 1 - private, catalog-validated, revision-bound triage with approved-only indexing';
rollback;
