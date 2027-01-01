BEGIN;
SET LOCAL plpgsql.check_asserts = on;

SELECT '1..4';

INSERT INTO auth.users (id, email) VALUES
    ('ad000000-0000-4000-8000-000000000001', 'ai-storage-a@example.invalid'),
    ('ad000000-0000-4000-8000-000000000002', 'ai-storage-b@example.invalid');
INSERT INTO public.admins (user_id, email) VALUES
    ('ad000000-0000-4000-8000-000000000002', 'ai-storage-b@example.invalid');

INSERT INTO public.documents (id, title, category, file_url, subject, status, content_text) VALUES
    (-2601, 'Storage fixture A', 'notes', 'https://example.invalid/a', 'AI Storage Fixture', 'approved', 'Current body'),
    (-2602, 'Storage fixture B', 'notes', 'https://example.invalid/b', 'AI Storage Fixture', 'pending', 'Cantor'),
    (-2603, 'Storage fixture C', 'notes', 'https://example.invalid/c', 'AI Storage Fixture', 'approved', 'Current body');

INSERT INTO public.document_chunks (document_id, chunk_index, page_number, content, source_revision)
SELECT id, 0, 3, 'Cantor approved or pending chunk', ai_revision
FROM public.documents WHERE id IN (-2601, -2602)
UNION ALL
SELECT -2603, 0, 5, 'Cantor chunk from legacy handoff', NULL;

CREATE FUNCTION pg_temp.assert_browser_ai_denied()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    target regclass;
    action text;
BEGIN
    FOREACH target IN ARRAY ARRAY[
        'public.document_chunks'::regclass, 'public.ai_chat_sessions'::regclass,
        'public.ai_chat_messages'::regclass, 'public.document_ai_triage'::regclass,
        'public.ai_usage_logs'::regclass, 'public.ai_requests'::regclass, 'public.ai_dispatches'::regclass
    ]
    LOOP
        FOREACH action IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
        LOOP
            ASSERT NOT has_table_privilege(current_user, target, action), target::text || ' ' || action;
        END LOOP;

        BEGIN
            EXECUTE format('SELECT * FROM %s', target);
            RAISE EXCEPTION 'table readable by %: %', current_user, target;
        EXCEPTION WHEN insufficient_privilege THEN
            NULL;
        END;
    END LOOP;

    ASSERT NOT EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'purge_stale_ai_sessions', 'ai_transition', 'get_ai_usage_summary', 'match_document_chunks', 'hybrid_search_documents', 'create_ai_chat_session',
            'list_ai_chat_sessions', 'list_ai_chat_messages', 'append_ai_chat_message', 'delete_ai_chat_session'
          )
          AND has_function_privilege(current_user, p.oid, 'EXECUTE')
    ), 'browser role can execute an AI storage RPC';

    BEGIN
        PERFORM 1 FROM public.match_document_chunks(-2601, 'cantor');
        RAISE EXCEPTION 'retrieval RPC callable by %', current_user;
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM 1 FROM public.list_ai_chat_sessions('ad000000-0000-4000-8000-000000000001', -2601);
        RAISE EXCEPTION 'history RPC callable by %', current_user;
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END;
$$;

SET LOCAL ROLE anon;
DO $$ BEGIN PERFORM pg_temp.assert_browser_ai_denied(); END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
    PERFORM pg_temp.assert_browser_ai_denied();
    PERFORM set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}', true);
    PERFORM pg_temp.assert_browser_ai_denied();
    PERFORM set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
    PERFORM pg_temp.assert_browser_ai_denied();
END;
$$;
RESET ROLE;
SELECT 'ok 1 - anonymous, student and admin roles lack direct AI storage access';

SET LOCAL ROLE service_role;
DO $$
DECLARE
    hit record;
    hit_count integer;
    vector_schema text;
    embedding_text text := '[1,' || repeat('0,', 1534) || '0]';
