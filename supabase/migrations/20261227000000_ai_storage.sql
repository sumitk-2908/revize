-- Close the original migration's client access before changing storage.
REVOKE ALL ON public.document_chunks, public.ai_chat_sessions, public.ai_chat_messages,
    public.document_ai_triage, public.ai_usage_logs FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    vector_schema text;
BEGIN
    SELECT n.nspname INTO vector_schema
    FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'vector';

    IF vector_schema IS NOT NULL THEN
        IF to_regprocedure(format('public.match_document_chunks(integer,text,%I.vector,integer,integer)', vector_schema)) IS NOT NULL THEN
            EXECUTE format(
                'REVOKE ALL ON FUNCTION public.match_document_chunks(integer,text,%I.vector,integer,integer) FROM PUBLIC, anon, authenticated',
                vector_schema
            );
        END IF;
        IF to_regprocedure(format('public.hybrid_search_documents(text,%I.vector,text,text,integer,integer)', vector_schema)) IS NOT NULL THEN
            EXECUTE format(
                'REVOKE ALL ON FUNCTION public.hybrid_search_documents(text,%I.vector,text,text,integer,integer) FROM PUBLIC, anon, authenticated',
                vector_schema
            );
        END IF;
    END IF;
END;
$$;

DROP POLICY IF EXISTS "Anyone can read chunks for approved documents" ON public.document_chunks;
DROP POLICY IF EXISTS "Users can read own AI chat sessions" ON public.ai_chat_sessions;
DROP POLICY IF EXISTS "Users can delete own AI chat sessions" ON public.ai_chat_sessions;
DROP POLICY IF EXISTS "Users can read messages in own AI chat sessions" ON public.ai_chat_messages;

ALTER TABLE public.documents ADD COLUMN ai_revision uuid NOT NULL DEFAULT gen_random_uuid();

CREATE FUNCTION public.set_document_ai_revision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.ai_revision := gen_random_uuid();
    ELSIF (NEW.file_url, NEW.file_sha256, NEW.content_text)
          IS DISTINCT FROM (OLD.file_url, OLD.file_sha256, OLD.content_text) THEN
        NEW.ai_revision := gen_random_uuid();
    ELSE
        NEW.ai_revision := OLD.ai_revision;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_document_ai_revision()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_set_document_ai_revision
BEFORE INSERT OR UPDATE ON public.documents
FOR EACH ROW EXECUTE FUNCTION public.set_document_ai_revision();

-- Legacy rows retain a NULL revision because provenance cannot be inferred.
-- They remain stored for inspection and cleanup but cannot be retrieved.
ALTER TABLE public.document_chunks ADD COLUMN source_revision uuid;
ALTER TABLE public.ai_chat_sessions ADD COLUMN source_revision uuid;

