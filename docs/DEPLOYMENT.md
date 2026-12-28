# Deployment

> **Deployment certainty:** Statements marked **Detected** are supported directly by repository configuration or source. Statements marked **Likely** are deployment recommendations inferred from existing URLs and integration points, not guaranteed infrastructure.

## Supabase — Detected

Supabase is directly represented by the migrations, local configuration, Auth clients, RLS policies, Realtime usage, and seed data. For a hosted project:

1. Create a Supabase project.
2. Apply the files under `supabase/migrations/` using the Supabase CLI or your migration workflow.
3. Configure Auth providers and redirect URLs for the frontend, including email/password and Google OAuth if used.
4. Configure TOTP MFA for administrator accounts.
5. Set the hosted Supabase URL and anon/server keys in the corresponding frontend and backend environments.
6. Review RLS and admin policies before exposing the project publicly.

## Cloudflare R2 — Detected

FastAPI uses the S3-compatible R2 API for uploaded files and thumbnails. Create a bucket and a scoped R2 API token, configure a public/custom file URL, and set all five `R2_*` variables. The backend enforces a per-type upload limit (75 MB at the highest) and avoids deleting URLs that are outside the configured R2 public domain, which protects legacy Supabase Storage URLs.

## FastAPI host — Likely Render-compatible

The backend contains comments referencing Render and CORS/CSP allowlists containing Render URLs. This is a deployment signal, not a repository-provided deployment manifest. A compatible host should:

1. Install `backend/requirements.txt`.
2. Expose the required backend variables.
3. Run `uvicorn app.main:app --host 0.0.0.0 --port $PORT` or the host's equivalent start command.
4. Permit the deployed frontend origin in `CORS_ORIGINS`.
5. Verify `/health` after deployment.

## Next.js host — Likely Vercel-compatible

The frontend contains detected Vercel production/preview URLs and is compatible with a standard Next.js deployment. Configure the frontend environment variables in the hosting provider, run `npm run build`, and verify that the deployed API URL, Supabase redirect URLs, CSP origins, sitemap, PWA assets, and OAuth callbacks match the deployment domains.

CI runs frontend lint, type checks and build, plus backend compilation and pytest. Deployment and live browser checks remain separate.

## AI storage and admission rollout

1. Compare `supabase migration list` separately for staging and production using their authorized project links. Check previous grants and audit exposure before ingesting anything. Count chunks by approval and review any access to unapproved material without exporting text. Verify the vector namespace, installed version and HNSW index validity where applicable.
2. Fresh installations use the lexical December 26 baseline. If version `20261226000000` is already recorded, leave it applied. Run only the pending December 27 corrections in order, starting with storage privileges. Existing chunks and conversations with unknown provenance remain hidden until reviewed. Never stamp legacy data with the current revision. No remote migration is part of a local rehearsal.
3. Run `python -m pytest -q` from backend with both requirements files and `AI_TEST_DATABASE_URL` pointing at a **disposable migrated local** PostgreSQL or Supabase database. Database tests create synthetic records, switch roles and start two Python processes. Without this variable the integration tests skip.
4. With the deployed backend client verify `supabase.rpc("ai_transition", {"p_op": "reconcile", "p_data": {}}).execute().data` returns `{"ok": true}`. This requires the effective service role and releases expired holds. Every transition also reconciles expiry. Schedule reconciliation during idle periods and call `purge_stale_ai_sessions(p_before)` with the approved retention cutoff for inactive stale or withdrawn sessions. Do not invent a production retention period.
5. Verify actual Groq limits, model groups, reset headers, split rates, list prices and external usage. Leave capacity for other consumers. Subtract pre-cutover usage from the first month's available budget since the new ledger starts at rollout. Set trusted proxy addresses in the ASGI server only. Disable paid calls first on rollback and retain the restrictive grants and ledger.

## Curated AI cutover

1. Provision a dedicated `GROQ_API_KEY` on the backend. Copy only verified Groq model IDs into `LLM_GROQ_MODEL_FAST` and `LLM_GROQ_MODEL_STRONG`. Never reuse a generic provider key. Leave external fallback disabled pending privacy, quality, contract and cost review.
2. Check both IDs against the Groq account. With synthetic text, verify a strict summary and quiz, incremental chat delivery, final usage and draft review. Confirm the usage log migration is present before relying on telemetry.
3. After cutover remove `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL_FAST`, `LLM_MODEL_STRONG` and `LLM_MAX_INPUT_CHARS` from the deployment. The application ignores these settings.
4. To roll back generation, disable fallback and unset the Groq key. Redeploy and verify manual drafts and published reads.

## Related documentation

- [Environment variables](ENV_VARS.md)
- [Security and Operations](SECURITY.md)
- [Testing](TESTING.md)
