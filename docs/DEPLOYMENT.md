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
4. To roll back generation, disable Sarvam and unset the Groq key. Redeploy and verify manual drafts and published reads.

## Staging access

The Render backend and the Vercel project `revize-staging` track `staging`.
Keep Vercel Authentication set to **All Deployments** so the main staging domain
also requires sign-in. Test the main domain and a direct deployment URL in a
signed-out browser. Both should redirect to Vercel before the app loads.
This gate covers the frontend only. Render, Supabase and public R2 object URLs
remain independently reachable. Use synthetic files only.

The staging-only trigger `revize_staging_registration_closed`
on `auth.users` blocks every new account, including admin provisioning and first
OAuth sign-in. Existing accounts can sign in. The app's signup form can still
show a database error. This guard is intentionally outside shared migrations.
After verifying protection and deciding to reopen registration, remove the trigger
from `auth.users` and then drop `public.revize_staging_registration_closed()`
on the staging project only.

The PDF viewer fetches R2 objects directly from the browser. On the staging
bucket, preserve existing CORS rules and allow the exact staging origin
`https://revize-staging.vercel.app` for GET and HEAD, including Range requests.
Verify the response includes the matching `Access-Control-Allow-Origin` header.
In a signed-in browser open Data Structures, Module 1, Queue Operations. Check
that the viewer reports three pages, page 2 is blank and page 3 has the worked
example. A successful server-side download alone does not test browser access.

## Signed-in document chat

Chat defaults to off. Apply the document index migrations and
`20261228000002_ai_chat.sql` before enabling it. Run the backend suite with
`AI_TEST_DATABASE_URL` pointing to a disposable local database. From `frontend`,
run `npx playwright install chromium` and `npm run test:chat`. The chat fixture
uses synthetic accounts and avoids the main test project's account seeding.

Before a pilot, obtain approval for the selected provider?s processing and 30-day inactive-chat
retention. Schedule a daily service-role call to
`supabase.rpc("purge_inactive_ai_chats", {}).execute()` and monitor its result.
This removes inactive conversations and their messages, including conversations
on current documents. Owners can delete chats immediately. Usage accounting
survives deletion. Chat sends the title, question, up to three completed
exchanges and selected passages to Groq by default or Sarvam when explicitly selected. It has no secondary provider.

Set `AI_CHAT_ENABLED=true` on the backend with the approved provider key and limits.
Deploy the updated service worker before testing private reads. Verify
`GET /api/v1/ai/status` and test one indexed and one unindexed approved document
through the staging proxy. Inspect a POST in the browser network panel to confirm
that sources and answer deltas arrive before the final event. Stop one stream,
refresh its history and confirm that partial text stays out of the next prompt.
Check that a second account cannot read or delete the conversation. Switch
`AI_CHAT_ENABLED` off to stop new generations while preserving owner reads and
deletion. Continue manual indexing during the pilot.

## Document index

Apply `20261228000000_document_index.sql` before deploying the upload handlers.
Existing unversioned chunks lose search eligibility until rebuilt. The active
generation shares `documents.ai_revision` with chat history. Offsets are zero-based
Unicode character ranges with exclusive ends within the extracted page or flat
text. A null page number means the source has no verified page.

Run from `backend` with the matching Supabase and R2 service environment. Check
the target first. Start with five synthetic files, using `--document-id` for each
if the database contains other material.

```sh
python -m scripts.backfill_document_text --limit 5 --dry-run
python -m scripts.backfill_document_text --limit 5
python -m scripts.backfill_document_chunks --limit 5 --lexical-only --dry-run
python -m scripts.backfill_document_chunks --limit 5 --lexical-only
```

Schedule the text job for missing provenance and deferred OCR with Tesseract
installed. Advance with `--after-id` past unsupported files. Use `--include-partial`
for a targeted retry. Schedule the chunk job repeatedly without a cursor for
normal operation. It uses the worker-only `INDEX_DATABASE_URL` Postgres connection
and makes no provider calls. Inspect failed counts and exit codes. Leases expire
after five minutes. After three attempts, investigate the cause and run
`--resume --document-id ID`. For a manual sweep, `--cursor ID` excludes that ID.
Use `--force` to rebuild unchanged material while retaining the active index.

Keep retired generations until the citation retention period is approved.
Preview cleanup with `--gc-after-days DAYS --dry-run` and run without
`--dry-run` only after that period. Cleanup cascades to retired chunks.
To pause indexing, stop the scheduled commands. Leave the migration in place
so approval and revision checks continue to invalidate stale evidence.

