-- The pre-launch document comments were test fixtures. Keep their empty
-- tables for compatibility, but prevent older clients from posting to them.
revoke all on public.document_comments, public.comment_flags from public, anon, authenticated;
-- Their test reports are removed by comment_flags.comment_id ON DELETE CASCADE.
delete from public.document_comments;
