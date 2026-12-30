# Revize AI implementation plan

Reviewed 27 December 2026 against commit `68c769c` and the supplied handoff. This is an implementation proposal. Repository paths are relative to the root. Remote migration state, account limits and live model access remain unverified.

**First release** — Restore Groq as the sole default for existing admin drafts. Then pilot signed-in document chat with verified source links, keyword retrieval and a spending cap. Prove that students find the right passages before paying to embed the library. Keep published materials, manual authoring and ordinary search usable through every outage.

**Scope** — Remove AgentRouter from the application design entirely. No routing hop, legacy secret alias, test call or separate deployment for it. Local developer delegation tooling is outside the runtime change. No model can publish, moderate, change marks or write to the database directly.

## 1. Handoff audit and release blockers

The four foundation files are tracked at this commit. Their presence does not establish that a database migration ran or a route is live.

| Priority | Evidence in this checkout | Required decision |
|---|---|---|
| Block indexing | `supabase/migrations/20261226000000_ai_rag_and_observability.sql` grants anonymous and signed-in execution of `match_document_chunks`. Its definer query filters on document ID without checking approval. The table policy alone cannot guarantee isolation. | Restrict RPC access and check publication inside SQL before loading any chunks. Verify existing deployments first. |
| Block generation rollout | `backend/app/config.py:24–54`, `llm.py:176–226,339–346,529–558` prioritize a generic key, infer model compatibility from spelling and send the wrong GPT-OSS reasoning option. | Use an explicit Groq model per task and a separate fallback adapter. Test both request builders. |
| Block student traffic | `backend/app/ai_telemetry.py:82–112` counts completed successes and fails open. Two concurrent requests can spend the last slot. The monthly setting is informational. | Separate admission from analytics. Reserve before any billable call. |
| Block page claims | `backend/app/file_types.py:231–257,277–315` drops blank and low-confidence OCR pages, joins text, and uses a whole-PDF threshold. | Preserve physical page indices through extraction. A delimiter alone shifts citations after skipped pages. |
| Block streamed success | `llm.py:593–641` accepts EOF after any text and only reads top-level usage. | Detect truncated streams, reconcile usage, save before success and never splice providers. |
| Correct search assumptions | `20260622160804_remote_schema.sql:282` defines weighted `fts`. `20260827000000_bound_document_content_tsv.sql` indexes the first 200,000 characters. `20260822000000_document_title_slug.sql` adds a nullable slug. | Reuse all three. PostgreSQL rank with `ts_rank_cd` is not BM25. Retain prefix and substring search. |
| Correct triage assumptions | `backend/app/routers/documents.py:209–235,382–396,822–852` already checks `file_sha256` and extracts text on upload and replacement. | Reuse exact-file protection. No assumed `content_hash` field. Handle replacement and reprocessing explicitly. |
| Finish integration | `backend/app/main.py:60–65` mounts only curated AI under documents. Tutor, triage, streaming and embedding helpers exist in `llm.py`. No live assistant router or chunk worker is wired. | Keep existing Pydantic models and curated routes. Add the missing orchestration, permissions, tests and UI. |

## 2. Groq request policy

| Workload | Default model on Groq | Output contract |
|---|---|---|
| Chat | `openai/gpt-oss-20b` | Text stream with numbered source references. No tools. |
| Summary, explanation, triage | `openai/gpt-oss-20b` | One strict JSON object using the existing task schema. |
| Flashcards, quiz, custom practice, formative grading | `openai/gpt-oss-120b` | Strict JSON followed by task-specific validation. |
| Optional degradation | Other GPT-OSS size on Groq | Only for a model-specific outage or limit when that alternative has capacity and passes the same evaluation. Disable downgrade for grading until calibrated. |
| Optional independent provider | Sarvam `sarvam-105b` and `sarvam-105b-conversations` | Separate Chat Completions adapter, initially off. Enable only after synthetic contract, privacy, quality and cost checks. |

