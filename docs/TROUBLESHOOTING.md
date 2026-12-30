# Troubleshooting

## The backend exits with a missing Supabase variable

Set `SUPABASE_URL` and `SUPABASE_KEY` before importing the API. Also provide `DATABASE_URL` and `SECRET_KEY`, which are required by the Pydantic settings model.

## Uploads fail while browsing works

Browsing can use Supabase directly, while uploads require FastAPI and R2. Confirm `NEXT_PUBLIC_API_URL`, all five `R2_*` variables, the bucket public URL, and backend CORS configuration. Check the FastAPI console and `/health` response.

## The frontend cannot call the API

Confirm the API is running on port 8000, `NEXT_PUBLIC_API_URL` has no incorrect path suffix, and the frontend origin is present in backend `CORS_ORIGINS`. Restart Next.js after changing `.env.local`.

## Admin pages redirect to the home page

The signed-in user must exist in the Supabase `admins` table. The internal admin routes additionally require a current AAL2 session; complete TOTP setup and verification through `/portal-admin`.

## Playwright tests skip user setup

Ensure `frontend/.env.local` contains `NEXT_PUBLIC_SUPABASE_URL` and either `SUPABASE_SERVICE_ROLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY`. The global setup logs a warning and skips seeding when credentials are absent.

## PWA changes do not appear in development

The PWA plugin is disabled in development and enabled for production builds. Use `npm run build` followed by `npm run start` to validate the production service worker and offline fallback.

## FAQ

### Is every uploaded document public immediately?

No. Student uploads are forced to `pending` and require administrator moderation before public discovery.

### Does the application store uploaded files in Supabase Storage?

The current backend uses Cloudflare R2 for new file and thumbnail uploads. Legacy database URLs outside the configured R2 public URL are intentionally protected from deletion.

### Is an OpenAI key required?

No application code inspected for Academic Portal requires OpenAI. The Supabase Studio configuration contains a stock optional Studio setting only.

### Can I run the frontend without the FastAPI service?

You can inspect many public and Supabase-backed views, but uploads, backend search, resubmission, moderation, deletion, and account deletion require the API service.

### Is there a Docker Compose file for the whole project?

No project-level Docker or Compose configuration was detected. Docker is still required by the Supabase CLI for its local service stack.

## Related documentation

- [Local development](LOCAL_DEV.md)
- [Environment variables](ENV_VARS.md)
- [Testing](TESTING.md)

## Admin draft generation

A 503 indicates missing provider configuration. A 422 can indicate missing document text. For a 502, inspect the provider, status and error code in `ai_usage_logs` if available. Check model access, credentials and schema compatibility for rejected requests. Each worker respects Retry-After for throttling and backs off on outages. One action can make at most two generation calls. Usage rows describe individual attempts, so successful generation alone does not confirm a draft was saved. Retry after service recovery and review sampled drafts against the complete document.

## Triage and indexing

Verify admin MFA, the triage migration, `AI_TRIAGE_ENABLED` and the provider for the triage task. A 409 can indicate a changed document, catalog or expired request. Refresh the panel before retrying. For missing text, choose **Re-extract text**. The retry reads supported R2 files and limits PDF OCR to eight pages. For longer scans, review the file manually and run the approved-document text backfill after approval. Unknown coverage means no numbered page records are available. OCR confidence is the mean of reported page scores. Blank or deferred pages can appear among pages without text.

Pending documents have no student index. For approved documents with a pending or failed index, check the document chunk worker and its current generation. Confirm possible duplicates by opening the originals before making a moderation decision.

## AI admission and reporting

A 503 before dispatch means paid work is unavailable. Verify migrations, effective server role and provider settings. The manual draft API and published reads remain available. A 429 includes a UTC reset and Retry-After. Check per-actor, provider and shared capacity before increasing limits. Retry ambiguous responses with the same client_request_id. A 202 indicates an active action. A 409 may indicate a changed source, a different payload or an already closed action. Review the saved state before starting another.

Unknown billing retains the maximum estimate even after the three-minute lease expires. A missing price or usage record reduces cost coverage. The admin report shows list-price estimates, not invoices. Treat unavailable analytics as an outage. Investigate by request UUID and allowlisted error code only. Keep HTTP bodies, credentials, study material and provider output out of diagnostic logs.

## Tutor Lab

Check `/api/v1/ai/status` for `tutor` and `grading`. Both require Tutor Lab and configured Groq models. Grading has its own switch. For a 404 during grading, check whether the practice set expired after 30 minutes, the account changed or the document was replaced or withdrawn. Generate a fresh set only on learner request.

A 422 with `no_evidence` means retrieval found no usable passages or the response lacked valid support. Ask about a topic in the document. An abstention after provider dispatch still uses quota. For `budget`, shorten the input. Inspect admission and attempt metadata by request ID without collecting student answers. Practice scores use 0 for incorrect, 1 through 9 for partial credit and 10 for correct. They never award course credit.