BEGIN
    SELECT * INTO STRICT hit FROM public.match_document_chunks(-2601, 'cantor');
    ASSERT hit.match_type = 'keyword' AND hit.page_number = 3, 'approved and current chunk should match';

    ASSERT NOT EXISTS (SELECT 1 FROM public.match_document_chunks(-2602, 'cantor')), 'pending chunk matched';
    ASSERT NOT EXISTS (SELECT 1 FROM public.match_document_chunks(-2603, 'cantor')), 'legacy chunk matched';

    SELECT * INTO STRICT hit FROM public.hybrid_search_documents('cantor', p_subject => 'AI Storage Fixture');
    ASSERT hit.document_id = -2601 AND hit.page_number = 3 AND hit.snippet LIKE 'Cantor approved%',
        'expected the approved current chunk and its page';
    ASSERT NOT EXISTS (SELECT 1 FROM public.hybrid_search_documents('cantor', p_category => 'pyq')),
        'category filter leaked results';

    -- Fresh installs add the embedding column after these two RPCs are defined.
    -- Only databases with embeddings at AI storage migration time accept vectors here.
    IF to_regprocedure('public.match_document_chunks(integer,text,integer,integer)') IS NOT NULL THEN
        ASSERT to_regprocedure('public.hybrid_search_documents(text,text,text,integer,integer)') IS NOT NULL,
            'expected both legacy search functions to use lexical signatures';
    ELSE
        SELECT n.nspname INTO STRICT vector_schema
        FROM pg_catalog.pg_extension e
        JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'vector';

        EXECUTE format(
            'UPDATE public.document_chunks SET embedding = %L::%I.vector WHERE document_id IN (-2601, -2602, -2603)',
            embedding_text, vector_schema
        );
        EXECUTE format(
            'SELECT * FROM public.match_document_chunks(-2601, %L, %L::%I.vector)',
            'cantor', embedding_text, vector_schema
        ) INTO STRICT hit;
        ASSERT hit.page_number = 3 AND hit.match_type = 'hybrid';

        EXECUTE format(
            'SELECT count(*) FROM public.match_document_chunks(-2602, NULL, %L::%I.vector)',
            embedding_text, vector_schema
        ) INTO hit_count;
        ASSERT hit_count = 0, 'pending vector matched';

        EXECUTE format(
            'SELECT * FROM public.hybrid_search_documents(NULL, %L::%I.vector, p_subject => %L)',
            embedding_text, vector_schema, 'AI Storage Fixture'
        ) INTO STRICT hit;
        ASSERT hit.document_id = -2601 AND hit.page_number = 3 AND hit.match_type = 'semantic',
            'expected only the active approved vector hit';
    END IF;
END;
$$;
SELECT 'ok 2 - retrieval filters pending and legacy data and preserves matching citation metadata';

DO $$
DECLARE
    owner_id constant uuid := 'ad000000-0000-4000-8000-000000000001';
    other_id constant uuid := 'ad000000-0000-4000-8000-000000000002';
    original_revision uuid;
    next_revision uuid;
    session_uuid uuid;
    message_uuid uuid;
    pending_revision uuid;
