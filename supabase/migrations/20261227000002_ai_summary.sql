CREATE INDEX ai_requests_created_at_idx ON public.ai_requests (created_at);
CREATE INDEX ai_dispatches_created_at_idx ON public.ai_dispatches (created_at);

CREATE OR REPLACE FUNCTION public.get_ai_usage_summary(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    WITH bounds AS (
        SELECT
            CASE WHEN p_days IN (7, 30, 90) THEN p_days ELSE 30 END AS days,
            (now() AT TIME ZONE 'UTC')::date AS today,
            date_trunc('month', now() AT TIME ZONE 'UTC')::date AS month_start
    ),
    window_start AS (
        SELECT *, today - (days - 1) AS start_day FROM bounds
    ),
    actions AS (
        SELECT r.id, r.feature, r.state, r.first_token_ms, r.latency_ms
        FROM public.ai_requests r, window_start b
        WHERE r.created_at >= b.start_day::timestamp AT TIME ZONE 'UTC'
          AND r.created_at <= now()
    ),
    attempts AS (
        -- The dispatch ledger preserves attempts even when the usage write fails.
        SELECT
            a.id, d.request_id, d.provider, d.model, a.status, a.is_fallback,
            a.error_code, d.created_at, a.usage_source,
            CASE WHEN a.price_version IS NOT NULL THEN a.estimated_cost_usd END AS cost
        FROM public.ai_dispatches d
        LEFT JOIN public.ai_usage_logs a
            ON a.request_id = d.request_id AND a.attempt_number = d.attempt_number
        CROSS JOIN window_start b
        WHERE d.created_at >= b.start_day::timestamp AT TIME ZONE 'UTC'
          AND d.created_at <= now()

        UNION ALL

        -- Historical rows have no logical request or exact price version.
        SELECT
            a.id, a.request_id, a.provider, a.model,
            CASE WHEN a.status = 'fallback' AND a.error_code IS NOT NULL THEN 'error' ELSE a.status END,
            false AS is_fallback, a.error_code, a.created_at, a.usage_source, NULL::numeric AS cost
        FROM public.ai_usage_logs a, window_start b
        WHERE a.request_id IS NULL
          AND a.created_at >= b.start_day::timestamp AT TIME ZONE 'UTC'
          AND a.created_at <= now()
    ),
    action_totals AS (
        SELECT
            count(*) AS actions,
            count(*) FILTER (WHERE state = 'success') AS successful_actions,
            count(*) FILTER (WHERE state = 'error') AS failed_actions,
            count(*) FILTER (WHERE state = 'rate_limited') AS throttled_actions,
            count(*) FILTER (WHERE state IN ('cancelled', 'interrupted')) AS interrupted_actions,
            count(*) FILTER (
                WHERE state = 'success' AND EXISTS (
                    SELECT 1 FROM public.ai_usage_logs a
                    WHERE a.request_id = actions.id AND a.is_fallback AND a.status = 'success'
                )
            ) AS successful_fallbacks,
            round(percentile_cont(0.5) WITHIN GROUP (ORDER BY first_token_ms)
                FILTER (WHERE state = 'success'))::integer AS first_token_p50_ms,
            round(percentile_cont(0.95) WITHIN GROUP (ORDER BY first_token_ms)
                FILTER (WHERE state = 'success'))::integer AS first_token_p95_ms,
            round(percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms)
                FILTER (WHERE state = 'success'))::integer AS latency_p50_ms,
            round(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)
                FILTER (WHERE state = 'success'))::integer AS latency_p95_ms
        FROM actions
    ),
    attempt_totals AS (
        SELECT
            count(*) AS attempts,
            count(*) FILTER (WHERE request_id IS NULL) AS legacy_attempts,
            count(*) FILTER (WHERE status = 'error') AS failed_attempts,
            count(*) FILTER (WHERE status = 'rate_limited') AS throttled_attempts,
            count(*) FILTER (WHERE cost IS NOT NULL) AS priced_attempts,
            count(*) FILTER (WHERE usage_source = 'provider') AS reported_usage_attempts
        FROM attempts
    ),
    by_feature AS (
        SELECT feature, count(*) AS actions FROM actions GROUP BY feature
    ),
    by_provider AS (
        SELECT
            provider, model, count(*) AS attempts,
            count(*) FILTER (WHERE status = 'error') AS failures,
            count(*) FILTER (WHERE status = 'rate_limited') AS throttles,
            count(*) FILTER (WHERE is_fallback AND status = 'success') AS successful_fallbacks
        FROM attempts
        GROUP BY provider, model
    ),
    daily_attempts AS (
        SELECT
            (created_at AT TIME ZONE 'UTC')::date AS day,
            sum(cost) AS estimated_cost_usd,
            count(*) FILTER (WHERE cost IS NULL) AS unpriced_attempts
        FROM attempts
        GROUP BY 1
    ),
    daily AS (
        SELECT
            b.start_day + d.offset_days AS day,
            a.estimated_cost_usd,
            coalesce(a.unpriced_attempts, 0) AS unpriced_attempts
        FROM window_start b
        CROSS JOIN LATERAL generate_series(0, b.days - 1) AS d(offset_days)
        LEFT JOIN daily_attempts a ON a.day = b.start_day + d.offset_days
    ),
    monthly AS (
        SELECT
            b.month_start,
            coalesce(sum(r.charged_tokens), 0) AS charged_tokens,
            coalesce(sum(r.reserved_tokens) FILTER (WHERE r.state IN ('reserved', 'dispatched')), 0) AS reserved_tokens
        FROM bounds b
        LEFT JOIN public.ai_requests r ON r.month_start = b.month_start
        GROUP BY b.month_start
    ),
    recent_errors AS (
        SELECT
            request_id,
            CASE
                WHEN error_code IN ('cancelled', 'interrupted', 'timeout', 'unavailable', 'rate_limited',
                                    'rejected', 'invalid_output', 'truncated', 'quota_exceeded', 'budget_exceeded')
                THEN error_code
                WHEN status IN ('rate_limited', 'cancelled', 'interrupted') THEN status
                ELSE 'unknown_error'
            END AS code,
            created_at,
            id
        FROM attempts
        WHERE status IN ('error', 'rate_limited', 'cancelled', 'interrupted')
        ORDER BY created_at DESC, id DESC
        LIMIT 15
    )
    SELECT jsonb_build_object(
        'days', bounds.days,
        'generated_at', now(),
        'coverage_started_at', (SELECT min(created_at) FROM public.ai_requests),
        'totals', to_jsonb(action_totals) || to_jsonb(attempt_totals),
        'by_feature', coalesce(
            (SELECT jsonb_agg(f ORDER BY f.actions DESC, f.feature) FROM by_feature f), '[]'::jsonb
        ),
        'by_provider', coalesce(
            (SELECT jsonb_agg(p ORDER BY p.attempts DESC, p.provider, p.model) FROM by_provider p), '[]'::jsonb
        ),
        'daily', (SELECT jsonb_agg(d ORDER BY d.day) FROM daily d),
        'monthly', (SELECT to_jsonb(m) FROM monthly m),
        'recent_errors', coalesce((
            SELECT jsonb_agg(jsonb_build_object('request_id', request_id, 'code', code)
                ORDER BY created_at DESC, id DESC)
            FROM recent_errors
        ), '[]'::jsonb)
    )
    FROM bounds CROSS JOIN action_totals CROSS JOIN attempt_totals;
$$;

REVOKE ALL ON FUNCTION public.get_ai_usage_summary(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_usage_summary(integer) TO service_role;
