"use client";

import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
    AiAssistantError,
    deleteChatSession,
    getAiQuota,
    listChatMessages,
    listChatSessions,
    streamChat,
    type ChatMessage,
} from "@/app/lib/api/ai-assistant";
import { supabase } from "@/app/lib/api/core";

const BUTTON = "rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-surface-hover disabled:opacity-50";
const PRIMARY_BUTTON = "rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50";

type Account = { id: string; controller: AbortController };
type RequestSlot = "sessions" | "messages" | "quota" | "stream" | "delete";
type Sessions = Awaited<ReturnType<typeof listChatSessions>>;
type Messages = Awaited<ReturnType<typeof listChatMessages>>;
type Quota = Awaited<ReturnType<typeof getAiQuota>>;

function questionError(code: string, status?: number) {
    if (code === "no_evidence") {
        return "There weren’t enough matching passages in this document. Try asking about a specific topic covered in it.";
    }
    if (status === 401) return "Your sign-in expired. Sign in again to continue.";
    if (status === 404) return "This document or chat is no longer available.";
    if (status === 409) return "A question is still being processed. Refresh the chat before trying again.";
    if (code === "budget") return "The question and passages are too long to fit together. Try a shorter question.";
    if (status === 429 || code === "rate_limited") return "The question limit has been reached. Check the quota and try again later.";
    if (code === "unsaved") return "The answer could not be saved. Refresh the chat to check its status.";
    if (code === "stream_interrupted") return "The connection ended before the answer finished. Refresh the chat to check whether it was saved.";
    return "The answer could not be completed. Try again in a moment.";
}

function Answer({ message }: { message: ChatMessage }) {
    const anchor = useId();
    const verified = message.state === "completed" ? new Set(message.cited) : new Set<number>();
    const cited = message.sources.filter((source) => verified.has(source.n));
    const candidates = message.sources.filter((source) => !verified.has(source.n));
    const parts = message.content.split(/(\[\d+\])/g);

    return (
        <>
            {message.content && (
                <p className="break-words whitespace-pre-wrap">
                    {parts.map((part, index) => {
                        const match = /^\[(\d+)\]$/.exec(part);
                        const number = match ? Number(match[1]) : null;
                        if (number === null || message.state !== "completed") {
                            return <Fragment key={index}>{part}</Fragment>;
                        }
                        const source = cited.find((item) => item.n === number);
                        if (!source) return null;
                        const id = `${anchor}-source-${source.n}`;
                        return (
                            <a
                                key={index}
                                href={`#${id}`}
                                className="font-semibold text-primary underline"
                                aria-label={`Source ${source.n}${source.page === null ? "" : `, page ${source.page}`}`}
                                onClick={(event) => {
                                    const detail = document.getElementById(id) as HTMLDetailsElement | null;
                                    if (!detail) return;
                                    event.preventDefault();
                                    detail.open = true;
                                    detail.querySelector("summary")?.focus();
                                }}
                            >
                                {part}
                            </a>
                        );
                    })}
                </p>
            )}
            {message.state === "pending" && !message.content && <p className="text-muted">Waiting for an answer…</p>}
            {message.state === "interrupted" && <p className="text-sm text-muted">Answer interrupted.</p>}
            {message.state === "failed" && <p className="text-sm text-muted">Answer incomplete.</p>}
            {message.unsupported && <p className="text-sm font-semibold">Some claims lack a verified reference.</p>}
            {[
                { label: "Cited passages", sources: cited },
                { label: "Other retrieved passages", sources: candidates },
            ].map(({ label, sources }) => sources.length > 0 && (
                <div key={label} className="mt-3 space-y-1 text-sm">
                    <p className="font-semibold">{label}</p>
                    {sources.map((source) => (
                        <details key={source.n} id={`${anchor}-source-${source.n}`} className="rounded-md border border-border px-2 py-1">
                            <summary className="cursor-pointer font-medium">
                                Source {source.n}{source.page === null ? "" : ` · Page ${source.page}`}
                            </summary>
                            <blockquote className="mt-2 break-words whitespace-pre-wrap text-muted">{source.excerpt}</blockquote>
                        </details>
                    ))}
                </div>
            ))}
        </>
    );
}