-- Preserve the original parameter signatures where the handoff created the
-- vector column. Elsewhere the same RPC names expose lexical signatures.
-- Each database has only one signature per name, including when using defaults.
DO $migration$
DECLARE
    vector_schema text;
    embedding_parameter text := '';
    embedding_signature text := '';
    chunk_vector_candidates text := 'SELECT NULL::uuid AS id, NULL::bigint AS rnk WHERE false';
    document_vector_candidates text :=
        'SELECT NULL::integer AS document_id, NULL::text AS snippet,
                NULL::integer AS page_number, NULL::uuid AS source_revision, NULL::bigint AS rnk WHERE false';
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

    IF vector_schema IS NOT NULL THEN
        embedding_parameter := format('p_query_embedding %I.vector(1536) DEFAULT NULL,', vector_schema);
        embedding_signature := format('%I.vector,', vector_schema);
        chunk_vector_candidates := format($sql$
            SELECT c.id,
                   row_number() OVER (ORDER BY c.embedding OPERATOR(%1$I.<=>) p_query_embedding, c.id) AS rnk
            FROM public.document_chunks c
            JOIN public.documents d ON d.id = c.document_id AND d.ai_revision = c.source_revision
            WHERE d.id = p_document_id AND d.status = 'approved'
              AND p_query_embedding IS NOT NULL AND c.embedding IS NOT NULL
            ORDER BY c.embedding OPERATOR(%1$I.<=>) p_query_embedding, c.id
            LIMIT 30
        $sql$, vector_schema);

        document_vector_candidates := format($sql$
            SELECT v.document_id, v.snippet, v.page_number, v.source_revision,
                   row_number() OVER (ORDER BY v.distance, v.document_id) AS rnk
            FROM (
                SELECT DISTINCT ON (c.document_id)
                    c.document_id,
                    left(c.content, 260) AS snippet,
                    c.page_number,
                    c.source_revision,
                    c.embedding OPERATOR(%1$I.<=>) p_query_embedding AS distance
                FROM public.document_chunks c
                JOIN public.documents d ON d.id = c.document_id AND d.ai_revision = c.source_revision
                WHERE d.status = 'approved'
                  AND p_query_embedding IS NOT NULL AND c.embedding IS NOT NULL
                  AND (p_subject IS NULL OR d.subject = p_subject)
                  AND (p_category IS NULL OR d.category = p_category)
                ORDER BY c.document_id, distance, c.id
            ) v
            ORDER BY v.distance, v.document_id
            LIMIT 40
        $sql$, vector_schema);
    END IF;

    EXECUTE format($ddl$
        CREATE OR REPLACE FUNCTION public.match_document_chunks(
            p_document_id integer,
            p_query_text text,
            %s
            p_match_count integer DEFAULT 5,
            p_rrf_k integer DEFAULT 60
        )
        RETURNS TABLE (
            id uuid, chunk_index integer, page_number integer, heading text,
            content text, token_estimate integer, score double precision, match_type text
        )
        LANGUAGE sql
        STABLE
        SECURITY INVOKER
        SET search_path = pg_catalog
        AS $body$
            WITH q AS (
                SELECT websearch_to_tsquery('english'::regconfig, nullif(btrim(p_query_text), '')) AS tsq
            ),
            lexical AS (
                SELECT c.id,
                       row_number() OVER (ORDER BY ts_rank_cd(c.tsv, q.tsq) DESC, c.chunk_index, c.id) AS rnk
                FROM public.document_chunks c
                JOIN public.documents d ON d.id = c.document_id AND d.ai_revision = c.source_revision
                CROSS JOIN q
                WHERE d.id = p_document_id AND d.status = 'approved' AND c.tsv @@ q.tsq
                ORDER BY ts_rank_cd(c.tsv, q.tsq) DESC, c.chunk_index, c.id
                LIMIT 30
            ),
            semantic AS (%s),
            ranked AS (
                SELECT coalesce(l.id, v.id) AS id,
                       (coalesce(1.0 / (greatest(1, least(p_rrf_k, 1000)) + l.rnk), 0.0)
                        + coalesce(1.0 / (greatest(1, least(p_rrf_k, 1000)) + v.rnk), 0.0))::double precision AS score,
                       CASE WHEN l.id IS NOT NULL AND v.id IS NOT NULL THEN 'hybrid'
                            WHEN v.id IS NOT NULL THEN 'semantic'
                            ELSE 'keyword' END AS match_type
                FROM lexical l FULL JOIN semantic v ON l.id = v.id
            )
            SELECT c.id, c.chunk_index, c.page_number, c.heading, c.content, c.token_estimate, r.score, r.match_type
            FROM ranked r
            JOIN public.document_chunks c ON c.id = r.id
            JOIN public.documents d ON d.id = c.document_id AND d.ai_revision = c.source_revision
            WHERE d.id = p_document_id AND d.status = 'approved'
            ORDER BY r.score DESC, c.chunk_index, c.id
            LIMIT greatest(1, least(p_match_count, 20));
        $body$;

        REVOKE ALL ON FUNCTION public.match_document_chunks(integer,text,%s integer,integer)
            FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION public.match_document_chunks(integer,text,%s integer,integer)
            TO service_role;
    $ddl$, embedding_parameter, chunk_vector_candidates, embedding_signature, embedding_signature);

    EXECUTE format($ddl$
        CREATE OR REPLACE FUNCTION public.hybrid_search_documents(
            p_query_text text,
            %s
            p_subject text DEFAULT NULL,
            p_category text DEFAULT NULL,
            p_match_count integer DEFAULT 12,
            p_rrf_k integer DEFAULT 60
        )
        RETURNS TABLE (
            document_id integer, title text, subject text, module_id integer, category text, slug text,
            snippet text, page_number integer, score double precision, match_type text
        )
        LANGUAGE sql
        STABLE
        SECURITY INVOKER
        SET search_path = pg_catalog
        AS $body$
            WITH q AS (
                SELECT websearch_to_tsquery('english'::regconfig, nullif(btrim(p_query_text), '')) AS tsq
            ),
            document_lexical AS (
                SELECT d.id AS document_id, d.ai_revision AS source_revision,
                       ts_rank_cd(setweight(coalesce(d.fts, ''::tsvector), 'A')
                               || setweight(coalesce(d.content_tsv, ''::tsvector), 'B'), q.tsq) AS score,
                       left(coalesce(nullif(d.content_text, ''), d.title), 260) AS snippet
                FROM public.documents d CROSS JOIN q
                WHERE d.status = 'approved'
                  AND (p_subject IS NULL OR d.subject = p_subject)
                  AND (p_category IS NULL OR d.category = p_category)
                  AND (d.fts @@ q.tsq OR d.content_tsv @@ q.tsq)
                ORDER BY score DESC, d.id
                LIMIT 40
            ),
            chunk_lexical AS (
                SELECT DISTINCT ON (c.document_id)
                       c.document_id, c.source_revision, ts_rank_cd(c.tsv, q.tsq) AS score,
                       left(c.content, 260) AS snippet, c.page_number
                FROM public.document_chunks c
                JOIN public.documents d ON d.id = c.document_id AND d.ai_revision = c.source_revision
                CROSS JOIN q
                WHERE d.status = 'approved' AND c.tsv @@ q.tsq
                  AND (p_subject IS NULL OR d.subject = p_subject)
                  AND (p_category IS NULL OR d.category = p_category)
                ORDER BY c.document_id, score DESC, c.chunk_index, c.id
            ),
            lexical_best AS (
                SELECT coalesce(c.document_id, d.document_id) AS document_id,
                       coalesce(c.snippet, d.snippet) AS snippet,
                       c.page_number, coalesce(c.source_revision, d.source_revision) AS source_revision,
                       greatest(c.score, d.score) AS score
                FROM document_lexical d FULL JOIN chunk_lexical c ON c.document_id = d.document_id
            ),
            lexical AS (
                SELECT l.*, row_number() OVER (ORDER BY l.score DESC, l.document_id) AS rnk
                FROM lexical_best l
                ORDER BY l.score DESC, l.document_id
                LIMIT 40
            ),
            semantic AS (%s),
            ranked AS (
                SELECT coalesce(l.document_id, v.document_id) AS document_id,
                       coalesce(v.snippet, l.snippet) AS snippet,
                       CASE WHEN v.document_id IS NOT NULL THEN v.page_number ELSE l.page_number END AS page_number,
                       coalesce(v.source_revision, l.source_revision) AS source_revision,
                       (coalesce(1.0 / (greatest(1, least(p_rrf_k, 1000)) + l.rnk), 0.0)
                        + coalesce(1.0 / (greatest(1, least(p_rrf_k, 1000)) + v.rnk), 0.0))::double precision AS score,
                       CASE WHEN l.document_id IS NOT NULL AND v.document_id IS NOT NULL THEN 'hybrid'
                            WHEN v.document_id IS NOT NULL THEN 'semantic'
                            ELSE 'keyword' END AS match_type
                FROM lexical l FULL JOIN semantic v ON l.document_id = v.document_id
            )
            SELECT d.id, d.title, d.subject, d.module_id, d.category, d.slug,
                   r.snippet, r.page_number, r.score, r.match_type
            FROM ranked r
            JOIN public.documents d ON d.id = r.document_id AND d.ai_revision = r.source_revision
            WHERE d.status = 'approved'
            ORDER BY r.score DESC, d.id
            LIMIT greatest(1, least(p_match_count, 30));
        $body$;

        REVOKE ALL ON FUNCTION public.hybrid_search_documents(text,%s text,text,integer,integer)
            FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION public.hybrid_search_documents(text,%s text,text,integer,integer)
            TO service_role;
    $ddl$, embedding_parameter, document_vector_candidates, embedding_signature, embedding_signature);
