-- Rebuild the installed lexical or vector RPC. Keep document hits lightweight
-- through fusion and locate the excerpt only for the final winners.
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
                       NULL::text AS snippet_content,
                       NULL::integer AS page_number,
                       NULL::integer AS source_start,
                       NULL::integer AS source_end,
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
            ),
            winners AS MATERIALIZED (
                SELECT r.*, d.title, d.subject, d.module_id, d.category, d.slug,
                       CASE WHEN r.snippet_content IS NULL THEN
                           CASE WHEN d.content_tsv @@ cfg.tsq THEN left(d.content_text, 200000)
                                ELSE d.title END
                       END AS document_text,
                       cfg.tsq
                FROM ranked r
                JOIN public.documents d
                  ON d.id = r.document_id
                 AND d.ai_revision = r.source_revision
                CROSS JOIN cfg
                WHERE d.status = 'approved'
                ORDER BY r.score DESC, d.id
                LIMIT greatest(1, least(coalesce(p_match_count, 12), 20))
            ),
            windows AS MATERIALIZED (
                SELECT w.*,
                       -- Match the same English stemming as the index. Replace any
                       -- existing marker with one character to preserve offsets.
                       CASE WHEN length(w.document_text) > 1200 THEN
                           greatest(0, strpos(ts_headline(
                               'english'::regconfig, replace(w.document_text, chr(1), ' '),
                               w.tsq, 'HighlightAll=true, StartSel=' || chr(1)
                           ), chr(1)) - 1 - 80)
                       ELSE 0 END AS start_at
                FROM winners w
            )
            SELECT w.document_id, w.title, w.subject, w.module_id, w.category, w.slug,
                   coalesce(w.snippet_content, substr(w.document_text, w.start_at + 1, 1200)),
                   w.page_number,
                   coalesce(w.source_start, w.start_at),
                   CASE WHEN w.snippet_content IS NULL
                        THEN least(length(w.document_text), w.start_at + 1200)
                        ELSE w.source_end END,
                   w.score, w.match_type
            FROM windows w
            ORDER BY w.score DESC, w.document_id;
        $body$;

        REVOKE ALL ON FUNCTION public.search_documents_hybrid(text, %s text, text, integer, integer)
            FROM PUBLIC, anon, authenticated;
        GRANT EXECUTE ON FUNCTION public.search_documents_hybrid(text, %s text, text, integer, integer)
            TO service_role;
    $ddl$, vector_params, vector_candidates, vector_sig, vector_sig);
END;
$migration$;
