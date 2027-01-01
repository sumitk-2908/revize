-- PR 6: Global query-embedding admission with separate search allowance and
-- USD cap, plus bug-fixed hybrid document search RPC (lexical-safe when pgvector
-- is not installed).

-- ---------------------------------------------------------------------------
-- 1. Separate search allowance and independent embedding USD ceiling
-- ---------------------------------------------------------------------------
ALTER TABLE public.ai_requests
    DROP CONSTRAINT IF EXISTS ai_requests_allowance_check,
    ADD CONSTRAINT ai_requests_allowance_check
        CHECK (allowance IN ('admin', 'student', 'index', 'search'));

-- Allow global search reservations to coexist with an active chat/tutor stream.
DROP INDEX IF EXISTS public.ai_one_actor;
CREATE UNIQUE INDEX ai_one_actor
    ON public.ai_requests (actor_id)
    WHERE state IN ('reserved', 'dispatched') AND allowance <> 'search';

CREATE OR REPLACE FUNCTION public.ai_transition(p_op text, p_data jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
SET timezone = 'UTC'
AS $$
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
  usd_cap numeric := 0;
  is_embedding boolean := false;
  retry timestamptz;
  used bigint;
  result_state text := p_data->>'state';
begin
  if current_user <> 'service_role' then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(624021, 1);
  t := clock_timestamp();
  d := t::date;
  m := date_trunc('month', t)::date;

  update ai_requests set reserved_tokens = 0, state = 'interrupted'
    where state in ('reserved', 'dispatched') and expires_at <= t;
  if p_op = 'reconcile' then return '{"ok":true}'; end if;

  if p_op = 'reserve' then
    select * into r from ai_requests where actor_id = actor and client_request_id = client_id;
    if found then
      if r.fingerprint is distinct from p_data->>'fingerprint' then return '{"error":"conflict"}'; end if;
      return jsonb_build_object('id', r.id, 'state', r.state, 'draft_id', r.draft_id, 'reset_at', r.reset_at, 'repeat', true);
    end if;
    bucket := case
      when f in ('summary', 'flashcards', 'quiz', 'triage') then 'admin'
      when f in ('indexing', 'embeddings') then 'index'
      when f in ('rag_chat', 'tutor_explain', 'tutor_practice', 'tutor_grade') then 'student'
      when f = 'query_embedding' then 'search'
    end;
    if bucket is null or actor is null then raise exception 'Invalid action'; end if;
    if f = 'query_embedding' then
      if doc is not null or rev is not null or sess is not null then
        raise exception 'Invalid action';
      end if;
    else
      if doc is null or rev is null then raise exception 'Invalid action'; end if;
      if not exists (
        select 1 from documents where id = doc and ai_revision = rev
          and (bucket = 'admin' or status = 'approved')
      ) or (
        sess is not null and not exists (
          select 1 from ai_chat_sessions
          where id = sess and user_id = actor and document_id = doc and source_revision = rev
        )
      ) then
        return '{"error":"conflict"}';
      end if;
    end if;

    if bucket = 'search' then
      select min(created_at) + interval '1 minute' into retry from ai_requests
        where actor_id = actor and allowance = 'search' and created_at > t - interval '1 minute'
          and (reserved_tokens > 0 or charged_tokens > 0 or exists (
            select 1 from ai_dispatches where request_id = ai_requests.id
          ))
        having count(*) >= coalesce((lim->>'search_rpm')::int, 10);
    else
      select max(expires_at) into retry from ai_requests
        where ((actor_id = actor and allowance <> 'search') or session_id = sess)
          and state in ('reserved', 'dispatched');
      if retry is null and bucket = 'student' then
        select min(created_at) + interval '1 minute' into retry from ai_requests
          where actor_id = actor and allowance = bucket and created_at > t - interval '1 minute'
            and (charged_tokens > 0 or exists (
              select 1 from ai_dispatches where request_id = ai_requests.id
            ))
          having count(*) >= 5;
      end if;
    end if;

    if retry is null and (
      select count(*) from ai_requests
      where actor_id = actor and day_start = d and allowance = bucket
        and (reserved_tokens > 0 or exists (
          select 1 from ai_dispatches where request_id = ai_requests.id
        ))
    ) >= coalesce((lim->>bucket)::int, 0) then
      retry := d + 1;
    end if;
  else
    select * into strict r from ai_requests where id = (p_data->>'id')::uuid for update;
    if p_op = 'account' then
      select * into strict a from ai_dispatches where request_id = r.id and attempt_number = n for update;
      if not a.accounted and amount is not null and amount >= 0 then
        update ai_dispatches set tokens = amount, accounted = true where request_id = r.id and attempt_number = n;
        update ai_requests set charged_tokens = charged_tokens + amount - a.tokens where id = r.id;
      end if;
      return '{"ok":true}';
    end if;
    if r.state not in ('reserved', 'dispatched') then return jsonb_build_object('state', r.state); end if;
    if p_op = 'finish' then
      if result_state not in ('success', 'error', 'cancelled', 'interrupted', 'rate_limited') then
        raise exception 'Invalid outcome';
      end if;
      update ai_requests set state = result_state, reserved_tokens = 0,
        latency_ms = (p_data->>'latency_ms')::integer,
        first_token_ms = (p_data->>'first_token_ms')::integer,
        draft_id = (p_data->>'draft_id')::uuid,
        reset_at = (p_data->>'reset_at')::timestamptz
      where id = r.id;
      return jsonb_build_object('state', result_state);
    end if;

    -- Global query embeddings do not bind to a single document revision.
    if r.feature <> 'query_embedding' then
      perform 1 from documents where id = r.document_id and ai_revision = r.source_revision
        and (r.allowance = 'admin' or status = 'approved') for share;
      if not found or (r.session_id is not null and not exists (
        select 1 from ai_chat_sessions where id = r.session_id and user_id = r.actor_id
          and document_id = r.document_id and source_revision = r.source_revision
      )) then
        return '{"error":"conflict"}';
      end if;
    end if;

    if p_op = 'save' then
      if r.state <> 'dispatched' or r.feature not in ('summary', 'quiz', 'flashcards') then
        return '{"error":"conflict"}';
      end if;
      for i in 1..2 loop
        begin
          insert into document_ai_content(document_id, kind, version, payload, status, source, model, created_by)
          select r.document_id, r.feature, coalesce(max(version), 0) + 1, p_data->'draft', 'draft',
                 'generated', p_data->>'model', r.actor_id
          from document_ai_content where document_id = r.document_id and kind = r.feature
          returning * into draft;
          exit;
        exception when unique_violation then
          if i = 2 then return '{"error":"conflict"}'; end if;
        end;
      end loop;
      update ai_requests set state = 'success', reserved_tokens = 0, draft_id = draft.id,
        latency_ms = (p_data->>'latency_ms')::integer where id = r.id;
      return jsonb_build_object('draft', to_jsonb(draft));
    end if;

    if p_op <> 'dispatch' or r.day_start <> d then return '{"error":"conflict"}'; end if;
    select count(*) + 1 into n from ai_dispatches where request_id = r.id;
    is_embedding := r.feature in ('embeddings', 'query_embedding');

    if provider_name = 'groq' then
      select t + interval '60 seconds' into retry from ai_dispatches
        where provider = 'groq' and created_at > t - interval '60 seconds'
        having count(*) >= coalesce((lim->>'rpm')::int, 0)
            or coalesce(sum(tokens), 0) + amount > coalesce((lim->>'tpm')::int, 0);
      if (
        select count(*) >= coalesce((lim->>'rpd')::int, 0)
            or coalesce(sum(tokens), 0) + amount > coalesce((lim->>'tpd')::int, 0)
        from ai_dispatches where provider = 'groq' and created_at >= d
      ) then
        retry := d + 1;
      end if;
    elsif is_embedding then
      rate := coalesce((lim->>'emb_rate')::numeric, 0);
      usd_cap := coalesce((lim->>'emb_usd')::numeric, 0);
      if rate <= 0 or usd_cap <= 0 or (
        select coalesce(sum(ad.tokens * ad.ceiling_rate), 0)
        from ai_dispatches ad
        join ai_requests ar on ar.id = ad.request_id
        where ad.created_at >= m and ar.feature in ('embeddings', 'query_embedding')
      ) + amount * rate > usd_cap * 1000000 then
        retry := m + interval '1 month';
      end if;
    else
      rate := coalesce((lim->>'rate')::numeric, 0);
      usd_cap := coalesce((lim->>'usd')::numeric, 0);
      if rate <= 0 or usd_cap <= 0 or (
        select coalesce(sum(ad.tokens * ad.ceiling_rate), 0)
        from ai_dispatches ad
        join ai_requests ar on ar.id = ad.request_id
        where ad.created_at >= m and ar.feature not in ('embeddings', 'query_embedding')
      ) + amount * rate > usd_cap * 1000000 then
        retry := m + interval '1 month';
      end if;
    end if;
  end if;

  if amount is null or amount <= 0 then raise exception 'Invalid reservation'; end if;
  select coalesce(sum(reserved_tokens + charged_tokens), 0) into used from ai_requests where month_start = m;
  if used - coalesce(r.reserved_tokens, 0) + amount > coalesce((lim->>'month')::bigint, 0) then
    retry := m + interval '1 month';
  end if;

  if p_op = 'reserve' then
    insert into ai_requests(
      actor_id, client_request_id, feature, allowance, document_id, source_revision,
      session_id, fingerprint, day_start, month_start, reserved_tokens, state,
      created_at, expires_at, reset_at
    )
    values (
      actor, client_id, f, bucket, doc, rev, sess, p_data->>'fingerprint', d, m,
      case when retry is null then amount else 0 end,
      case when retry is null then 'reserved' else 'rate_limited' end,
      t, t + interval '3 minutes', retry
    )
    returning * into r;
  elsif retry is null then
    insert into ai_dispatches(request_id, attempt_number, provider, model, tokens, ceiling_rate, created_at)
      values (r.id, n, provider_name, p_data->>'model', amount, rate, t);
    update ai_requests set state = 'dispatched', reserved_tokens = 0, charged_tokens = charged_tokens + amount
      where id = r.id;
    return jsonb_build_object('attempt_number', n);
  end if;

  if retry is not null then return jsonb_build_object('state', 'rate_limited', 'reset_at', retry); end if;
  return jsonb_build_object('id', r.id, 'state', r.state);
end $$;

REVOKE ALL ON FUNCTION public.ai_transition(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_transition(text, jsonb) TO service_role;


-- ---------------------------------------------------------------------------
-- 2. Service-role hybrid document search RPC with active generations,
--    oversampled nearest-neighbor ranking, and single-row provenance
-- ---------------------------------------------------------------------------
DO $migration$
DECLARE
    vector_schema text;
    has_profile boolean := false;
    vector_params text := '';
    vector_sig text := '';
    vector_candidates text := $sql$
        SELECT NULL::integer AS document_id,
               NULL::text AS snippet_content,
               NULL::integer AS page_number,
               NULL::integer AS source_start,
               NULL::integer AS source_end,
               NULL::uuid AS source_revision,
               NULL::bigint AS rnk
        WHERE false
    $sql$;
BEGIN
    SELECT n.nspname INTO vector_schema
    FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
    JOIN pg_catalog.pg_type t ON t.typnamespace = n.oid AND t.typname = 'vector'
    JOIN pg_catalog.pg_attribute a ON a.atttypid = t.oid
    WHERE e.extname = 'vector'
      AND a.attrelid = 'public.document_chunks'::regclass
      AND a.attname = 'embedding'
      AND NOT a.attisdropped;

    SELECT EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = 'public.document_chunks'::regclass
          AND a.attname = 'embedding_profile'
          AND NOT a.attisdropped
    ) INTO has_profile;

    IF vector_schema IS NOT NULL AND has_profile THEN
        vector_params := format(
            'p_query_embedding %I.vector(1536) DEFAULT NULL, p_embedding_profile text DEFAULT NULL,',
            vector_schema
        );
        vector_sig := format('%I.vector, text,', vector_schema);
        vector_candidates := format($sql$
            WITH nn AS (
                SELECT c.document_id,
                       c.id AS chunk_id,
                       c.content,
                       c.page_number,
                       c.source_start,
                       c.source_end,
                       c.source_revision,
                       c.embedding OPERATOR(%1$I.<=>) p_query_embedding AS distance
                FROM public.document_chunks c
                JOIN public.document_generations g
                  ON g.document_id = c.document_id
                 AND g.id = c.generation_id
                 AND g.state = 'active'
                 AND g.source_revision = c.source_revision
                 AND g.embedding_profile = p_embedding_profile
                JOIN public.documents d
                  ON d.id = c.document_id
                 AND d.ai_revision = c.source_revision
                WHERE d.status = 'approved'
                  AND p_query_embedding IS NOT NULL
                  AND p_embedding_profile IS NOT NULL
                  AND c.embedding IS NOT NULL
                  AND c.embedding_profile = p_embedding_profile
                  AND (p_subject IS NULL OR d.subject = p_subject)
                  AND (p_category IS NULL OR d.category = p_category)
                ORDER BY distance, c.id
                LIMIT 200
            ),
            best_per_doc AS (
                SELECT DISTINCT ON (nn.document_id)
                       nn.document_id,
                       nn.content,
                       nn.page_number,
                       nn.source_start,
                       nn.source_end,
                       nn.source_revision,
                       nn.distance
                FROM nn
                ORDER BY nn.document_id, nn.distance, nn.chunk_id
            )
            SELECT b.document_id,
                   left(b.content, 1200) AS snippet_content,
                   b.page_number,
                   b.source_start,
                   b.source_end,
                   b.source_revision,
                   row_number() OVER (ORDER BY b.distance, b.document_id) AS rnk
            FROM best_per_doc b
            ORDER BY b.distance, b.document_id
            LIMIT 40
        $sql$, vector_schema);
    END IF;

    EXECUTE format($ddl$
        CREATE OR REPLACE FUNCTION public.search_documents_hybrid(
            p_query_text text,
            %s
            p_subject text DEFAULT NULL,
            p_category text DEFAULT NULL,
            p_match_count integer DEFAULT 12,
            p_rrf_k integer DEFAULT 60
        )
        RETURNS TABLE (
            document_id integer,
            title text,
            subject text,
            module_id integer,
            category text,
            slug text,
            snippet_content text,
            page_number integer,
            source_start integer,
            source_end integer,
            score double precision,
            match_type text
        )
        LANGUAGE sql
        STABLE
        SECURITY INVOKER
        SET search_path = pg_catalog
        AS $body$
            WITH cfg AS (
                SELECT websearch_to_tsquery('english'::regconfig, nullif(btrim(left(p_query_text, 256)), '')) AS tsq,
                       greatest(1, least(coalesce(p_rrf_k, 60), 1000))::double precision AS rrf_k
            ),
            document_lexical AS (
                SELECT d.id AS document_id,
                       d.ai_revision AS source_revision,
                       ts_rank_cd(
                           setweight(coalesce(d.fts, ''::tsvector), 'A')
                           || setweight(coalesce(d.content_tsv, ''::tsvector), 'B'),
                           cfg.tsq
                       )::double precision AS score,
                       left(coalesce(nullif(d.content_text, ''), d.title), 1200) AS snippet_content,
                       NULL::integer AS page_number,
                       0 AS source_start,
                       least(length(coalesce(nullif(d.content_text, ''), d.title)), 1200) AS source_end,
                       0 AS has_chunk,
                       0 AS chunk_index,
                       NULL::uuid AS chunk_id
                FROM public.documents d
                CROSS JOIN cfg
                WHERE cfg.tsq IS NOT NULL
                  AND d.status = 'approved'
                  AND (p_subject IS NULL OR d.subject = p_subject)
                  AND (p_category IS NULL OR d.category = p_category)
                  AND (d.fts @@ cfg.tsq OR d.content_tsv @@ cfg.tsq)
                ORDER BY score DESC, d.id
                LIMIT 40
            ),
            chunk_lexical_pool AS (
                SELECT c.document_id,
                       c.source_revision,
                       ts_rank_cd(c.tsv, cfg.tsq)::double precision AS score,
                       left(c.content, 1200) AS snippet_content,
                       c.page_number,
                       coalesce(c.source_start, 0) AS source_start,
                       coalesce(c.source_end, least(length(c.content), 1200)) AS source_end,
                       1 AS has_chunk,
                       c.chunk_index,
                       c.id AS chunk_id
                FROM public.document_chunks c
                JOIN public.document_generations g
                  ON g.document_id = c.document_id
                 AND g.id = c.generation_id
                 AND g.state = 'active'
                 AND g.source_revision = c.source_revision
                JOIN public.documents d
                  ON d.id = c.document_id
                 AND d.ai_revision = c.source_revision
                CROSS JOIN cfg
                WHERE cfg.tsq IS NOT NULL
                  AND d.status = 'approved'
                  AND c.tsv @@ cfg.tsq
                  AND (p_subject IS NULL OR d.subject = p_subject)
                  AND (p_category IS NULL OR d.category = p_category)
                ORDER BY score DESC, c.chunk_index, c.id
                LIMIT 200
            ),
            lexical_candidates AS (
                SELECT * FROM document_lexical
                UNION ALL
                SELECT * FROM chunk_lexical_pool
            ),
            lexical_best AS (
                SELECT DISTINCT ON (lc.document_id)
                       lc.document_id,
                       lc.source_revision,
                       lc.score,
                       lc.snippet_content,
                       lc.page_number,
                       lc.source_start,
                       lc.source_end
                FROM lexical_candidates lc
                ORDER BY lc.document_id, lc.score DESC, lc.has_chunk DESC, lc.chunk_index, lc.chunk_id NULLS LAST
            ),
            lexical AS (
                SELECT lb.*,
                       row_number() OVER (ORDER BY lb.score DESC, lb.document_id) AS rnk
                FROM lexical_best lb
                ORDER BY lb.score DESC, lb.document_id
                LIMIT 40
            ),
            semantic AS (%s),
            scored AS (
                SELECT coalesce(l.document_id, v.document_id) AS document_id,
                       CASE WHEN l.rnk IS NOT NULL THEN 1.0 / (cfg.rrf_k + l.rnk) ELSE 0.0 END AS l_rrf,
                       CASE WHEN v.rnk IS NOT NULL THEN 1.0 / (cfg.rrf_k + v.rnk) ELSE 0.0 END AS v_rrf,
                       l.snippet_content AS l_snippet, l.page_number AS l_page,
                       l.source_start AS l_start, l.source_end AS l_end, l.source_revision AS l_rev,
                       v.snippet_content AS v_snippet, v.page_number AS v_page,
                       v.source_start AS v_start, v.source_end AS v_end, v.source_revision AS v_rev,
                       (l.rnk IS NOT NULL) AS in_lex,
                       (v.rnk IS NOT NULL) AS in_vec
                FROM lexical l
                FULL JOIN semantic v ON l.document_id = v.document_id
                CROSS JOIN cfg
            ),
            ranked AS (
                SELECT s.document_id,
                       CASE WHEN s.in_vec AND (NOT s.in_lex OR s.v_rrf > s.l_rrf) THEN s.v_snippet ELSE s.l_snippet END AS snippet_content,
                       CASE WHEN s.in_vec AND (NOT s.in_lex OR s.v_rrf > s.l_rrf) THEN s.v_page ELSE s.l_page END AS page_number,
                       CASE WHEN s.in_vec AND (NOT s.in_lex OR s.v_rrf > s.l_rrf) THEN s.v_start ELSE s.l_start END AS source_start,
                       CASE WHEN s.in_vec AND (NOT s.in_lex OR s.v_rrf > s.l_rrf) THEN s.v_end ELSE s.l_end END AS source_end,
                       CASE WHEN s.in_vec AND (NOT s.in_lex OR s.v_rrf > s.l_rrf) THEN s.v_rev ELSE s.l_rev END AS source_revision,
                       (s.l_rrf + s.v_rrf)::double precision AS score,
                       CASE WHEN s.in_lex AND s.in_vec THEN 'hybrid'
                            WHEN s.in_vec THEN 'semantic'
                            ELSE 'keyword' END AS match_type
                FROM scored s
            )
            SELECT d.id,
                   d.title,
                   d.subject,
                   d.module_id,
                   d.category,
                   d.slug,
                   r.snippet_content,
                   r.page_number,
                   r.source_start,
                   r.source_end,
                   r.score,
                   r.match_type
            FROM ranked r
            JOIN public.documents d
              ON d.id = r.document_id
             AND d.ai_revision = r.source_revision
            WHERE d.status = 'approved'
            ORDER BY r.score DESC, d.id
            LIMIT greatest(1, least(coalesce(p_match_count, 12), 20));
        $body$;

        REVOKE ALL ON FUNCTION public.search_documents_hybrid(text, %s text, text, integer, integer)
            FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION public.search_documents_hybrid(text, %s text, text, integer, integer)
            TO service_role;
    $ddl$, vector_params, vector_candidates, vector_sig, vector_sig);
END;
$migration$;