END;
$migration$;

-- FastAPI supplies the verified actor. Read and append operations resolve the
-- session against the requested document, its approval, and its active revision.
CREATE FUNCTION public.create_ai_chat_session(
    p_user_id uuid, p_document_id integer, p_source_revision uuid,
    p_title text DEFAULT 'New conversation'
)
RETURNS SETOF public.ai_chat_sessions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    -- Serialize source replacement or withdrawal with creation.
    PERFORM 1 FROM public.documents d
    WHERE d.id = p_document_id AND d.status = 'approved' AND d.ai_revision = p_source_revision
    FOR SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    RETURN QUERY
    INSERT INTO public.ai_chat_sessions (user_id, document_id, source_revision, title)
    VALUES (p_user_id, p_document_id, p_source_revision, p_title)
    RETURNING *;
END;
$$;

CREATE FUNCTION public.list_ai_chat_sessions(p_user_id uuid, p_document_id integer)
RETURNS SETOF public.ai_chat_sessions
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
    SELECT s.*
    FROM public.ai_chat_sessions s
    JOIN public.documents d ON d.id = s.document_id AND d.ai_revision = s.source_revision
    WHERE s.user_id = p_user_id AND d.id = p_document_id AND d.status = 'approved'
    ORDER BY s.updated_at DESC, s.id;
