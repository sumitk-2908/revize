-- AI storage and observability tables for fresh installations.
-- The forward storage migration defines retrieval and history RPCs for both
-- this lexical-only baseline and databases with the original vector handoff.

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
    embedding_model text,
    created_at      timestamptz NOT NULL DEFAULT timezone('utc', now()),

    CONSTRAINT document_chunks_doc_idx_key UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS document_chunks_document_id_idx
    ON public.document_chunks (document_id);

CREATE INDEX IF NOT EXISTS document_chunks_tsv_idx
    ON public.document_chunks USING gin (tsv);

ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.document_chunks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_chunks TO service_role;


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

REVOKE ALL ON public.ai_chat_sessions, public.ai_chat_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chat_sessions, public.ai_chat_messages TO service_role;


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
