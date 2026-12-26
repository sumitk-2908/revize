-- AI RAG chunks, persistent chat, observability logs, and upload triage.
--
-- Builds on `20260823000000_document_ai_content.sql` and preserves the same
-- security split:
--   - Reads of public/approved RAG chunks work under RLS (matching published
--     summaries).
--   - Chat sessions/messages are strictly scoped to `auth.uid()`.
--   - All writes, usage logs, and admin triage go through FastAPI using the
--     service-role key (with `verify_token` or `verify_admin` AAL2 checks).

-- pgvector enables cosine-similarity search over chunk embeddings. When no
-- embeddings provider is configured, `embedding` stays NULL and the RPCs fall
-- back cleanly to PostgreSQL full-text search (tsvector / ts_rank_cd).
CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- 1. Document Chunks (RAG + Hybrid Search)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.document_chunks (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id     integer NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    chunk_index     integer NOT NULL,
    page_number     integer,
    heading         text,
    content         text NOT NULL,
    token_estimate  integer NOT NULL DEFAULT 0,
    tsv             tsvector GENERATED ALWAYS AS (
                        to_tsvector('english'::regconfig, coalesce(content, ''::text))
                    ) STORED,
    embedding       vector(1536),
    embedding_model text,
    created_at      timestamptz NOT NULL DEFAULT timezone('utc', now()),

    CONSTRAINT document_chunks_doc_idx_key UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS document_chunks_document_id_idx
    ON public.document_chunks (document_id);

CREATE INDEX IF NOT EXISTS document_chunks_tsv_idx
    ON public.document_chunks USING gin (tsv);

CREATE INDEX IF NOT EXISTS document_chunks_embedding_hnsw_idx
    ON public.document_chunks USING hnsw (embedding vector_cosine_ops)
    WHERE embedding IS NOT NULL;

ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read chunks for approved documents"
ON public.document_chunks FOR SELECT
TO anon, authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.documents d
        WHERE d.id = document_chunks.document_id
          AND d.status = 'approved'
    )
);

GRANT SELECT ON public.document_chunks TO anon, authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON public.document_chunks TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.document_chunks FROM anon, authenticated;


-- ---------------------------------------------------------------------------
-- 2. AI Chat Sessions & Messages
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_chat_sessions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    document_id integer NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    title       text NOT NULL DEFAULT 'New conversation',
    created_at  timestamptz NOT NULL DEFAULT timezone('utc', now()),
    updated_at  timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS ai_chat_sessions_user_doc_idx
    ON public.ai_chat_sessions (user_id, document_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_chat_messages (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id  uuid NOT NULL REFERENCES public.ai_chat_sessions(id) ON DELETE CASCADE,
    role        text NOT NULL CHECK (role IN ('user', 'assistant')),
    content     text NOT NULL,
    citations   jsonb NOT NULL DEFAULT '[]'::jsonb,
    model       text,
    total_tokens integer,
    latency_ms  integer,
    created_at  timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS ai_chat_messages_session_created_idx
    ON public.ai_chat_messages (session_id, created_at ASC);

ALTER TABLE public.ai_chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_chat_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own AI chat sessions"
ON public.ai_chat_sessions FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own AI chat sessions"
ON public.ai_chat_sessions FOR DELETE
TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Users can read messages in own AI chat sessions"
ON public.ai_chat_messages FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.ai_chat_sessions s
        WHERE s.id = ai_chat_messages.session_id
          AND s.user_id = auth.uid()
    )
);

GRANT SELECT, DELETE ON public.ai_chat_sessions TO authenticated;
GRANT SELECT ON public.ai_chat_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chat_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chat_messages TO service_role;
REVOKE INSERT, UPDATE ON public.ai_chat_sessions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.ai_chat_messages FROM anon, authenticated;