$$;

CREATE FUNCTION public.list_ai_chat_messages(p_user_id uuid, p_document_id integer, p_session_id uuid)
RETURNS SETOF public.ai_chat_messages
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
    SELECT m.*
    FROM public.ai_chat_messages m
    JOIN public.ai_chat_sessions s ON s.id = m.session_id
    JOIN public.documents d ON d.id = s.document_id AND d.ai_revision = s.source_revision
    WHERE s.id = p_session_id AND s.user_id = p_user_id AND d.id = p_document_id AND d.status = 'approved'
    ORDER BY m.created_at, m.id;
$$;

CREATE FUNCTION public.append_ai_chat_message(
    p_user_id uuid, p_document_id integer, p_session_id uuid, p_source_revision uuid,
    p_role text, p_content text, p_citations jsonb DEFAULT '[]'::jsonb,
    p_model text DEFAULT NULL, p_total_tokens integer DEFAULT NULL, p_latency_ms integer DEFAULT NULL
)
RETURNS SETOF public.ai_chat_messages
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    -- Hold document and session locks only for this database write.
    PERFORM 1 FROM public.documents d
    WHERE d.id = p_document_id AND d.status = 'approved' AND d.ai_revision = p_source_revision
    FOR SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE public.ai_chat_sessions s SET updated_at = statement_timestamp()
    WHERE s.id = p_session_id AND s.user_id = p_user_id
      AND s.document_id = p_document_id AND s.source_revision = p_source_revision;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    RETURN QUERY
    INSERT INTO public.ai_chat_messages (session_id, role, content, citations, model, total_tokens, latency_ms)
    VALUES (p_session_id, p_role, p_content, p_citations, p_model, p_total_tokens, p_latency_ms)
    RETURNING *;
END;
$$;

CREATE FUNCTION public.delete_ai_chat_session(p_user_id uuid, p_document_id integer, p_session_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
    WITH deleted AS (
        DELETE FROM public.ai_chat_sessions
        WHERE id = p_session_id AND user_id = p_user_id AND document_id = p_document_id
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM deleted);
$$;

REVOKE ALL ON FUNCTION
    public.create_ai_chat_session(uuid, integer, uuid, text),
    public.list_ai_chat_sessions(uuid, integer),
    public.list_ai_chat_messages(uuid, integer, uuid),
    public.append_ai_chat_message(uuid, integer, uuid, uuid, text, text, jsonb, text, integer, integer),
    public.delete_ai_chat_session(uuid, integer, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.create_ai_chat_session(uuid, integer, uuid, text),
    public.list_ai_chat_sessions(uuid, integer),
    public.list_ai_chat_messages(uuid, integer, uuid),
    public.append_ai_chat_message(uuid, integer, uuid, uuid, text, text, jsonb, text, integer, integer),
    public.delete_ai_chat_session(uuid, integer, uuid)
TO service_role;

-- Retention policy supplies the cutoff. Never infer a deadline from source age.
CREATE FUNCTION public.purge_stale_ai_sessions(p_before timestamptz)
RETURNS bigint LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog AS $$
    WITH removed AS (
        DELETE FROM public.ai_chat_sessions s USING public.documents d
        WHERE d.id = s.document_id AND s.updated_at < least(p_before, now())
          AND p_before IS NOT NULL
          AND (s.source_revision IS DISTINCT FROM d.ai_revision OR d.status IS DISTINCT FROM 'approved')
        RETURNING 1
    )
    SELECT count(*) FROM removed;
$$;
REVOKE ALL ON FUNCTION public.purge_stale_ai_sessions(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_stale_ai_sessions(timestamptz) TO service_role;