### Scheduled document index

`.github/workflows/document-index.yml` runs the worker on a standard public
GitHub Actions runner at minutes 7, 22, 37 and 52 UTC. GitHub can delay or
disable schedules after inactivity. Check the Actions tab if the last success
is more than an hour old. The job skips private repositories and forks. It
uses existing Supabase and public R2 capacity, with no paid worker, LLM or
embedding calls. Track database storage, egress and R2 requests against the
account allowances. Disable the schedule by removing the repository variable
`INDEX_TARGET`.

1. Apply `20270102000000_document_index_worker.sql` to the verified target.
   Provision the single state row as the database owner. Use the exact HTTPS
   origin without a trailing slash. For production change the target and origin.

   ```sql
   insert into public.document_index_worker_state(worker_name,target,r2_origin)
   values ('document-index','staging','https://files.example.org');
   ```

2. Create a dedicated login inheriting `revize_index_worker` with a unique
   generated password. Use a direct or session-pooled TLS connection on port
   5432 for the session lock. Never use a transaction pooler. The login needs
   no membership in service_role. The state row binds its target and origin.
3. In GitHub create `index-staging` or `index-production`, restricted to the
   `master` branch. Add environment secrets `INDEX_DATABASE_URL` and
   `R2_PUBLIC_URL`. The worker downloads only from the configured public
   origin and rejects redirects, oversized responses and missing or incorrect
   SHA-256 checksums. Use the manual authenticated backfill for legacy files
   without hashes. Never put a service key or R2 write token in this workflow.
4. Keep the workflow on `master`. Set repository variable `INDEX_STAGING_SHA`
   to a reviewed full staging commit, then set `INDEX_TARGET` to `staging`.
   Trigger a manual run on master and observe two scheduled runs before merging.
   After production provisioning and merge, switch `INDEX_TARGET` to
   `production` to use the master revision. Only one target runs at a time.

The 12-minute job processes up to five OCR and ten lexical operations. A
committed cursor advances before download, wraps in ID order and skips
unsupported files and exhausted revisions. A replacement gets fresh attempts.
Interrupted OCR consumes one attempt. Expired chunk leases are reclaimed.
Inspect aggregate job logs and the following queries as a database operator.

```sql
select last_started_at,last_finished_at,last_success_at,processed_count,
       failed_count,last_error_code,
       coalesce(last_success_at < now()-interval '1 hour',true) as overdue
from public.document_index_worker_state;
select a.document_id,a.outcome,a.attempts from public.document_ocr_attempts a
join public.documents d on d.id=a.document_id and d.ai_revision=a.source_revision
where d.status='approved';
select document_id,state,attempts from public.document_generations
where state='failed' or (state='building' and available_at<=now());
```

After correcting a source or storage problem, retry an exhausted OCR revision
by deleting its specific `document_ocr_attempts` row filtered by both
`document_id` and `source_revision`. For chunks use the manual `--resume`
command above. Verify the second idle run records zero operations. Confirm
mixed scanned and text PDFs retain physical page numbers and that replacing
or withdrawing a document immediately invalidates previous evidence.

## Related documentation

- [Environment variables](ENV_VARS.md)
- [Security and Operations](SECURITY.md)
- [Testing](TESTING.md)

## Tutor Lab

Apply `20261228000003_ai_tutor.sql` after the chat migration. Apply `20261231000002_ai_tutor_practice_limit.sql` before deploying prompt-driven Practice to support up to eight written items per turn. Run the backend suite against a disposable local database and verify the tutor routes with synthetic material. Confirm the selected provider?s processing and the pilot limits before enabling `AI_TUTOR_ENABLED`. Chat can remain disabled. Tutor requests reserve up to 6,000 input and 2,000 output tokens, with the provider dispatch checked against the fitted request. The shared student quota counts each action.

The service checks expiry at read time and clears expired sets during practice creation. Schedule the following maintenance query as database owner or service role to remove expired questions and rubrics even during idle periods.

```sql
delete from public.ai_tutor_practice_sets where expires_at <= statement_timestamp();
```

Keep `AI_GRADING_ENABLED` off until reviewers have checked at least 30 rubric-scored responses, including partial and adversarial answers, with at least 80% within one point of consensus. Review generated MCQs for ambiguous choices. Disable grading independently if quality drops. Disable Tutor Lab to stop all three actions. Neither switch affects published materials or existing study progress.

## Sarvam rollout

