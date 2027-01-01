import { expect, test } from "@playwright/test";
import { mock } from "node:test";
import type { Session } from "@supabase/supabase-js";
import type { ChatEvent } from "../../src/app/lib/api/ai-assistant";

const question = { request_id: "124170fd-0152-4c45-957b-6ae7524efd03", message: "What does the source say?" };
const doneEvent = 'event: done\ndata: {"turn_id":"t1","message_id":"m1","cited":[1],"remaining":4,"unsupported":false}\n\n';

function session(accessToken: string, userId = "student-a", expiresIn = 3600): Session {
  return {
    access_token: accessToken,
    refresh_token: "refresh-token",
    expires_in: expiresIn,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    token_type: "bearer",
    user: { id: userId, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" },
  };
}

function authResult(value: Session) {
  return { data: { session: value, user: value.user }, error: null };
}

function streamResponse(body: string | ReadableStream<Uint8Array>) {
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

async function clients() {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-key";
  process.env.NEXT_PUBLIC_API_URL ??= "https://api.example.test";
  const assistant = await import("../../src/app/lib/api/ai-assistant");
  const { api, supabase } = await import("../../src/app/lib/api/core");
  return { ...assistant, api, auth: supabase.auth };
}

test.afterEach(() => mock.restoreAll());

test("decodes split UTF-8, CRLF, comments and multiline data before the next read", async () => {
  const { auth, streamChat } = await clients();
  mock.method(auth, "getSession", async () => authResult(session("token")));
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start: (value) => { controller = value; },
  });
  const fetch = mock.method(globalThis, "fetch", async () => streamResponse(stream));
  const encoder = new TextEncoder();
  const events: ChatEvent[] = [];
  const pending = streamChat(3, question, (event) => events.push(event), new AbortController().signal);

  controller.enqueue(encoder.encode(': heartbeat\r\nevent: sources\r\ndata: {"session_id":"s1","turn_id":"t1",\r'));
  controller.enqueue(encoder.encode('\ndata: "sources":[{"n":1,"page":3,"excerpt":"Mean","mode":"keyword"}]}\r\n\r\nevent: token\r\ndata: {"text":"'));
  const token = encoder.encode('μ = 12 [1]."}\r\n\r\n');
  controller.enqueue(token.slice(0, 1));
  controller.enqueue(token.slice(1));

  await expect.poll(() => events).toEqual([
    { type: "sources", session_id: "s1", turn_id: "t1", sources: [{ n: 1, page: 3, excerpt: "Mean", mode: "keyword" }] },
    { type: "token", text: "μ = 12 [1]." },
  ]);
  controller.enqueue(encoder.encode(doneEvent));
  await pending;
  expect(events.at(-1)).toEqual({ type: "done", turn_id: "t1", message_id: "m1", cited: [1], remaining: 4, unsupported: false });
  expect(fetch.mock.callCount()).toBe(1);
});

test("refreshes a pre-stream 401 once using the same JSON request and no-store", async () => {
  const { auth, streamChat } = await clients();
  mock.method(auth, "getSession", async () => authResult(session("original")));
  const refresh = mock.method(auth, "refreshSession", async () => authResult(session("renewed")));
  const requests: Request[] = [];
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init));
    return requests.length === 1 ? new Response(null, { status: 401 }) : streamResponse(doneEvent);
  });

  await streamChat(3, question, () => {}, new AbortController().signal);
  expect(refresh.mock.callCount()).toBe(1);
  expect(requests.map((request) => request.headers.get("authorization"))).toEqual(["Bearer original", "Bearer renewed"]);
  expect(requests.map((request) => request.cache)).toEqual(["no-store", "no-store"]);
  expect(await requests[0].text()).toBe(JSON.stringify(question));
  expect(await requests[1].text()).toBe(JSON.stringify(question));
});

test("uses the shared near-expiry refresh for Axios and keeps status anonymous", async () => {
  const { api, auth, getAiStatus } = await clients();
  const getSession = mock.method(auth, "getSession", async () => authResult(session("original", "student-a", 30)));
  const refresh = mock.method(auth, "refreshSession", async () => authResult(session("renewed")));

  await api.get("/test", {
    adapter: async (config) => {
      expect(config.headers.Authorization).toBe("Bearer renewed");
      return { config, data: {}, headers: {}, status: 200, statusText: "OK" };
    },
  });
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    expect(new URL(request.url).pathname).toBe("/api/v1/ai/status");
    expect(request.headers.has("authorization")).toBe(false);
    expect(request.cache).toBe("no-store");
    return Response.json({ chat: true });
  });
  await expect(getAiStatus(new AbortController().signal)).resolves.toEqual({ chat: true });
  expect(getSession.mock.callCount()).toBe(1);
  expect(refresh.mock.callCount()).toBe(1);
});

test("does not resend a question after an account switch during refresh", async () => {
  const { auth, streamChat } = await clients();
  mock.method(auth, "getSession", async () => authResult(session("first-account")));
  mock.method(auth, "refreshSession", async () => authResult(session("second-account", "student-b")));
  const fetch = mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));

  await expect(streamChat(3, question, () => {}, new AbortController().signal)).rejects.toMatchObject({ code: "unauthorized" });
  expect(fetch.mock.callCount()).toBe(1);
});

test("stops after one refresh when the renewed token is also rejected", async () => {
  const { auth, streamChat } = await clients();
  mock.method(auth, "getSession", async () => authResult(session("original")));
  const refresh = mock.method(auth, "refreshSession", async () => authResult(session("renewed")));
  const fetch = mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));

  await expect(streamChat(3, question, () => {}, new AbortController().signal)).rejects.toMatchObject({ status: 401 });
  expect(refresh.mock.callCount()).toBe(1);
  expect(fetch.mock.callCount()).toBe(2);
});

test("requires a terminal event after delivering visible text and never retries", async () => {
  const { auth, streamChat } = await clients();
  mock.method(auth, "getSession", async () => authResult(session("token")));
  const fetch = mock.method(globalThis, "fetch", async () => streamResponse('event: token\ndata: {"text":"Partial answer"}\n\n'));
  const events: ChatEvent[] = [];

  await expect(streamChat(3, question, (event) => events.push(event), new AbortController().signal)).rejects.toMatchObject({ code: "stream_interrupted" });
  expect(events).toEqual([{ type: "token", text: "Partial answer" }]);
  expect(fetch.mock.callCount()).toBe(1);
});

test("cancels the response body when the caller stops a visible stream", async () => {
  const { auth, streamChat } = await clients();
  mock.method(auth, "getSession", async () => authResult(session("token")));
  const abort = new AbortController();
  const events: ChatEvent[] = [];
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: token\ndata: {"text":"Partial answer"}\n\n' + doneEvent));
    },
    cancel() { cancelled = true; },
  });
  mock.method(globalThis, "fetch", async () => streamResponse(body));

  const streaming = streamChat(3, question, (event) => {
    events.push(event);
    abort.abort();
  }, abort.signal);
  await expect(streaming).rejects.toMatchObject({ name: "AbortError" });
  expect(events).toEqual([{ type: "token", text: "Partial answer" }]);
  expect(cancelled).toBe(true);
});
