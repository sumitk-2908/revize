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
| `SARVAM_ENABLED` | Optional | Defaults to false. Enables the selected Sarvam routes using the fixed `https://api.sarvam.ai/v2` endpoint. |
| `SARVAM_API_KEY` | Backend and embedding worker | Dedicated Sarvam credential. Never reuse the Groq key or expose it to the browser. |
| `SARVAM_TASKS` | Optional | JSON array, default `[]`. Select from `summary`, `flashcards`, `quiz`, `triage`, `rag_chat`, `tutor_explain`, `tutor_practice`, `tutor_grade`. Chat uses `sarvam-105b-conversations`. Other selected tasks use `sarvam-105b`. Unselected text tasks stay on Groq. |
| `SARVAM_FALLBACK_ENABLED` | Optional | Default false. Allows one Sarvam retry on Groq timeout or outage for curated summaries, flashcards and quizzes only. No automatic provider switch for student interactions. |
| `SARVAM_MONTHLY_BUDGET_INR`, `SARVAM_TOTAL_BUDGET_INR` | Required for Sarvam | Both default to 0. Set positive UTC monthly and cumulative INR ceilings on the same database for all text, query and backfill calls. Preserve dispatch history. |
| `SARVAM_TEXT_MAX_INR_PER_MILLION`, `SARVAM_EMBEDDING_MAX_INR_PER_MILLION` | Optional | Conservative ceilings per million tokens, default 25 for text and 2 for embeddings. Review [Sarvam rates](https://docs.sarvam.ai/api/getting-started/pricing) before deployment and at the end of the 2026 introductory period. Increase if needed. |
| `AI_TRIAGE_ENABLED` | Optional | Defaults to false. Enables paid metadata suggestions for AAL2 admins after the PR 7 migration. Extraction diagnostics, duplicate checks and re-extraction work independently. |
| `AI_CHAT_ENABLED` | Optional | Enables signed-in document chat. Defaults to false. |
| `AI_TUTOR_ENABLED` | Optional | Enables Tutor Lab explanations and practice independently of chat. Defaults to false. Requires configured explanation and practice routes and the tutor migration. |
| `AI_GRADING_ENABLED` | Optional | Enables formative short-answer grading within Tutor Lab. Defaults to false. Keep off until calibration passes. |
| `AI_HYBRID_SEARCH_ENABLED` | Optional | Enables authenticated `POST /api/v1/ai/search/hybrid` and the opt-in Command Palette Semantic toggle. Defaults to false. Default visitor search remains keyword-only. |
| `AI_SEARCH_PILOT_USER_IDS` | Optional | JSON array of authenticated user UUIDs eligible for paid query embeddings, e.g. `["00000000-0000-4000-8000-000000000001"]`. Defaults to `[]`. Everyone else receives ordinary keyword results. Keep this setting server-side. |
| `EMBEDDINGS_ENABLED` | Optional | Defaults to false. Requires Sarvam credentials, switch and both caps. Uses `embeddinggemma-2` with 768 dimensions for search and backfill. |
| `EMBEDDINGS_MODEL_VERSION` | Optional | Defaults to `v1`. Changing this partition requires a new backfill. |
| `AI_DAILY_REQUEST_LIMIT_PER_USER` | Optional | 5 student actions per UTC day. One active action per actor and up to 5 student actions per rolling minute. |
| `AI_SEARCH_DAILY_LIMIT_PER_USER`, `AI_SEARCH_RPM_PER_USER` | Optional | Separate per-actor UTC daily (default `30`) and rolling-minute (default `10`) limits for paid query embeddings. Never consumes chat/tutor allowance. |
| `AI_ADMIN_DAILY_LIMIT`, `AI_INDEX_DAILY_LIMIT` | Optional | Separate per-actor UTC daily ceilings, both default to 20. |
| `AI_MONTHLY_TOKEN_BUDGET` | Optional | 5,000,000 shared tokens per UTC calendar month. Zero stops new reservations. |
| `AI_GROQ_RPM`, `AI_GROQ_RPD`, `AI_GROQ_TPM`, `AI_GROQ_TPD` | Optional | Shared across models. Pilot defaults 10, 100, 8000, 200000. Reduce for other consumers and verify against the account. |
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