1. Keep Groq configured. Apply the PR6 migrations through `20261229000001_search_excerpt_windows.sql`, then `20261229000002_sarvam_admission.sql` and `20261229000003_sarvam_vectors.sql`. The last migration needs pgvector to install the semantic branch. Existing vectors are retained separately. If pgvector was absent, apply the vector migration after installing it.
2. Deploy the API and frontend together so the chat and tutor disclosures match the selected provider. Remove retired `LLM_FALLBACK_*`, `AI_FALLBACK_*`, `EMBEDDINGS_API_KEY`, `EMBEDDINGS_BASE_URL`, `EMBEDDINGS_MODEL`, `EMBEDDINGS_DIMENSIONS` and both USD embedding limits. Preserve `LLM_GROQ_MODEL_*`. The `openai/` prefix identifies the model on Groq.
3. Set `SARVAM_API_KEY`, `SARVAM_ENABLED=true` and both positive INR budgets from [the environment guide](ENV_VARS.md). Start with `SARVAM_TASKS=["summary"]` on staging and a synthetic document. Verify a valid draft, usage, and rejection at the cap. Select chat or tutor tasks only after testing their output and approving the provider for student data. Keep grading on its calibrated model.
4. Budget calculations use the higher text rate for all text tokens and keep the reservation when usage is unknown. Sarvam usage has no USD estimate. These ceilings cover calls recorded in this database only. Use identical ceilings on the API and worker and split available credit across independent databases. Check remaining credits in Sarvam. HTTP 402 pauses Sarvam locally for five minutes.
5. To roll back, set `SARVAM_ENABLED=false` on API and worker. Text routes return to Groq and search returns keyword matches. Keep the migrations and billing history.

## Optional semantic search

Apply `20261228000004_hybrid_search.sql` for global `query_embedding` admission and the bug-fixed `search_documents_hybrid` RPC. Apply `20261229000000_optional_vector_search.sql` only on PostgreSQL/Supabase databases where `pgvector` is available (fresh lexical-only installs skip it cleanly).

Backfilling requires the same Sarvam settings as the API, `EMBEDDINGS_ENABLED=true`, and `INDEX_DATABASE_URL` in the indexing environment. Use the same Supabase project for admission and indexing. Rebuild from approved chunks with the new model before enabling paid search. Run from `backend`. The second command spends credits.

```sh
python -m scripts.backfill_document_embeddings --limit 5 --dry-run
python -m scripts.backfill_document_embeddings --limit 5 --confirm-paid
```

Set the backend-only `AI_SEARCH_PILOT_USER_IDS` to a JSON array of approved pilot account UUIDs. The default `[]` prevents all paid query embeddings. Accounts outside the list receive ordinary keyword results. The list does not authorize or restrict the separate backfill CLI.

Before enabling `AI_HYBRID_SEARCH_ENABLED=true` or `EMBEDDINGS_ENABLED=true` for pilot users:

1. Run `EXPLAIN ANALYZE` on `search_documents_hybrid` against representative staging data to verify the partial HNSW cosine index is used and compare filtered recall against an exact sequential scan.
2. Evaluate keyword vs hybrid retrieval on the 10-document / 40 answerable + 10 unanswerable benchmark plus cross-document paraphrase queries. Require at least two additional hits on the 40 answerable questions (or documented paraphrase gains without exact-match regression) and record cost per search and p95 latency.
3. Verify the default signed-out Command Palette path still sends only `GET /api/v1/documents/search` and never calls `/api/v1/ai/search/hybrid`.

To roll back, set `AI_HYBRID_SEARCH_ENABLED=false` and/or `EMBEDDINGS_ENABLED=false`. Ordinary search remains unaffected, and exhausted or failing embeddings degrade automatically to keyword mode.

## Admin triage

Apply `20261230000001_admin_triage.sql` after the earlier AI migrations. Run `supabase/tests/ai_triage.sql` on a disposable migrated database. Deploy the API and inbox with `AI_TRIAGE_ENABLED=false`. Verify admin MFA, pending-document isolation, extraction diagnostics and duplicate results on synthetic uploads. Confirm that the selected processor may receive pending material before enabling `AI_TRIAGE_ENABLED=true` on the backend. Triage shares the admin generation allowance. Set the flag back to false to stop new classification requests while preserving suggestions and local checks.

The duplicate thresholds use labeled synthetic pairs in `backend/tests/test_ai_duplicates.py`. Check representative approved copies, revisions and distinct materials before relying on the ranking in a pilot.