-- ---------------------------------------------------------------------------
-- 3. AI Usage & Observability Logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_usage_logs (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    document_id         integer REFERENCES public.documents(id) ON DELETE SET NULL,
    feature             text NOT NULL CHECK (feature IN (
                            'summary', 'flashcards', 'quiz',
                            'rag_chat', 'tutor_explain', 'tutor_practice',
                            'tutor_grade', 'triage', 'embeddings'
                        )),
    provider            text NOT NULL,
    model               text NOT NULL,
    prompt_tokens       integer,
    completion_tokens   integer,
    total_tokens        integer,
    latency_ms          integer,
    status              text NOT NULL CHECK (status IN ('success', 'fallback', 'error', 'rate_limited')),
    error_code          text,
    estimated_cost_usd  numeric(12, 6),
    created_at          timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS ai_usage_logs_created_idx
    ON public.ai_usage_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS ai_usage_logs_user_created_idx
    ON public.ai_usage_logs (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ai_usage_logs_feature_created_idx
    ON public.ai_usage_logs (feature, created_at DESC);

ALTER TABLE public.ai_usage_logs ENABLE ROW LEVEL SECURITY;

-- Service-role only: admin analytics read this through FastAPI after verify_admin + AAL2.
GRANT SELECT, INSERT, DELETE ON public.ai_usage_logs TO service_role;
REVOKE ALL ON public.ai_usage_logs FROM anon, authenticated;


-- ---------------------------------------------------------------------------
-- 4. AI Upload Triage Suggestions (Admin-only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.document_ai_triage (
    document_id          integer PRIMARY KEY REFERENCES public.documents(id) ON DELETE CASCADE,
    suggested_subject    text,
    suggested_module     integer CHECK (suggested_module IS NULL OR suggested_module BETWEEN 1 AND 10),
    suggested_category   text CHECK (suggested_category IS NULL OR suggested_category IN ('notes', 'pyq', 'syllabus', 'tutorial_sheet')),
    suggested_tags       text[] NOT NULL DEFAULT '{}'::text[],
    ocr_quality_score    integer CHECK (ocr_quality_score IS NULL OR ocr_quality_score BETWEEN 0 AND 100),
    ocr_issues           text[] NOT NULL DEFAULT '{}'::text[],
    duplicate_candidates jsonb NOT NULL DEFAULT '[]'::jsonb,
    confidence           numeric(4, 3),
    reasoning            text,
    model                text,
    created_at           timestamptz NOT NULL DEFAULT timezone('utc', now())
);

ALTER TABLE public.document_ai_triage ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_ai_triage TO service_role;
REVOKE ALL ON public.document_ai_triage FROM anon, authenticated;


-- ---------------------------------------------------------------------------
-- 5. Single-document RAG retrieval RPC (Hybrid RRF: vector + FTS)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_document_chunks(
    p_document_id     integer,
    p_query_text      text,
    p_query_embedding vector(1536) DEFAULT NULL,
    p_match_count     integer DEFAULT 5,
    p_rrf_k           integer DEFAULT 60
)
RETURNS TABLE (
    id             uuid,
    chunk_index    integer,
    page_number    integer,
    heading        text,
    content        text,
    token_estimate integer,
    score          double precision,
    match_type     text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH q AS (
        SELECT NULLIF(trim(p_query_text), '') AS raw_text,
               CASE
                   WHEN NULLIF(trim(p_query_text), '') IS NOT NULL
                   THEN websearch_to_tsquery('english'::regconfig, trim(p_query_text))
                   ELSE NULL
               END AS tsq
    ),
    fts_ranked AS (
        SELECT
            c.id,
            ROW_NUMBER() OVER (ORDER BY ts_rank_cd(c.tsv, q.tsq) DESC, c.chunk_index ASC) AS rnk
        FROM public.document_chunks c, q
        WHERE c.document_id = p_document_id
          AND q.tsq IS NOT NULL
          AND c.tsv @@ q.tsq
        LIMIT 30
    ),
    vec_ranked AS (
        SELECT
            c.id,
            ROW_NUMBER() OVER (ORDER BY c.embedding <=> p_query_embedding ASC) AS rnk
        FROM public.document_chunks c
        WHERE c.document_id = p_document_id
          AND p_query_embedding IS NOT NULL
          AND c.embedding IS NOT NULL
        LIMIT 30
    ),
    combined AS (
        SELECT
            COALESCE(f.id, v.id) AS id,
            COALESCE(1.0 / (p_rrf_k + f.rnk), 0.0)
              + COALESCE(1.0 / (p_rrf_k + v.rnk), 0.0) AS rrf_score,
            CASE
                WHEN f.id IS NOT NULL AND v.id IS NOT NULL THEN 'hybrid'
                WHEN v.id IS NOT NULL THEN 'semantic'
                ELSE 'keyword'
            END AS match_type
        FROM fts_ranked f
        FULL OUTER JOIN vec_ranked v ON f.id = v.id
    )
    SELECT
        c.id,
        c.chunk_index,
        c.page_number,
        c.heading,
        c.content,
        c.token_estimate,
        comb.rrf_score::double precision AS score,
        comb.match_type
    FROM combined comb
    JOIN public.document_chunks c ON c.id = comb.id
    ORDER BY comb.rrf_score DESC, c.chunk_index ASC
    LIMIT GREATEST(1, LEAST(p_match_count, 20));
$$;

GRANT EXECUTE ON FUNCTION public.match_document_chunks(integer, text, vector, integer, integer)
    TO anon, authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 6. Cross-document Hybrid Search RPC (RRF across approved documents)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hybrid_search_documents(
    p_query_text      text,
    p_query_embedding vector(1536) DEFAULT NULL,
    p_subject         text DEFAULT NULL,
    p_category        text DEFAULT NULL,
    p_match_count     integer DEFAULT 12,
    p_rrf_k           integer DEFAULT 60
)
RETURNS TABLE (
    document_id integer,
    title       text,
    subject     text,
    module_id   integer,
    category    text,
    slug        text,
    snippet     text,
    page_number integer,
    score       double precision,
    match_type  text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH q AS (
        SELECT
            NULLIF(trim(p_query_text), '') AS raw_text,
            CASE
                WHEN NULLIF(trim(p_query_text), '') IS NOT NULL
                THEN websearch_to_tsquery('english'::regconfig, trim(p_query_text))
                ELSE NULL
            END AS tsq
    ),
    doc_fts AS (
        SELECT
            d.id AS document_id,
            ts_rank_cd(
                setweight(coalesce(d.fts, ''::tsvector), 'A')
                || setweight(coalesce(d.content_tsv, ''::tsvector), 'B'),
                q.tsq
            ) AS rank_score,
            left(coalesce(nullif(d.content_text, ''), d.title), 260) AS snippet,
            NULL::integer AS page_number
        FROM public.documents d, q
        WHERE d.status = 'approved'
          AND q.tsq IS NOT NULL
          AND (p_subject IS NULL OR d.subject = p_subject)
          AND (p_category IS NULL OR d.category = p_category)
          AND (d.fts @@ q.tsq OR d.content_tsv @@ q.tsq)
        ORDER BY rank_score DESC
        LIMIT 40
    ),
    chunk_fts AS (
        SELECT DISTINCT ON (c.document_id)
            c.document_id,
            ts_rank_cd(c.tsv, q.tsq) AS rank_score,
            left(c.content, 260) AS snippet,
            c.page_number
        FROM public.document_chunks c
        JOIN public.documents d ON d.id = c.document_id, q
        WHERE d.status = 'approved'
          AND q.tsq IS NOT NULL
          AND (p_subject IS NULL OR d.subject = p_subject)
          AND (p_category IS NULL OR d.category = p_category)
          AND c.tsv @@ q.tsq
        ORDER BY c.document_id, rank_score DESC
    ),
    fts_ranked AS (
        SELECT
            coalesce(cf.document_id, df.document_id) AS document_id,
            coalesce(cf.snippet, df.snippet) AS snippet,
            cf.page_number,
            ROW_NUMBER() OVER (
                ORDER BY GREATEST(coalesce(cf.rank_score, 0), coalesce(df.rank_score, 0)) DESC
            ) AS rnk
        FROM doc_fts df
        FULL OUTER JOIN chunk_fts cf ON cf.document_id = df.document_id
        LIMIT 40
    ),
    vec_best AS (
        SELECT DISTINCT ON (c.document_id)
            c.document_id,
            (c.embedding <=> p_query_embedding) AS dist,
            left(c.content, 260) AS snippet,
            c.page_number
        FROM public.document_chunks c
        JOIN public.documents d ON d.id = c.document_id
        WHERE d.status = 'approved'
          AND p_query_embedding IS NOT NULL
          AND c.embedding IS NOT NULL
          AND (p_subject IS NULL OR d.subject = p_subject)
          AND (p_category IS NULL OR d.category = p_category)
        ORDER BY c.document_id, c.embedding <=> p_query_embedding ASC
    ),
    vec_ranked AS (
        SELECT
            document_id,
            snippet,
            page_number,
            ROW_NUMBER() OVER (ORDER BY dist ASC) AS rnk
        FROM vec_best
        LIMIT 40
    ),
    combined AS (
        SELECT
            coalesce(f.document_id, v.document_id) AS document_id,
            coalesce(v.snippet, f.snippet) AS snippet,
            coalesce(v.page_number, f.page_number) AS page_number,
            coalesce(1.0 / (p_rrf_k + f.rnk), 0.0)
              + coalesce(1.0 / (p_rrf_k + v.rnk), 0.0) AS rrf_score,
            CASE
                WHEN f.document_id IS NOT NULL AND v.document_id IS NOT NULL THEN 'hybrid'
                WHEN v.document_id IS NOT NULL THEN 'semantic'
                ELSE 'keyword'
            END AS match_type
        FROM fts_ranked f
        FULL OUTER JOIN vec_ranked v ON f.document_id = v.document_id
    )
    SELECT
        d.id AS document_id,
        d.title,
        d.subject,
        d.module_id,
        d.category,
        d.slug,
        comb.snippet,
        comb.page_number,
        comb.rrf_score::double precision AS score,
        comb.match_type
    FROM combined comb
    JOIN public.documents d ON d.id = comb.document_id
    ORDER BY comb.rrf_score DESC
    LIMIT GREATEST(1, LEAST(p_match_count, 30));
$$;

GRANT EXECUTE ON FUNCTION public.hybrid_search_documents(text, vector, text, text, integer, integer)
    TO anon, authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 7. Admin AI Usage Analytics Summary RPC (service_role only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ai_usage_summary(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH windowed AS (
        SELECT *
        FROM public.ai_usage_logs
        WHERE created_at >= timezone('utc', now()) - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
    ),
    totals AS (
        SELECT
            count(*)::integer AS total_requests,
            count(*) FILTER (WHERE status = 'success')::integer AS success_count,
            count(*) FILTER (WHERE status = 'fallback')::integer AS fallback_count,
            count(*) FILTER (WHERE status = 'error')::integer AS error_count,
            count(*) FILTER (WHERE status = 'rate_limited')::integer AS rate_limited_count,
            coalesce(sum(prompt_tokens), 0)::bigint AS prompt_tokens,
            coalesce(sum(completion_tokens), 0)::bigint AS completion_tokens,
            coalesce(sum(total_tokens), 0)::bigint AS total_tokens,
            coalesce(sum(estimated_cost_usd), 0)::double precision AS estimated_cost_usd,
            coalesce(avg(latency_ms), 0)::integer AS avg_latency_ms,
            coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms), 0)::integer AS p95_latency_ms
        FROM windowed
    ),
    by_feature AS (
        SELECT coalesce(jsonb_agg(row_to_json(t) ORDER BY t.requests DESC), '[]'::jsonb) AS data
        FROM (
            SELECT
                feature,
                count(*)::integer AS requests,
                coalesce(sum(total_tokens), 0)::bigint AS total_tokens,
                coalesce(avg(latency_ms), 0)::integer AS avg_latency_ms,
                coalesce(sum(estimated_cost_usd), 0)::double precision AS estimated_cost_usd
            FROM windowed
            GROUP BY feature
        ) t
    ),
    by_provider AS (
        SELECT coalesce(jsonb_agg(row_to_json(t) ORDER BY t.requests DESC), '[]'::jsonb) AS data
        FROM (
            SELECT
                provider,
                model,
                count(*)::integer AS requests,
                coalesce(sum(total_tokens), 0)::bigint AS total_tokens,
                count(*) FILTER (WHERE status = 'error')::integer AS errors
            FROM windowed
            GROUP BY provider, model
        ) t
    ),
    daily AS (
        SELECT coalesce(jsonb_agg(row_to_json(t) ORDER BY t.day ASC), '[]'::jsonb) AS data
        FROM (
            SELECT
                to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
                count(*)::integer AS requests,
                coalesce(sum(total_tokens), 0)::bigint AS total_tokens,
                count(*) FILTER (WHERE status = 'error')::integer AS errors
            FROM windowed
            GROUP BY 1
        ) t
    ),
    recent_errors AS (
        SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) AS data
        FROM (
            SELECT
                id, feature, provider, model, status, error_code, latency_ms, created_at
            FROM windowed
            WHERE status IN ('error', 'rate_limited', 'fallback')
            ORDER BY created_at DESC
            LIMIT 15
        ) t
    )
    SELECT jsonb_build_object(
        'days', GREATEST(1, LEAST(p_days, 365)),
        'totals', (SELECT row_to_json(totals) FROM totals),
        'by_feature', (SELECT data FROM by_feature),
        'by_provider', (SELECT data FROM by_provider),
        'daily', (SELECT data FROM daily),
        'recent_events', (SELECT data FROM recent_errors)
    );
$$;

REVOKE ALL ON FUNCTION public.get_ai_usage_summary(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ai_usage_summary(integer) FROM anon;
REVOKE ALL ON FUNCTION public.get_ai_usage_summary(integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_usage_summary(integer) TO service_role;
