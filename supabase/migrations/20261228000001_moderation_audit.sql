-- Both moderation endpoints allow staff to move a document back to review.
alter table public.admin_audit_log
    drop constraint admin_audit_log_action_check,
    add constraint admin_audit_log_action_check check (
        action in ('approve', 'reject', 'return_to_pending', 'delete', 'dismiss_flags', 'ai_publish')
    );
