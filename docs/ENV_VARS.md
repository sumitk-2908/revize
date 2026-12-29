# Environment Variables

Do not commit `.env`, `.env.*`, `*.env`, service-role keys, private signing keys, or R2 credentials. The repository `.gitignore` excludes environment files.

## Frontend: `frontend/.env.local`

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL used by browser, server, proxy, and E2E setup clients |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Public Supabase anon key; database permissions remain enforced by RLS |
| `NEXT_PUBLIC_API_URL` | Yes | Base URL of the FastAPI service, for example `http://localhost:8000` |
| `NEXT_PUBLIC_R2_PUBLIC_URL` | Yes | Public R2 base URL for uploaded files and thumbnails; must match the backend's `R2_PUBLIC_URL`. Read at build time to derive the CSP and image allow-lists, so the build fails if it is absent |
| `APP_URL` | Recommended | Server-only canonical metadata base URL; the app has a hosted fallback in code |
| `SITE_URL` | Recommended | Server-only sitemap and robots base URL; defaults to `http://localhost:3000` |
| `PLAYWRIGHT_TEST_BASE_URL` | E2E only | Overrides the Playwright target URL |
| `SUPABASE_SERVICE_ROLE_KEY` | E2E/local admin setup only | Optional privileged key used by the Playwright global setup; never expose it to the browser or commit it |
| `NEXT_PUBLIC_SENTRY_DSN` | Optional | Frontend Sentry DSN, if configured by the Sentry integration |
| `SENTRY_AUTH_TOKEN` | Optional | Sentry build/source-map integration token, if required by the deployment |

## Backend: `backend/.env`