BEGIN
    SELECT ai_revision INTO STRICT original_revision FROM public.documents WHERE id = -2601;
    SELECT ai_revision INTO STRICT pending_revision FROM public.documents WHERE id = -2602;
    ASSERT NOT EXISTS (SELECT 1 FROM public.create_ai_chat_session(owner_id, -2602, pending_revision)),
        'created history for a pending document';
    SELECT id INTO STRICT session_uuid FROM public.create_ai_chat_session(owner_id, -2601, original_revision);
    SELECT id INTO STRICT message_uuid
        FROM public.append_ai_chat_message(owner_id, -2601, session_uuid, original_revision, 'user', 'Fixture question');
    ASSERT EXISTS (SELECT 1 FROM public.list_ai_chat_sessions(owner_id, -2601) WHERE id = session_uuid);
    ASSERT EXISTS (SELECT 1 FROM public.list_ai_chat_messages(owner_id, -2601, session_uuid) WHERE id = message_uuid);
    ASSERT NOT EXISTS (SELECT 1 FROM public.list_ai_chat_sessions(other_id, -2601));
    ASSERT NOT EXISTS (SELECT 1 FROM public.list_ai_chat_messages(other_id, -2601, session_uuid));
    ASSERT NOT EXISTS (SELECT 1 FROM public.list_ai_chat_messages(owner_id, -2602, session_uuid));
    ASSERT NOT EXISTS (
        SELECT 1 FROM public.append_ai_chat_message(other_id, -2601, session_uuid, original_revision, 'user', 'Wrong actor')
    );
    ASSERT NOT public.delete_ai_chat_session(other_id, -2601, session_uuid);
    ASSERT NOT public.delete_ai_chat_session(owner_id, -2602, session_uuid);

    UPDATE public.documents SET title = 'Metadata edit', ai_revision = gen_random_uuid() WHERE id = -2601;
    ASSERT (SELECT ai_revision = original_revision FROM public.documents WHERE id = -2601),
        'metadata edit or explicit revision change rotated the source';

    UPDATE public.documents SET content_text = 'Changed extraction' WHERE id = -2601
    RETURNING ai_revision INTO next_revision;
    ASSERT next_revision <> original_revision, 'content update failed to rotate source';
    ASSERT NOT EXISTS (SELECT 1 FROM public.match_document_chunks(-2601, 'cantor'));
    ASSERT NOT EXISTS (SELECT 1 FROM public.hybrid_search_documents('cantor', p_subject => 'AI Storage Fixture'));
    ASSERT NOT EXISTS (SELECT 1 FROM public.list_ai_chat_sessions(owner_id, -2601));
    ASSERT NOT EXISTS (SELECT 1 FROM public.list_ai_chat_messages(owner_id, -2601, session_uuid));
    ASSERT NOT EXISTS (
        SELECT 1 FROM public.append_ai_chat_message(owner_id, -2601, session_uuid, original_revision, 'user', 'Stale request')
    );
    ASSERT NOT EXISTS (
        SELECT 1 FROM public.append_ai_chat_message(owner_id, -2601, session_uuid, next_revision, 'user', 'Stale session')
    );
    ASSERT public.delete_ai_chat_session(owner_id, -2601, session_uuid), 'owner cannot delete stale history';
    ASSERT NOT EXISTS (SELECT 1 FROM public.ai_chat_messages WHERE id = message_uuid), 'message did not cascade';

    UPDATE public.documents SET file_url = 'https://example.invalid/replaced' WHERE id = -2601
    RETURNING ai_revision INTO original_revision;
    ASSERT original_revision <> next_revision, 'file replacement failed to rotate source';
END;
$$;
SELECT 'ok 3 - current history is owner scoped and the owner can delete stale history';

DO $$
DECLARE
    owner_id constant uuid := 'ad000000-0000-4000-8000-000000000001';
    current_revision uuid;
    session_uuid uuid;
BEGIN
    SELECT ai_revision INTO STRICT current_revision FROM public.documents WHERE id = -2601;
    SELECT id INTO STRICT session_uuid FROM public.create_ai_chat_session(owner_id, -2601, current_revision);
    UPDATE public.document_chunks SET source_revision = current_revision WHERE document_id = -2601;
    UPDATE public.documents SET status = 'rejected' WHERE id = -2601;

    ASSERT NOT EXISTS (SELECT 1 FROM public.match_document_chunks(-2601, 'cantor'));
    ASSERT NOT EXISTS (SELECT 1 FROM public.hybrid_search_documents('cantor', p_subject => 'AI Storage Fixture'));
    ASSERT NOT EXISTS (SELECT 1 FROM public.list_ai_chat_sessions(owner_id, -2601));
    ASSERT NOT EXISTS (SELECT 1 FROM public.list_ai_chat_messages(owner_id, -2601, session_uuid));
    ASSERT NOT EXISTS (
        SELECT 1 FROM public.append_ai_chat_message(owner_id, -2601, session_uuid, current_revision, 'user', 'Withdrawn')
    );
    ASSERT public.delete_ai_chat_session(owner_id, -2601, session_uuid), 'owner cannot delete withdrawn history';

    SELECT ai_revision INTO STRICT current_revision FROM public.documents WHERE id = -2603;
    SELECT id INTO STRICT session_uuid FROM public.create_ai_chat_session(owner_id, -2603, current_revision);
    DELETE FROM public.documents WHERE id = -2603;
    ASSERT NOT EXISTS (SELECT 1 FROM public.ai_chat_sessions WHERE id = session_uuid), 'session did not cascade';
    ASSERT NOT EXISTS (SELECT 1 FROM public.document_chunks WHERE document_id = -2603), 'chunk did not cascade';
END;
$$;
RESET ROLE;
SELECT 'ok 4 - withdrawal blocks retrieval and history access and document deletion cascades';

ROLLBACK;
