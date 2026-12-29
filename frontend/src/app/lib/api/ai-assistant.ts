import { z } from "zod";
import { API_URL, getApiSession } from "./core";

const chatSource = z.object({
  n: z.number().int().positive(),
  page: z.number().int().nullable(),
  excerpt: z.string(),
  mode: z.string(),
});

const chatEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("sources"), session_id: z.string(), turn_id: z.string(), sources: z.array(chatSource) }),
  z.object({ type: z.literal("token"), text: z.string() }),
  z.object({
    type: z.literal("done"), turn_id: z.string(), message_id: z.string(),
    cited: z.array(z.number().int().positive()), remaining: z.number(), unsupported: z.boolean(),
  }),
  z.object({ type: z.literal("error"), code: z.string(), turn_id: z.string() }),
]);

export type ChatSource = z.infer<typeof chatSource>;
export type ChatEvent = z.infer<typeof chatEvent>;

export type ChatSession = { id: string; title: string; updated_at: string };

export type ChatMessage = {
  id: string;
  turn_id: string;
  role: "user" | "assistant";
  content: string;
  state: "pending" | "completed" | "interrupted" | "failed";
  sources: ChatSource[];
  cited: number[];
  unsupported: boolean;
};

export type ChatPage<T> = { items: T[]; next_cursor: string | null };

export type AiQuota = { remaining: number; limit: number; used: number; reserved: number; reset_at: string };

export type ChatRequest = { request_id: string; message: string; session_id?: string };
export type AiStatus = { chat: boolean; tutor: boolean; grading: boolean; hybrid_search?: boolean; sarvam_tasks?: string[] };

const searchMatchMode = z.enum(["keyword", "semantic", "hybrid"]);
export type SearchMatchMode = z.infer<typeof searchMatchMode>;
export type HybridSearchRequest = {
  request_id?: string;
  query: string;
  category?: "notes" | "pyq" | "syllabus" | "tutorial_sheet";
  subject?: string;
  limit?: number;
};

const hybridSearchItem = z.object({
  document_id: z.number().int(),
  title: z.string(),
  subject: z.string().nullable().optional(),
  module_id: z.number().int().nullable().optional(),
  category: z.string(),
  slug: z.string().nullable().optional(),
  snippet: z.string(),
  page_number: z.number().int().positive().nullable().optional(),
  score: z.number(),
  match_type: searchMatchMode,
});

const hybridSearchResponse = z.object({
  mode: searchMatchMode,
  fallback_reason: z.enum(["disabled", "quota_exceeded", "unavailable"]).nullable().optional(),
  items: z.array(hybridSearchItem),
});

export type HybridSearchItem = z.infer<typeof hybridSearchItem>;
export type HybridSearchResponse = z.infer<typeof hybridSearchResponse>;

const tutorDifficulty = z.enum(["easy", "medium", "hard"]);
export type TutorLevel = "eli5" | "undergrad" | "exam_prep";
export type TutorDifficulty = z.infer<typeof tutorDifficulty>;
export type TutorExplainRequest = { request_id: string; concept: string; level: TutorLevel };
export type TutorPracticeRequest = {
  request_id: string;
  topic?: string;
  difficulty: TutorDifficulty;
  mcq_count: number;
  short_answer_count: number;
};
export type TutorGradeRequest = { request_id: string; answer: string } & (
  | { practice_id: string; item_index: number }
  | { question: string; rubric_points?: string[] }
);