| Variable | Required | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Yes | Supabase project URL used by FastAPI, auth validation, and database client |
| `SUPABASE_KEY` | Yes | Server-side Supabase key used by FastAPI; use an appropriately protected server key |
| `INDEX_DATABASE_URL` | Index worker only | Postgres DSN for the same database with document row locking and generation/chunk write access. Keep it out of browser and web service environments. |
| `DATABASE_URL` | Yes by settings model | Database connection setting required by `Settings`, even though current runtime database calls use the Supabase client |
| `SECRET_KEY` | Yes by settings model | Application secret required by backend settings; generate a strong private value |
| `APP_NAME` | Optional | FastAPI application name; defaults to `Academic Portal API` |
| `APP_ENV` | Optional | Environment label; defaults to `development` |
| `DEBUG` | Optional | Enables detailed backend error details when true; keep false in production |
| `ALGORITHM` | Optional | Token algorithm setting; defaults to `HS256` |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Optional | Access-token setting; defaults to `60` |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Optional | Refresh-token setting; defaults to `30` |
| `CORS_ORIGINS` | Optional | Allowed frontend origins; the checked-in default includes localhost and detected Vercel URLs |
| `SENTRY_DSN` | Optional | FastAPI Sentry DSN |
| `GROQ_API_KEY` | Optional | Enables draft generation at `https://api.groq.com/openai/v1`. Without a key, admins can still paste and publish validated JSON. |
| `LLM_GROQ_MODEL_FAST` | Optional | Defaults to `openai/gpt-oss-20b` for summaries, chat, explanations and triage. |
| `LLM_GROQ_MODEL_STRONG` | Optional | Defaults to `openai/gpt-oss-120b` for flashcards, quiz, practice and grading. |
| `LLM_FALLBACK_ENABLED` | Optional | Defaults to false. Enabling authorizes a second processor for curated drafts only. Requires the three provider settings below, both positive fallback limits and a configured Groq key. |
| `LLM_FALLBACK_API_KEY` | Optional | Separate OpenAI credential. |
| `LLM_FALLBACK_BASE_URL` | Optional | Only `https://api.openai.com/v1` is accepted. |
| `LLM_FALLBACK_MODEL` | Optional | Only `gpt-5.4-mini` is accepted. |
| `AI_CHAT_ENABLED` | Optional | Enables signed-in document chat. Defaults to false. |
| `AI_TUTOR_ENABLED` | Optional | Enables Tutor Lab explanations and practice independently of chat. Defaults to false. Requires both Groq models and the tutor migration. |
| `AI_GRADING_ENABLED` | Optional | Enables formative short-answer grading within Tutor Lab. Defaults to false. Keep off until calibration passes. |
| `AI_HYBRID_SEARCH_ENABLED` | Optional | Enables authenticated `POST /api/v1/ai/search/hybrid` and the opt-in Command Palette Semantic toggle. Defaults to false. Default visitor search remains keyword-only. |
| `AI_SEARCH_PILOT_USER_IDS` | Optional | JSON array of authenticated user UUIDs eligible for paid query embeddings, e.g. `["00000000-0000-4000-8000-000000000001"]`. Defaults to `[]`. Everyone else receives ordinary keyword results. Keep this setting server-side. |
| `EMBEDDINGS_ENABLED` | Optional | Enables paid OpenAI embeddings for hybrid search and the embedding backfill CLI. Defaults to false. |
| `EMBEDDINGS_API_KEY` | Optional | Dedicated OpenAI credential for embeddings; must not reuse `GROQ_API_KEY`. |
| `EMBEDDINGS_BASE_URL` | Optional | Only `https://api.openai.com/v1` is accepted. |
| `EMBEDDINGS_MODEL` | Optional | Defaults to `text-embedding-3-small`. Changing requires a new embedding backfill build. |
| `EMBEDDINGS_MODEL_VERSION` | Optional | Partition version included in `embedding_profile` (defaults to `v1`). |
| `EMBEDDINGS_DIMENSIONS` | Optional | Defaults to `1536` (must match the SQL `vector(1536)` column). |
| `EMBEDDINGS_MONTHLY_USD`, `EMBEDDINGS_MAX_USD_PER_MILLION` | Optional | Dedicated monthly USD cap and verified upper bound per million input tokens for `embeddings` and `query_embedding`. Both default to `0` (blocking embedding calls). |
| `AI_DAILY_REQUEST_LIMIT_PER_USER` | Optional | 5 student actions per UTC day. One active action per actor and up to 5 student actions per rolling minute. |
| `AI_SEARCH_DAILY_LIMIT_PER_USER`, `AI_SEARCH_RPM_PER_USER` | Optional | Separate per-actor UTC daily (default `30`) and rolling-minute (default `10`) limits for paid query embeddings. Never consumes chat/tutor allowance. |
| `AI_ADMIN_DAILY_LIMIT`, `AI_INDEX_DAILY_LIMIT` | Optional | Separate per-actor UTC daily ceilings, both default to 20. |
| `AI_MONTHLY_TOKEN_BUDGET` | Optional | 5,000,000 shared tokens per UTC calendar month. Zero stops new reservations. |
| `AI_GROQ_RPM`, `AI_GROQ_RPD`, `AI_GROQ_TPM`, `AI_GROQ_TPD` | Optional | Shared across models. Pilot defaults 10, 100, 8000, 200000. Reduce for other consumers and verify against the account. |
| `AI_FALLBACK_MONTHLY_USD`, `AI_FALLBACK_MAX_USD_PER_MILLION` | Optional | Both default to zero, blocking non-Groq LLM fallback dispatches. Set a monthly USD cap and a verified upper bound on **either** input or output USD per million tokens for every allowed alternate. |
| `R2_ACCOUNT_ID` | Upload/delete required | Cloudflare account ID used to construct the R2 S3 endpoint |
| `R2_ACCESS_KEY_ID` | Upload/delete required | R2 API access key |
| `R2_SECRET_ACCESS_KEY` | Upload/delete required | R2 API secret |
| `R2_BUCKET_NAME` | Upload/delete required | R2 bucket name |
| `R2_PUBLIC_URL` | Upload/delete required | Public base URL for stored files and thumbnails, without a trailing slash |

`SUPABASE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are not interchangeable names in the current code. Configure the variable expected by the component you are running, and keep privileged keys server-side.

## Related documentation

- [Local development](LOCAL_DEV.md)
- [Deployment](DEPLOYMENT.md)
- [Security and Operations](SECURITY.md)
