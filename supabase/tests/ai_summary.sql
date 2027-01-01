BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL TIME ZONE 'UTC';

SELECT '1..3';

SET LOCAL ROLE anon;
DO $$
BEGIN
    ASSERT NOT has_function_privilege(current_user, 'public.get_ai_usage_summary(integer)', 'EXECUTE');
END;
$$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    ASSERT NOT has_function_privilege(current_user, 'public.get_ai_usage_summary(integer)', 'EXECUTE');
END;
$$;
RESET ROLE;
SELECT 'ok 1 - only the API server role can query AI usage';

SET LOCAL ROLE service_role;
CREATE TEMP TABLE ai_summary_baseline AS
SELECT public.get_ai_usage_summary(7) AS week, public.get_ai_usage_summary(90) AS quarter;

INSERT INTO public.ai_requests (
    id, actor_id, client_request_id, feature, allowance, fingerprint, day_start,
    month_start, reserved_tokens, charged_tokens, state, created_at, expires_at,
    latency_ms, first_token_ms
)
SELECT
    id::uuid, gen_random_uuid(), gen_random_uuid(), 'summary', 'admin', 'fixture', day::date,
    date_trunc('month', day)::date, reserved, charged, state, day, now() + interval '3 minutes',
    latency_ms, first_token_ms
FROM (VALUES
    ('ac000000-0000-4000-8000-000000000001', now(), 0, 200, 'success', 100, 20),
    ('ac000000-0000-4000-8000-000000000002', now(), 0, 130, 'error', 110, NULL),
    ('ac000000-0000-4000-8000-000000000003', now(), 10, 0, 'reserved', NULL, NULL),
    ('ac000000-0000-4000-8000-000000000004', now(), 0, 0, 'rate_limited', NULL, NULL),
    ('ac000000-0000-4000-8000-000000000005', now() - interval '45 days', 0, 610, 'success', 200, 40)
) fixture(id, day, reserved, charged, state, latency_ms, first_token_ms);

INSERT INTO public.ai_dispatches (request_id, attempt_number, provider, model, tokens, ceiling_rate)
VALUES
    ('ac000000-0000-4000-8000-000000000001', 1, 'summary-fixture-primary', 'fixture', 100, 0),
    ('ac000000-0000-4000-8000-000000000001', 2, 'summary-fixture-alternate', 'fixture', 100, 1),
    ('ac000000-0000-4000-8000-000000000002', 1, 'summary-fixture-primary', 'fixture', 60, 0),
    ('ac000000-0000-4000-8000-000000000002', 2, 'summary-fixture-alternate', 'fixture', 70, 1);

INSERT INTO public.ai_usage_logs (
    request_id, attempt_number, feature, provider, model, status, is_fallback, error_code,
    usage_source, price_version, estimated_cost_usd
)
VALUES
    ('ac000000-0000-4000-8000-000000000001', 1, 'summary', 'summary-fixture-primary',
        'fixture', 'rate_limited', false, 'rate_limited', 'unknown', NULL, NULL),
    ('ac000000-0000-4000-8000-000000000001', 2, 'summary', 'summary-fixture-alternate',
        'fixture', 'success', true, NULL, 'provider', CURRENT_DATE, 0.002),
    ('ac000000-0000-4000-8000-000000000002', 2, 'summary', 'summary-fixture-alternate',
        'fixture', 'error', true, 'sensitive provider message', 'unknown', NULL, NULL),
    (NULL, NULL, 'summary', 'summary-fixture-legacy',
        'fixture', 'fallback', false, NULL, NULL, NULL, 0.004);

DO $$
DECLARE
    baseline jsonb := (SELECT week FROM ai_summary_baseline);
    report jsonb := public.get_ai_usage_summary(7);
    expected_alternate jsonb := '{"provider":"summary-fixture-alternate","model":"fixture",
        "attempts":2,"failures":1,"throttles":0,"successful_fallbacks":1}';
BEGIN
    ASSERT (report #>> '{totals,actions}')::integer = (baseline #>> '{totals,actions}')::integer + 4;
    ASSERT (report #>> '{totals,attempts}')::integer = (baseline #>> '{totals,attempts}')::integer + 5;
    ASSERT (report #>> '{totals,successful_fallbacks}')::integer =
        (baseline #>> '{totals,successful_fallbacks}')::integer + 1;
    ASSERT (report #>> '{totals,failed_attempts}')::integer =
        (baseline #>> '{totals,failed_attempts}')::integer + 1;
    ASSERT (report #>> '{totals,throttled_actions}')::integer =
        (baseline #>> '{totals,throttled_actions}')::integer + 1;
    ASSERT report->'by_provider' @> jsonb_build_array(expected_alternate);
    ASSERT report->'recent_errors' @> '[{"request_id":"ac000000-0000-4000-8000-000000000002",
        "code":"unknown_error"}]'::jsonb;
    ASSERT report::text NOT LIKE '%sensitive provider message%';
END;
$$;
SELECT 'ok 2 - linked requests deduplicate attempts and retain safe outcome details';

DO $$
DECLARE
    baseline jsonb := (SELECT week FROM ai_summary_baseline);
    baseline_quarter jsonb := (SELECT quarter FROM ai_summary_baseline);
    report jsonb := public.get_ai_usage_summary(7);
    quarter jsonb := public.get_ai_usage_summary(90);
BEGIN
    ASSERT jsonb_array_length(report->'daily') = 7;
    ASSERT jsonb_array_length(public.get_ai_usage_summary(30)->'daily') = 30;
    ASSERT jsonb_array_length(quarter->'daily') = 90;
    ASSERT (quarter #>> '{totals,actions}')::integer = (baseline_quarter #>> '{totals,actions}')::integer + 5;
    ASSERT (report #>> '{monthly,charged_tokens}')::integer =
        (baseline #>> '{monthly,charged_tokens}')::integer + 330;
    ASSERT (report #>> '{monthly,reserved_tokens}')::integer =
        (baseline #>> '{monthly,reserved_tokens}')::integer + 10;
    ASSERT report->'monthly' = quarter->'monthly';
    ASSERT (report #>> '{daily,-1,estimated_cost_usd}')::numeric =
        coalesce((baseline #>> '{daily,-1,estimated_cost_usd}')::numeric, 0) + 0.002;
    ASSERT (report #>> '{daily,-1,unpriced_attempts}')::integer =
        (baseline #>> '{daily,-1,unpriced_attempts}')::integer + 4;
END;
$$;
SELECT 'ok 3 - UTC windows and coverage preserve monthly consumption and unknown costs';

ROLLBACK;