const tutorEvidence = {
  sources: z.array(chatSource),
  cited: z.array(z.number().int().positive()),
  remaining: z.number(),
};
const tutorExplanation = z.object({
  ...tutorEvidence,
  explanation: z.string(),
  key_takeaways: z.array(z.string()),
  example: z.string(),
  common_pitfall: z.string(),
});
const tutorPracticeSet = z.object({
  ...tutorEvidence,
  practice_id: z.string().uuid(),
  difficulty: tutorDifficulty,
  topic_focus: z.string(),
  mcq_questions: z.array(z.object({
    question: z.string(),
    options: z.array(z.string()),
    correct_index: z.number().int().nonnegative(),
    explanation: z.string(),
  }).refine((question) => question.correct_index < question.options.length)),
  short_answer_prompts: z.array(z.object({
    prompt: z.string(),
    rubric_points: z.array(z.string()),
    sample_answer: z.string(),
  })),
});
const tutorGradeResult = z.object({
  ...tutorEvidence,
  score: z.number().int().min(0).max(10),
  verdict: z.enum(["correct", "partial", "incorrect"]),
  strengths: z.array(z.string()),
  missing_points: z.array(z.string()),
  feedback: z.string(),
  model_answer: z.string(),
});

export type TutorEvidence = z.infer<z.ZodObject<typeof tutorEvidence>>;
export type TutorExplanation = z.infer<typeof tutorExplanation>;
export type TutorPracticeSet = z.infer<typeof tutorPracticeSet>;
export type TutorGradeResult = z.infer<typeof tutorGradeResult>;

export class AiAssistantError extends Error {
  constructor(public readonly code: string, public readonly status?: number) {
    super(code);
    this.name = "AiAssistantError";
  }
}

const API_ROOT = `${API_URL?.replace(/\/+$/, "") ?? ""}/api/v1/ai`;

const HTTP_ERROR_CODES: Record<number, string> = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "invalid_request",
  429: "quota_exceeded",
  503: "unavailable",
};

async function requireSuccess(response: Response, signal: AbortSignal) {
  if (response.ok) return response;

  const payload = await response.json().catch(() => undefined);
  signal.throwIfAborted();
  const code = payload?.detail?.code ?? payload?.code;
  throw new AiAssistantError(
    typeof code === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(code)
      ? code
      : HTTP_ERROR_CODES[response.status] ?? "request_failed",
    response.status,
  );
}