function ChatWorkspace({ documentId, account }: { documentId: number; account: Account }) {
    const [sessions, setSessions] = useState<Sessions>();
    const [quota, setQuota] = useState<Quota | null>();
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [messages, setMessages] = useState<Messages>({ items: [], next_cursor: null });
    const [draft, setDraft] = useState("");
    const [retry, setRetry] = useState<string | null>(null);
    const [notice, setNotice] = useState("");
    const [readingHistory, setReadingHistory] = useState(false);
    const [streaming, setStreaming] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const controllers = useRef<Partial<Record<RequestSlot, AbortController>>>({});
    const questionRef = useRef<HTMLTextAreaElement>(null);
    const questionId = useId();
    const disclosureId = useId();

    const start = useCallback((slot: RequestSlot) => {
        controllers.current[slot]?.abort();
        const controller = new AbortController();
        controllers.current[slot] = controller;
        return AbortSignal.any([account.controller.signal, controller.signal]);
    }, [account]);

    const readSessions = useCallback((cursor: string | null = null) => {
        const signal = start("sessions");
        return listChatSessions(documentId, cursor, signal).then((page) => {
            if (signal.aborted) return;
            setSessions((previous) => ({
                items: [...(cursor ? previous?.items ?? [] : []), ...page.items].filter(
                    (session, index, all) => all.findIndex(({ id }) => id === session.id) === index,
                ),
                next_cursor: page.next_cursor,
            }));
        }).catch(() => {
            if (!signal.aborted) {
                setSessions((previous) => previous ?? { items: [], next_cursor: null });
                setNotice("Saved chats could not be loaded.");
            }
        });
    }, [documentId, start]);

    const readQuota = useCallback(() => {
        const signal = start("quota");
        return getAiQuota(signal).then((next) => {
            if (!signal.aborted) setQuota(next);
        }).catch(() => {
            if (!signal.aborted) setQuota(null);
        });
    }, [start]);

    useEffect(() => {
        const activeControllers = controllers.current;
        void readSessions();
        void readQuota();
        return () => Object.values(activeControllers).forEach((controller) => controller.abort());
    }, [readQuota, readSessions]);

    const readMessages = async (id: string, cursor: string | null = null) => {
        const signal = start("messages");
        setReadingHistory(true);
        try {
            const page = await listChatMessages(id, cursor, signal);
            if (!signal.aborted) {
                setMessages((previous) => ({
                    items: cursor ? [...page.items, ...previous.items] : page.items,
                    next_cursor: page.next_cursor,
                }));
            }
        } catch {
            if (!signal.aborted) setNotice("This chat could not be loaded. Refresh to try again.");
        } finally {
            if (!signal.aborted) setReadingHistory(false);
        }
    };

    const openChat = (id: string | null) => {
        if (streaming || deleting) return;
        controllers.current.messages?.abort();
        setReadingHistory(false);
        setSessionId(id);
        setMessages({ items: [], next_cursor: null });
        setDraft("");
        setNotice("");
        setRetry(null);
        if (id) void readMessages(id);
    };

    const removeChat = async () => {
        if (!sessionId || deleting || !window.confirm("Delete this chat and all its messages?")) return;
        setDeleting(true);
        controllers.current.stream?.abort();
        controllers.current.messages?.abort();
        controllers.current.sessions?.abort();
        setStreaming(false);
        setReadingHistory(false);
        const signal = start("delete");
        try {
            await deleteChatSession(sessionId, signal);
            if (signal.aborted) return;
            setSessions((previous) => previous && {
                ...previous,
                items: previous.items.filter(({ id }) => id !== sessionId),
            });
            setSessionId(null);
            setMessages({ items: [], next_cursor: null });
            setDraft("");
            setRetry(null);
            setNotice("Chat deleted.");
            void readSessions();
            void readQuota();
        } catch {
            if (!signal.aborted) {
                setNotice("This chat could not be deleted. Try again.");
                void readMessages(sessionId);
            }
        } finally {
            if (!signal.aborted) setDeleting(false);
        }
    };

    const pending = messages.items.some(({ role, state }) => role === "assistant" && state === "pending");
    const canSend = !!draft.trim() && !streaming && !pending && !readingHistory && !deleting && quota?.remaining !== 0;

    const send = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!canSend || account.controller.signal.aborted) return;
        const requestId = crypto.randomUUID();
        const question = draft.trim();
        const signal = start("stream");
        const streamController = controllers.current.stream;
        const assistantId = `answer-${requestId}`;
        const optimistic: ChatMessage = {
            id: assistantId,
            turn_id: requestId,
            role: "assistant",
            content: "",
            state: "pending",
            sources: [],
            cited: [],
            unsupported: false,
        };
        const patchAnswer = (patch: Partial<ChatMessage> | ((message: ChatMessage) => Partial<ChatMessage>)) => {
            setMessages((previous) => ({
                ...previous,
                items: previous.items.map((item) => item.id === assistantId
                    ? { ...item, ...(typeof patch === "function" ? patch(item) : patch) }
                    : item),
            }));
        };
        const fail = (message: string, stopped = false) => {
            patchAnswer({ state: stopped ? "interrupted" : "failed" });
            setRetry(question);
            setNotice(message);
        };

        setMessages((previous) => ({
            ...previous,
            items: [...previous.items, { ...optimistic, id: requestId, role: "user", content: question, state: "completed" }, optimistic],
        }));
        setDraft("");
        setRetry(null);
        setNotice("");
        setStreaming(true);
        try {
            await streamChat(documentId, { request_id: requestId, message: question, session_id: sessionId ?? undefined }, (frame) => {
                if (signal.aborted) return;
                switch (frame.type) {
                    case "sources":
                        setSessionId(frame.session_id);
                        patchAnswer({ turn_id: frame.turn_id, sources: frame.sources });
                        break;
                    case "token":
                        patchAnswer((message) => ({ content: message.content + frame.text }));
                        break;
                    case "done":
                        patchAnswer({
                            id: frame.message_id,
                            state: "completed",
                            cited: frame.cited,
                            unsupported: frame.unsupported,
                        });
                        setQuota((previous) => previous && { ...previous, remaining: frame.remaining });
                        setNotice("Answer ready.");
                        break;
                    case "error":
                        fail(questionError(frame.code));
                        break;
                }
            }, signal);
        } catch (error) {
            if (!signal.aborted) {
                fail(error instanceof AiAssistantError
                    ? questionError(error.code, error.status)
                    : questionError("stream_interrupted"));
            }
        } finally {
            if (!signal.aborted && controllers.current.stream === streamController) {
                setStreaming(false);
                void readSessions();
                void readQuota();
            }
        }
    };

    const stop = () => {
        controllers.current.stream?.abort();
        setStreaming(false);
        setMessages((previous) => ({
            ...previous,
            items: previous.items.map((message) => message.role === "assistant" && message.state === "pending"
                ? { ...message, state: "interrupted" }
                : message),
        }));
        const question = messages.items.findLast(({ role }) => role === "user");
        setRetry(question?.content ?? null);
        setNotice("Stopped. Refresh the chat to check its saved state.");
        void readSessions();
        void readQuota();
    };

    return (
        <div className="grid min-w-0 gap-4 md:grid-cols-4">
            <aside aria-label="Saved chats" className="min-w-0 space-y-3 rounded-xl border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">Saved chats</h3>
                    <button type="button" className={BUTTON} onClick={() => openChat(null)} disabled={streaming || deleting}>
                        New chat
                    </button>
                </div>
                {sessions?.items.length === 0 && <p className="text-sm text-muted">No saved chats.</p>}
                {sessions && sessions.items.length > 0 && (
                    <ul className="space-y-1">
                        {sessions.items.map((session) => (
                            <li key={session.id}>
                                <button
                                    type="button"
                                    aria-current={session.id === sessionId ? "true" : undefined}
                                    className="w-full rounded-md px-2 py-1.5 text-left text-sm break-words hover:bg-surface-hover aria-[current=true]:bg-primary/10 aria-[current=true]:font-semibold"
                                    disabled={streaming || deleting}
                                    onClick={() => openChat(session.id)}
                                >
                                    {session.title || "Untitled chat"}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {sessions?.next_cursor && (
                    <button type="button" className={BUTTON} onClick={() => void readSessions(sessions.next_cursor)} disabled={deleting}>
                        More chats
                    </button>
                )}
                <button type="button" className={BUTTON} onClick={() => {
                    setNotice("");
                    void readSessions();
                    void readQuota();
                }} disabled={deleting}>
                    Refresh chats
                </button>
            </aside>
            <div className="min-w-0 space-y-3 md:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-muted">
                        {quota
                            ? `${quota.remaining} of ${quota.limit} questions remaining`
                            : quota === null ? "Quota unavailable" : "Checking quota…"}
                        {quota?.remaining === 0 && ` · Resets ${new Date(quota.reset_at).toLocaleString()}`}
                    </p>
                    {sessionId && (
                        <div className="flex gap-2">
                            <button type="button" className={BUTTON} disabled={streaming || deleting || readingHistory} onClick={() => {
                                setNotice("");
                                void readMessages(sessionId);
                                void readQuota();
                            }}>
                                Refresh chat
                            </button>
                            <button type="button" className={BUTTON} disabled={deleting} onClick={() => void removeChat()}>
                                Delete chat
                            </button>
                        </div>
                    )}
                </div>
                {messages.next_cursor && sessionId && (
                    <button type="button" className={BUTTON} disabled={streaming || deleting || readingHistory} onClick={() => void readMessages(sessionId, messages.next_cursor)}>
                        Older messages
                    </button>
                )}
                <ol aria-label="Conversation" aria-busy={streaming || readingHistory} className="space-y-3">
                    {messages.items.map((message) => (
                        <li key={message.id} className="rounded-xl bg-surface-hover p-3 text-sm text-foreground">
                            <p className="mb-1 font-bold">{message.role === "user" ? "You" : "Assistant"}</p>
                            {message.role === "user"
                                ? <p className="break-words whitespace-pre-wrap">{message.content}</p>
                                : <Answer message={message} />}
                        </li>
                    ))}
                </ol>
                <p role="status" className="text-sm font-medium">
                    {streaming ? "Generating an answer…" : readingHistory ? "Loading chat…" : notice}
                </p>
                <form className="space-y-2" onSubmit={(event) => void send(event)}>
                    <label htmlFor={questionId} className="block text-sm font-semibold">Question</label>
                    <textarea
                        ref={questionRef}
                        id={questionId}
                        aria-describedby={disclosureId}
                        className="block w-full rounded-xl border border-border bg-background px-3 py-2 text-base"
                        rows={3}
                        maxLength={2000}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        disabled={deleting}
                    />
                    <p id={disclosureId} className="text-sm text-muted">
                        Groq processes your question, recent messages, the document title and selected excerpts. Revize deletes chats after 30 days of inactivity. You can delete them sooner from Saved chats.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        {streaming
                            ? <button type="button" className={BUTTON} onClick={stop}>Stop</button>
                            : <button type="submit" className={PRIMARY_BUTTON} disabled={!canSend}>Send</button>}
                        {retry && !streaming && (
                            <button type="button" className={BUTTON} disabled={deleting} onClick={() => {
                                setDraft(retry);
                                setRetry(null);
                                setNotice("Question restored. Send it to try again.");
                                questionRef.current?.focus();
                            }}>
                                Retry
                            </button>
                        )}
                    </div>
                </form>
            </div>
        </div>
    );
}

export default function DocumentAiChat({ documentId, onSignIn }: { documentId: number; onSignIn: () => void }) {
    const [account, setAccount] = useState<Account | null>();

    useEffect(() => {
        let active: Account | null = null;
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            if (active && active.id === session?.user.id) return;
            active?.controller.abort();
            active = session?.user ? { id: session.user.id, controller: new AbortController() } : null;
            setAccount(active);
        });
        return () => {
            active?.controller.abort();
            subscription.unsubscribe();
        };
    }, []);

    if (account === undefined) return <p role="status" className="text-sm text-muted">Checking sign-in…</p>;
    if (!account) {
        return (
            <div className="rounded-xl border border-dashed border-border p-5">
                <p className="mb-3 text-sm text-muted">Sign in to ask questions and access your saved chats.</p>
                <button type="button" className={PRIMARY_BUTTON} onClick={onSignIn}>Sign in</button>
            </div>
        );
    }
    return <ChatWorkspace key={`${documentId}:${account.id}`} documentId={documentId} account={account} />;
}
