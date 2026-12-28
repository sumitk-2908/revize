-- Optional pgvector migration for semantic/hybrid document search.
-- Fresh lexical-only Postgres instances without pgvector skip cleanly.

DO $migration$
DECLARE
    vector_schema text;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_available_extensions WHERE name = 'vector'
    ) THEN
        RAISE NOTICE 'pgvector extension not available; skipping optional vector columns and HNSW index';
        RETURN;
    END IF;

    SELECT n.nspname INTO vector_schema
    FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'vector';

    IF vector_schema IS NULL THEN
        CREATE SCHEMA IF NOT EXISTS extensions;
        CREATE EXTENSION vector WITH SCHEMA extensions;
        vector_schema := 'extensions';
    END IF;

    -- Ensure embedding and embedding_profile columns exist on document_chunks.
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = 'public.document_chunks'::regclass
          AND a.attname = 'embedding'
          AND NOT a.attisdropped
    ) THEN
        EXECUTE format(
            'ALTER TABLE public.document_chunks ADD COLUMN embedding %I.vector(1536)',
            vector_schema
        );
    END IF;

    ALTER TABLE public.document_chunks
        ADD COLUMN IF NOT EXISTS embedding_profile text;

    -- Enforce that every new embedded chunk declares its exact partition profile.
    -- NOT VALID preserves any pre-existing legacy rows whose provenance is unknown
    -- (and which search_documents_hybrid excludes via embedding_profile matching).
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.document_chunks'::regclass
          AND conname = 'document_chunks_embedding_profile_pair'
    ) THEN
        ALTER TABLE public.document_chunks
            ADD CONSTRAINT document_chunks_embedding_profile_pair
            CHECK ((embedding IS NULL) = (embedding_profile IS NULL))
            NOT VALID;
    END IF;

    -- Partial HNSW cosine index scoped to non-null vectors.
    EXECUTE format(
        'CREATE INDEX IF NOT EXISTS document_chunks_embedding_hnsw_idx
           ON public.document_chunks USING hnsw (embedding %I.vector_cosine_ops)
           WHERE embedding IS NOT NULL',
        vector_schema
    );

    -- Fast lookup of active generations matching a specific embedding profile.
    CREATE INDEX IF NOT EXISTS document_generations_active_profile_idx
        ON public.document_generations (embedding_profile, document_id)
        WHERE state = 'active' AND embedding_profile IS NOT NULL;

    -- Replace the lexical-only 5-arg signature with the vector-capable 7-arg
    -- signature to avoid ambiguous overloaded defaults.
    DROP FUNCTION IF EXISTS public.search_documents_hybrid(text, text, text, integer, integer);

    EXECUTE format($ddl$
        CREATE OR REPLACE FUNCTION public.search_documents_hybrid(
            p_query_text text,
            p_query_embedding %1$I.vector(1536) DEFAULT NULL,
            p_embedding_profile text DEFAULT NULL,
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
            nn AS (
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
            ),
            semantic AS (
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
            ),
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

        REVOKE ALL ON FUNCTION public.search_documents_hybrid(text, %1$I.vector, text, text, text, integer, integer)
            FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION public.search_documents_hybrid(text, %1$I.vector, text, text, text, integer, integer)
            TO service_role;
    $ddl$, vector_schema);
END;
$migration$;