async function sendRequest(
  path: string,
  signal: AbortSignal,
  options: {
    isPublic?: boolean;
    method?: "GET" | "DELETE" | "POST";
    body?: ChatRequest | TutorExplainRequest | TutorPracticeRequest | TutorGradeRequest | HybridSearchRequest;
    stream?: boolean;
    userId?: string;
  } = {},
) {
  signal.throwIfAborted();
  const session = options.isPublic ? null : await getApiSession({ userId: options.userId });
  signal.throwIfAborted();
  if (!options.isPublic && !session?.access_token) throw new AiAssistantError("unauthorized", 401);

  const body = options.body && JSON.stringify(options.body);
  const send = (token?: string) => fetch(`${API_ROOT}${path}`, {
    method: options.method ?? "GET",
    body,
    headers: {
      Accept: options.stream ? "text/event-stream" : "application/json",
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal,
  });

  const response = await send(session?.access_token);
  if (response.status !== 401 || !body || !session) {
    return requireSuccess(response, signal);
  }

  // Retry only after an authentication rejection and only for the same account.
  await response.body?.cancel();
  signal.throwIfAborted();
  const refreshed = await getApiSession({ forceRefresh: true, userId: session.user.id });
  signal.throwIfAborted();
  if (!refreshed?.access_token) throw new AiAssistantError("unauthorized", 401);
  return requireSuccess(await send(refreshed.access_token), signal);
}

function cursorQuery(cursor: string | null) {
  return cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;
}

export async function getAiStatus(signal: AbortSignal): Promise<AiStatus> {
  return (await sendRequest("/status", signal, { isPublic: true })).json();
}

export async function hybridSearchDocuments(
  body: HybridSearchRequest,
  userId: string,
  signal: AbortSignal,
): Promise<HybridSearchResponse> {
  const response = await sendRequest("/search/hybrid", signal, {
    method: "POST",
    body,
    userId,
  });
  const payload = await response.json().catch(() => undefined);
  signal.throwIfAborted();
  const result = hybridSearchResponse.safeParse(payload);
  if (!result.success) throw new AiAssistantError("invalid_response");
  return result.data;
}

async function requestTutor<Result>(
  documentId: number,
  action: "explain" | "practice" | "grade",
  body: TutorExplainRequest | TutorPracticeRequest | TutorGradeRequest,
  schema: z.ZodType<Result>,
  userId: string,
  signal: AbortSignal,
): Promise<Result> {
  const response = await sendRequest(`/documents/${documentId}/tutor/${action}`, signal, {
    method: "POST", body, userId,
  });
  const payload = await response.json().catch(() => undefined);
  signal.throwIfAborted();
  const result = schema.safeParse(payload);
  if (!result.success) throw new AiAssistantError("invalid_response");
  return result.data;
}

export function explainWithTutor(documentId: number, body: TutorExplainRequest, userId: string, signal: AbortSignal) {
  return requestTutor<TutorExplanation>(documentId, "explain", body, tutorExplanation, userId, signal);
}

export function generateTutorPractice(documentId: number, body: TutorPracticeRequest, userId: string, signal: AbortSignal) {
  return requestTutor<TutorPracticeSet>(documentId, "practice", body, tutorPracticeSet, userId, signal);
}

export function gradeWithTutor(documentId: number, body: TutorGradeRequest, userId: string, signal: AbortSignal) {
  return requestTutor<TutorGradeResult>(documentId, "grade", body, tutorGradeResult, userId, signal);
}

export async function getAiQuota(signal: AbortSignal): Promise<AiQuota> {
  return (await sendRequest("/quota", signal)).json();
}

export async function listChatSessions(documentId: number, cursor: string | null, signal: AbortSignal): Promise<ChatPage<ChatSession>> {
  return (await sendRequest(`/documents/${documentId}/chat/sessions${cursorQuery(cursor)}`, signal)).json();
}

export async function listChatMessages(sessionId: string, cursor: string | null, signal: AbortSignal): Promise<ChatPage<ChatMessage>> {
  return (await sendRequest(`/chat/sessions/${encodeURIComponent(sessionId)}/messages${cursorQuery(cursor)}`, signal)).json();
}

export async function deleteChatSession(sessionId: string, signal: AbortSignal): Promise<void> {
  await sendRequest(`/chat/sessions/${encodeURIComponent(sessionId)}`, signal, { method: "DELETE" });
}

const CHAT_EVENT_NAMES = new Set(["sources", "token", "done", "error"]);

function parseChatEvent(type: string, data: string[]): ChatEvent {
  let payload: unknown;
  try {
    payload = JSON.parse(data.join("\n"));
  } catch {
    throw new AiAssistantError("invalid_stream");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new AiAssistantError("invalid_stream");
  }
  const event = chatEvent.safeParse({ ...payload, type });
  if (!event.success) throw new AiAssistantError("invalid_stream");
  return event.data;
}

export async function streamChat(
  documentId: number,
  chat: ChatRequest,
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await sendRequest(`/documents/${documentId}/chat/stream`, signal, { method: "POST", body: chat, stream: true });
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!response.body || contentType !== "text/event-stream") {
    await response.body?.cancel();
    throw new AiAssistantError("invalid_stream");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventType = "";
  let data: string[] = [];

  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      buffer += decoder.decode(value, { stream: !done });

      let offset = 0;
      const lineEnding = /\r\n|[\r\n]/g;
      for (const ending of buffer.matchAll(lineEnding)) {
        const end = ending.index;
        // A CR at the end of a chunk can be the first half of a CRLF.
        if (!done && ending[0] === "\r" && end === buffer.length - 1) break;
        const line = buffer.slice(offset, end);
        offset = end + ending[0].length;

        if (line === "") {
          if (data.length && CHAT_EVENT_NAMES.has(eventType)) {
            const event = parseChatEvent(eventType, data);
            onEvent(event);
            signal.throwIfAborted();
            if (event.type === "done" || event.type === "error") return;
          }
          eventType = "";
          data = [];
        } else if (line === "event" || line.startsWith("event:")) {
          eventType = line.slice(6).replace(/^ /, "");
        } else if (line === "data" || line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
        }
      }

      buffer = buffer.slice(offset);
      if (done) throw new AiAssistantError("stream_interrupted");
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