Both Groq models support [strict structured output](https://console.groq.com/docs/structured-outputs), which currently excludes streaming. Use [GPT-OSS reasoning controls](https://console.groq.com/docs/reasoning) in **both** code paths. Send `reasoning_effort="low"`, `include_reasoning=false` and `max_completion_tokens`. Remove `reasoning_format`. Read only answer content. Never expose reasoning fields. The [Sarvam v2 API](https://docs.sarvam.ai/api/token-factory/chat-completions) supports streaming and structured outputs. Verify its allowed parameters independently and omit Groq-specific settings and unverified sampling options.

### PR 1 — Repair the existing client

1. In `backend/app/config.py` retain `GROQ_API_KEY`, `LLM_GROQ_MODEL_FAST` and `LLM_GROQ_MODEL_STRONG`. Use the existing fixed `https://api.groq.com/openai/v1` origin. Retire `LLM_API_KEY`, `LLM_BASE_URL`, generic `LLM_MODEL_FAST/STRONG` and the 80K primary cap. Migrate explicit valid Groq overrides before deployment. Never repurpose an old key. Remove stale deployment secrets after cutover.
2. In `backend/app/llm.py`, replace `_providers(model, tier)` with task → tier → configured targets. Update every helper, streaming, `status_info` and `is_configured`. No slash heuristic. Require an explicit enabled flag, allowlisted HTTPS origin, key and model for Sarvam routes and curated fallback. Default off even with stale variables. No Groq key means manual-only by default. Keep `llm_configured` in the admin response for compatibility.
3. Reuse the strict schema cleaner and Pydantic validation. Test nullable triage properties, nested definitions, required arrays, bounded strings and quiz answer indices. Keep fenced JSON parsing only for compatible responses. A malformed schema is a deployment error. Disable blanket HTTP 400 downgrade and substring matching. Allow JSON object mode only for an explicitly tested target with schema instructions and identical local validation.
4. Cap a logical action at two outbound generation attempts total. One retry for invalid structured output **or** one eligible alternate on transient failure. Treat 400/401/403 as terminal, honor retry delays on 429, stop on shared exhaustion, and back off on repeated timeout/5xx. Do not resend private data to another vendor unless that feature is authorized. Use a shared async HTTP client with lifespan cleanup, a total deadline and separate stream idle timeout. Return typed internal failures instead of collapsing everything into `None`. Preserve the curated API's 422/502/503 behavior.
5. Budget the entire request, including instructions, schema, title, history, excerpts and reserved completion. Start with 3,000 input and 800 output tokens for chat, 4,000 and 2,000 for structured tasks, adjusted by actual limits. Use a matching tokenizer or conservative estimate plus measured safety margin. Drop oldest history, then weak passages. Rebuild source labels after trimming. For long curated material, sample across sections with a coverage warning in the draft. Offer separately budgeted multi-pass summaries later. Current `_clip` covers only the beginning.
6. Keep `backend/app/routers/ai_content.py` and the atomic `publish_ai_content` RPC as the only publishing path. Preserve manual JSON validation, version conflict handling, one published version per kind and the current student read policies. A failed generation creates no draft. Add usage instrumentation around the provider call separately from draft persistence.

**Gate** — A stale generic key cannot receive any request. No-key manual flows work. Synthetic summary, quiz and stream succeed with the configured Groq models. The fallback never receives traffic when disabled.

## 3. PR 2 — Secure storage and control spending

### Migration sequence

1. Compare local migration history to staging and production. If the December migration has run, make a forward-only correction and restrict grants first. Inspect existing chunks and exposure before wider rollout. If it has never shipped anywhere, split it into core lexical tables, grants and RPCs, then a later optional vector migration. Rehearse clean installation and upgrade from an already-applied copy. Never blindly push the handoff SQL.
2. Restrict both retrieval RPCs to FastAPI. Revoke execute on the exact signatures from `PUBLIC`, `anon` and `authenticated`, grant only `service_role`, and prefer invoker rights. Remove direct browser reads of chunks, especially raw vectors. Check `documents.status='approved'` and active source revision inside both candidate branches and final selection. An admin preview must have a separate guarded path. See [Supabase function privileges](https://supabase.com/docs/guides/database/functions).
3. Use API-only access to sessions and messages for the pilot. Remove direct client grants including inherited defaults and keep RLS enabled. Validate owner from `verify_token`, document ID, current approval and revision on every history read and append. Allow the owner to delete inaccessible sessions. A removed document cascades. Hide stale sessions on replacement and purge on policy schedule. Keep usage, reservation, jobs, triage and usage summary service-only. Check that `SUPABASE_KEY` in `backend/app/db.py` actually has the expected server role in deployment.
4. If vector is already installed, check its namespace, operator resolution and HNSW support. The existing migration sets the function search path to `public, pg_temp`. Explicitly qualify extension types, operators and operator classes for the installed schema. A missing vector extension must not prevent a fresh lexical-only installation. Avoid overloaded functions with ambiguous default arguments.
5. Exercise grants with actual database roles and synthetic fixtures. Check anonymous, users A and B, an AAL1 admin and an AAL2 admin through the API. Check direct RPC/table access independently. Include a pending document with chunks and an approved document later withdrawn. A mocked Supabase client cannot prove isolation.

### Admission and accounting

Create service-only `ai_requests` with request UUID, authenticated actor, feature, document/revision, payload fingerprint, UTC buckets, reserved tokens, state and expiry. Enforce unique actor plus client request ID. Keep one logical action separate from one or more provider attempts in `ai_usage_logs`. Add request ID, attempt number, fallback flag, usage source, price version and outcome. Extend the current feature/status constraints for query embeddings, indexing, cancellation and interruption. Preserve historical rows.

- In one database transaction, deduplicate, lock shared month and user-day counters in a consistent order, check limits, and reserve one action plus the estimated maximum tokens. Reserve extra capacity before a retry or embedding call. Never hold the transaction over the network. Identical repeats return saved state, mismatched payloads return 409. Bound active streams to one per session. Test two processes racing for the last slot.
- Finalize once. Release unused capacity. Refund actions that never reached inference. Charge dispatched attempts against the provider budget even if cancelled, failed or rejected by local validation. For unknown billing, retain a conservative estimate and reconcile expired reservations. Count one student turn regardless of retries. Admission unavailable means 503 for paid work. A reporting failure alone must not erase a successful answer.
- Keep SlowAPI as a burst guard. The current forwarded-IP helper and process-local counters are insufficient for per-user quotas. Trust only deployment proxy headers. Start at 5 student actions/minute per user, one concurrent generation per user, and **5 per UTC day** during pilot. Quota response includes reset time. Retain configurable ceilings and separate admin and indexing allowances. Add the new limiter to `backend/tests/conftest.py`.
- Groq [limits](https://console.groq.com/docs/rate-limits) are organization-wide. The example free limits for each GPT-OSS model are 10 RPM, 100 RPD, 8K TPM and 200K TPD. Check actual model groups, reset headers and split token limits before enabling traffic. Queue briefly or return 429 with retry time. A second model offers no guarantee against shared exhaustion.
- At 3,000 input plus 800 output tokens, 200K tokens support about 52 full turns/day on that allowance before other work. The existing 5M monthly setting averages about 43 such turns/day over 30 days. A 40-turn per-user default could consume almost the whole daily average. Start with a small allowlist and reserve headroom for curation. Add an independent dollar ceiling before enabling a paid alternate.

### Observability that answers operational questions

Replace substring pricing in `ai_telemetry.py` with provider + exact model + effective date. [Groq's published model table](https://console.groq.com/docs/models) lists USD per million input/output tokens of 0.17/0.36 for 20B and 0.33/0.71 for 120B at review. Recheck at deployment. Example 3,000 in and 800 out on 20B costs about $0.000798 at list price. Label estimates separately from invoices. Unknown usage or price stays unknown, with a coverage count.

In `frontend/src/app/portal-admin/analytics/page.tsx`, add 7/30/90-day action counts, attempts by model, successful fallback share, failures, throttling, first-token and end-to-end p50/p95, and daily cost. Compute calendar-month consumption separately from the selected window. Update `get_ai_usage_summary` to distinguish successful alternate attempts from failed ones and avoid double-counting. Show unavailable/stale if the RPC fails. No fake zero activity. Keep recent errors limited to codes and request IDs. Scrub raw provider response prints, request bodies, Sentry events and traces. Never log prompts, excerpts, answers, bearer tokens or reasoning.

## 4. PR 3 — Build a reliable document index

**Data model.** Add a source revision to documents, incremented on file replacement or changed extraction. Attach an index generation to each build with document ID, source revision, extraction/chunker versions, coverage, state and optional embedding profile. Change the current unique `(document_id, chunk_index)` to `(generation_id, chunk_index)`. Keep one active generation pointer per document. Distinguish a reindex of unchanged material from a different source. Store stable source offsets and page metadata so old citations cannot silently refer to new text.

**Ingestion.** Keep `documents.py` upload and resubmit latency bounded. On approval, bulk approval, replacement and text backfill, enqueue idempotent work from committed document changes. Prefer a database job table and a single CLI worker with leases, retries, stale-job detection and a reconciliation scan. No provider calls in upload handlers. On revocation, remove search eligibility immediately. Never make a pending upload public to preview triage.

**Extraction.** Refactor `file_types.py` to expose page records with original one-based number, text, extraction method and optional confidence. Keep `extract_text()` as a compatibility wrapper for existing search. Include empty slots, preserve low-confidence flags, and OCR sparse pages in mixed PDFs offline. Preserve the four-page inline OCR guard and 200K searchable-text bound. Track partial coverage explicitly. Legacy flat text, images and non-paginated formats get null page numbers unless verified. Never infer PDF pages from a heading the uploader typed.

**Backfill.** Extend `backend/scripts/backfill_document_text.py` for page-aware re-extraction from trusted R2 objects, including already-populated PDFs. Its existing `only_null` option cannot target missing page provenance. Add `backend/scripts/backfill_document_chunks.py` with dry run, cursor, document ID, limit, force, lexical-only and resume options. Start with five synthetic or approved test files. Track skipped, partial, ready and failed counts. Separate paid embedding backfill from lexical indexing.

**Build and swap.** Add `backend/app/rag.py`. Start with 1,200 characters and 160 overlap within a page, splitting at headings, paragraphs or sentences with a hard progress guarantee. Avoid duplicate overlap-only chunks. Stage batches, verify count, order, non-empty contents and current revision, then atomically activate. Keep the old valid index during a same-source rebuild. If the source changed, never serve the stale generation. Garbage collect retired generations after the citation retention window or retain stable anchors independently.

**Retrieval.** Try scoped English FTS first. Normalize the conversational query, then relax overly restrictive terms on no hit. For overview requests choose diverse sections. Rank explicitly before every candidate limit with deterministic ties. Select up to five non-redundant passages within the prompt budget. For approved unindexed documents only, allow bounded local matching on freshly authorized text. Authorization or database uncertainty must never broaden retrieval. If evidence is insufficient, return a clear no-evidence response with no fabricated citation or generation charge. Distinguish no matches from extraction pending.

**Gate** — Verify blank page 2 followed by text on page 3, mixed scans, giant paragraphs, no text, repeated headers, concurrent builds, failed swaps, duplicate events, withdrawal and replacement while indexing. A second run on unchanged input does no extra work.

Proceed to PR 4 with manual indexing on staging. PR 3.1 is the final task before merging `staging` into `master`. See the pre-merge checklist at the end of this plan.

## 5. PR 4 — Signed-in document chat

Mount `backend/app/routers/ai_assistant.py` under `/api/v1/ai` in `main.py`. Keep the existing `/api/v1/documents/{id}/ai-content` contracts. Use `verify_token` for student operations and `verify_admin` for admin membership plus AAL2. Do not accept actor IDs or caller-supplied chat history. Move synchronous Supabase calls off the async event loop, especially during streaming.

| Proposed route relative to /api/v1/ai | Access | Request and result |
|---|---|---|
| GET /status | Public | Enabled features only. No secrets, origins, quotas by user or provider diagnostics. |
| GET /quota | Student | Used, reserved, remaining, limit, reset time. |
| POST /documents/{id}/chat/stream | Student | UUID request_id, optional session_id, trimmed message up to 2,000 characters. Returns event stream. |
| GET /documents/{id}/chat/sessions | Student | Owner-filtered cursor page ordered by updated time and ID. |
| GET /chat/sessions/{sid}/messages | Student | Cursor page in stable turn order including source metadata and completion state. |
| DELETE /chat/sessions/{sid} | Owner | Cancel active work, delete messages and return 204. |
| POST /documents/{id}/tutor/{explain,practice,grade} | Student | Three explicit handlers with separate request and response models. |
| POST /search/hybrid | Student pilot | Query 2–256 characters, optional category and subject, limit 1–20. Returns ranked documents and actual retrieval mode. |
| POST /documents/{id}/index | Admin | Idempotent 202 with job ID. GET on same path reports coverage, revision and failure code. |
| GET or POST /documents/{id}/triage | Admin | Read the latest matching revision or request fresh suggestions. |
| GET /admin/usage | Admin | Validated days of 7, 30 or 90 and month-to-date budget. |

**Lifecycle**

1. Validate auth, document approval, source revision, owner, limits and request ID before sending headers. Return 401 for missing credentials, 403 for insufficient assurance, 404 for unavailable or foreign resources, 409 for conflicting turns, 422 for invalid input, 429 for exhausted allowance and 503 for unavailable infrastructure. Read completed turns only, initially up to three exchanges. Persist a pending turn with unique sequence and request ID. Never hold a DB connection open through the stream.
2. Pass retrieved text, titles, questions and history as untrusted data. Keep policy in a separate system message. No external tools, web fetches or prompt-supplied actions. Instruct the model to use only numbered excerpts, cite factual claims and abstain on insufficient evidence. Authorization and retrieval scope are enforced by the server.
3. Stream POST via `text/event-stream`, `Cache-Control: no-store`, optional proxy buffering controls and periodic comment heartbeats. Test through the deployed proxy. The following is a synthetic successful exchange. Each event ends with a blank line.

```text
event: sources
data: {"session_id":"s1","turn_id":"t1","sources":[{"n":1,"page":3,"excerpt":"The sample mean is 12.","mode":"keyword"}]}

event: token
data: {"text":"The sample mean is 12 [1]."}

event: done
data: {"turn_id":"t1","message_id":"m1","cited":[1],"remaining":4}

```

4. Only display linked references whose numbers map to server-issued sources. Keep candidates distinct from cited evidence. Ignore unknown labels and flag unsupported output. Validate final references against the exact packed set, and label missing evidence instead of inventing links. A valid number alone does not prove a claim. Human evaluation checks entailment. Store generation, page and offset anchors and only the minimum excerpt needed.
5. Parse provider finish reasons, usage-only frames and the verified terminal marker. Test top-level usage and any observed Groq-specific envelope against a sanitized staging fixture. Treat premature EOF, length cutoff, malformed payloads, provider error frames and empty output explicitly. Never retry after visible text. On failure send one `error` event with a safe code and turn ID when connected. On Stop or disconnect close upstream, mark interrupted, settle usage and keep partial text out of future prompts. Recheck access and revision before final save. Save both final message state and session timestamp atomically, then send `done`. If commit fails, report unsaved state. Reconnect by reading turn state, never auto-replay a paid POST.

**Browser implementation**

- Add `frontend/src/app/lib/api/ai-assistant.ts`. Extract the 60-second token refresh logic from `api/core.ts` for Axios and native fetch. Reuse the existing API origin and bearer header. Put request IDs in JSON to match current CORS. Parse UTF-8 incrementally across split frames, CRLF, multiple events per read and comment lines. Use AbortController. Refresh once on a pre-stream 401 only with the original request ID.
- Keep `app/subject/[subjectSlug]/document-view.tsx` server-rendered summary. In `components/subject/AiStudyTools.tsx` separate curated kinds from workspace tabs. Adjust the early return, active fallback and reveal logic together. Without curated content, open Ask directly when enabled. Preserve published summary HTML and existing progress behavior. Add typed sign-in prompts in `app/lib/auth-prompts.ts`. No automatic provider calls on render or tab switch.
- Add `components/subject/ai/DocumentAiChat.tsx` with session list, new/delete, Stop, retry, expandable excerpts and visible quota. Use safe text rendering and keyboard navigation. In `study/StudyPanelShell.tsx` support horizontal scrolling at mobile widths. Mounted hidden tabs must not start network requests. Abort and clear user-scoped state on sign-out, account change, deletion or document switch. Exclude private responses from PWA and persisted query caches.
- Proposed retention is 30 days of inactivity with immediate owner deletion. Publish a short disclosure before first use covering storage, external processing and optional vendors. Get product approval for retention and vendor scope before the pilot. Do not persist tutor submissions by default.

## 6. Further releases

### PR 5 — Tutor Lab

Reuse `explain_concept`, `generate_practice_set`, `grade_short_answer` and the existing quiz validator. Add `AiTutorLab.tsx` beside chat. Each action uses the same owner, source, admission and evidence pipeline. Add server-issued source references to tutor responses. Do not reuse curated publication or graded-progress tables.

- **Explain** accepts a concept or excerpt up to 2,000 characters and `eli5`, `undergrad` or `exam_prep`. Return a grounded explanation, takeaways, example and misconception. Mark examples as illustrative.
- **Practice** accepts difficulty, optional topic, 0–5 MCQs and 0–3 short answers with at least one item. Default to three and two. Verify exact counts, requested difficulty, distinct options, zero-based answer bounds and non-empty rubric points. The current list defaults can accept an empty set. Keep solutions hidden until the learner attempts or reveals. If enforcing hidden answers, return an opaque practice ID and keep keys server-side with short expiry.
- **Grade** accepts a practice ID and item index or bounded custom question, answer and optional rubric. Retrieve by question and rubric, independent of claims in the answer. Grade against the original server rubric for generated prompts. Validate 0–10, derive a consistent verdict, show evidence, strengths, gaps and a model answer. Abstain when evidence is inadequate. Label as practice feedback. Never write official marks or unlock course progress.

### PR 6 — Optional semantic search

Keep the default `SidebarContext.tsx → api/documents.ts → GET /api/v1/documents/search` path unchanged for visitors. It already combines prefix FTS and substring matching in `documents.py:_apply_text_filter`. Add one opt-in mode in `components/layout/CommandPalette.tsx`. Coordinate the context debounce to avoid duplicate queries, cancel stale requests, preserve subject results and map `document_id` to `id` for `documentHref` including nullable slug and module. Show actual keyword, semantic or hybrid origin, excerpt and verified page.

1. Only enable paid query embeddings for authenticated pilot users with a separate budget and throttling. If disabled, exhausted or unavailable, fall back to ordinary search and show keyword mode. Do not send every anonymous keystroke to a provider.
2. Optional [Sarvam EmbeddingGemma 2](https://docs.sarvam.ai/api/token-factory/models/embeddinggemma-2) uses a separate 768-dimensional column. Use the Sarvam credential and explicit embedding switch. Validate every index, count, finite value, nonzero norm and dimension. Record tokens and errors. Partition by exact model, version and dimension and never mix vector spaces. Changing embedding model requires a new build. No implicit sharing of the Groq key.
3. In SQL explicitly order lexical candidates before limits, with stable ID ties. For global vector search, order eligible chunks by cosine distance and oversample before selecting the best per document. Measure filtered recall and compare to exact scans. The existing document-first DISTINCT ON ordering may prevent an efficient nearest-neighbor plan. Run EXPLAIN ANALYZE on representative staging data. For small single-document sets prefer exact distance if faster.
4. Fuse by document using the sum of `1/(60 + rank)` for present lists only. Bound or fix the denominator parameter. Take snippet and page from the **same** winning chunk, avoiding independent COALESCE across unrelated hits. Use a matched text window. Validate with null embeddings, partial backfill, subject/category filters and empty results. Enable vectors only if the evaluation below improves.

### PR 7 — Admin triage

Use the existing inbox instances of `components/subject/AiContentPanel.tsx`. Add a separate Triage & Index view outside the three artifact kinds and coverage counters. Extend `api/ai-content.ts` types for safe admin status. Show actual last model, readiness and source freshness. Allow triage of pending documents only through the admin path. Limit indexing for student use to approved material.

- Present extraction coverage, unreadable pages, OCR confidence when available and missing text separately. A model reading a head/tail sample cannot measure true OCR accuracy. Label any 0–100 heuristic with its method and unknown state. On empty text offer re-extraction instead of spending tokens.
- Resolve suggestions against current subjects and valid module numbers, including non-module subjects. Reconcile the hard-coded 1–10 bound in Pydantic and SQL with the actual catalog. Use `DocCategory` as the category authority. Store tags as suggestions only. Invalidate saved triage when the file or relevant metadata changes.
- Keep exact SHA-256 detection at upload. Shortlist same-subject candidates, exclude self, compare normalized title tokens and text shingles, and show up to five with reasons. Calibrate thresholds on labeled pairs. Never auto-reject, merge or approve. Require an explicit reviewed edit through existing moderation controls.

## 7. Verification and rollout

### Baseline observed during review

In an isolated Python 3.12 environment with both requirements files installed, the two existing AI suites produced **64 passed, 2 failed**. Failures at `backend/tests/test_llm.py:170,189` compare actual Groq IDs with generic defaults. Line 193 repeats the strong-model mismatch after the first failed assertion. Line 174 also expects an unsupported reasoning parameter. The latter is a contract defect even though the test currently stops earlier. This run used mocked provider calls. No live model, remote database, browser or migration smoke test was performed.

### Required checks per change

| Area | Test additions and acceptance |
|---|---|
| Provider | Update `test_llm.py` fixture to isolate all keys and settings from dotenv. Assert actual Groq tier selection, correct reasoning fields, strict nested schema, fenced JSON, 400/401/403 termination, retry ceiling, cancellation and no unauthorized fallback. Keep `test_ai_content.py` manual, publication, MFA and route-collision coverage. |
| Database | Add local Supabase integration tests for grants, owner isolation, valid and stale revisions, concurrent reservations, once-only settlement, rollback after failed index staging and null-vector results. Regenerate `frontend/src/app/lib/database.types.ts` from the tested schema. |
| Backend | Add `test_ai_telemetry.py`, `test_rag.py` and `test_ai_assistant.py` with controlled clocks, fake providers and real HTTP stream fixtures. Check UTC reset, duplicate IDs, no evidence, prompt injection in source and user text, no raw content in logs, first-token failure, partial stream and final-save failure. |
| Browser | Add Playwright cases in `frontend/tests/e2e` for guest and signed-in states, no curated artifacts, mobile tabs, Stop, history deletion, account switch, expired tokens, blocked storage, quota errors, search fallback and AAL2 triage. Test actual incremental delivery through staging because buffered test clients can mask SSE failures. |
| CI | `.github/workflows/ci.yml` currently installs backend dependencies and compiles only. Install dev requirements too, supply test-only settings before imports, isolate external services and run pytest from backend. Keep lint and build, add typecheck and run browser tests with test-only accounts. |

From the repository root in PowerShell after provisioning test-only environment variables and dependencies, run the baseline commands below. Expand pytest to the complete suite after adding the new files. Run browser checks against an isolated test deployment.

```powershell
Push-Location backend
python -m pytest tests/test_llm.py tests/test_ai_content.py -q
Pop-Location
Push-Location frontend
npm ci
npm run lint
npm exec tsc -- --noEmit
npm run build
npm run test:e2e
Pop-Location
```

### Proposed pilot gates

1. **Provider canary** — Verify configured IDs via authenticated Groq model listing and run one synthetic strict request per tier plus a real stream. Check final usage and first-token delivery. Mock throttling and outages. Use no student files for provider smoke tests.
2. **Quality set** — Prepare 10 permitted documents spanning native PDFs, scans, mixed layouts, formulas, short notes and flat text. Label 40 answerable questions with supporting passages and 10 unanswerable ones. Include exact terms and paraphrases. Freeze prompts and source versions. Record retrieval separately from answer quality.
3. **Chat release** — Require a supporting passage in the top five for at least 34/40, correct abstention on at least 9/10, at least 90% of cited claims supported on human review and zero invented page links or unauthorized reads. Investigate every authorization or budget failure before widening access. Record first-token p95 separately for warm and cold starts.
4. **Tutor release** — Review at least 30 rubric-scored answers including partial credit and adversarial text. Target at least 80% within one point of reviewer consensus. If missed, keep numerical grades disabled and offer reviewed qualitative feedback only. Check all generated quizzes for valid indices and sample for ambiguous distractors.
5. **Vector release** — Compare keyword and hybrid retrieval on the same set plus cross-document queries. Require at least two additional hits on the 40 answerable questions or a separately documented improvement on paraphrases without regression on exact matches. Record cost per search and p95 latency before opting in.
6. **Operations** — Start with admins, then a small student cohort. Track remaining shared capacity, unknown usage, aborted turns, fallback cost, stale jobs and no-evidence frequency. Expand only after a full daily quota cycle. These are proposed thresholds, not measured performance.

### Rollback and ownership

Use independent server switches for live chat, tutor, grading, embeddings, hybrid search, triage and external fallback. Default new features off. Disable the affected switch first, drain jobs and reservations, leave protected records intact and keep curated reads, manual drafts and default search working. Revert an index pointer only for the same source revision. Never roll back access restrictions or restore the retired provider. Update `docs/ENV_VARS.md`, the stale AI statement in `docs/ARCHITECTURE.md:58`, deployment settings and the support runbook alongside the corresponding PR.

The backend owner signs off provider contracts and quota accounting. The database owner verifies privileges and migration rehearsal. The frontend owner verifies study state, accessibility and streaming behavior. The product owner confirms the pilot budget, retention, allowed processors and grading expectations before real student traffic. These decisions need not block the Groq client repair or offline evaluation.

## 8. PR 3.1 — Final task before merging staging into master

Keep indexing manual during feature development. After approving or replacing test documents, follow the [document index runbook](DEPLOYMENT.md#document-index). Test both indexed retrieval and the unindexed fallback in PR 4.

Complete this checklist last, before merging `staging` into `master`.

- [ ] Verify the deployed worker's `INDEX_DATABASE_URL` targets staging and has the required permissions without logging credentials.
- [ ] Choose a scheduler and automate deferred OCR and lexical indexing. Bound each batch and prevent skipped or failing files from blocking later documents.
- [ ] Report failures, stale jobs and the last successful run. Test retries and recovery after interruption.
- [ ] Verify a newly approved mixed PDF becomes searchable with correct page references. Check replacement and withdrawal invalidate old evidence immediately.
- [ ] Observe two consecutive scheduled runs. Confirm unchanged sources do no extra work and each indexed document has one active generation.
