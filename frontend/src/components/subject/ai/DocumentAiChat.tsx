"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { History, Plus, RefreshCw, Trash2 } from "lucide-react";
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
import { InfoDisclosure } from "./InfoDisclosure";
import { useAiAccount, type AiAccount } from "./useAiAccount";

const BUTTON = "motion-hover motion-active inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50";
const PRIMARY_BUTTON = "motion-hover motion-active inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50";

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

function ChatWorkspace({ provider, documentId, account }: { provider: string; documentId: number; account: AiAccount }) {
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
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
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
        if (!sessionId || deleting) return;
        setDeleteDialogOpen(false);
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

    const savedCount = sessions?.items.length ?? 0;

    return (
        <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                <p className="font-mono text-xs text-subtle tabular-nums">
                    {quota
                        ? `${quota.remaining}/${quota.limit} left`
                        : quota === null ? "Quota unavailable" : "Checking quota…"}
                    {quota?.remaining === 0 && ` · Resets ${new Date(quota.reset_at).toLocaleString()}`}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                    <DropdownMenu.Root modal={false}>
                        <DropdownMenu.Trigger asChild>
                            <button
                                type="button"
                                aria-label={savedCount > 0 ? `Saved chat history, ${savedCount} chats` : "Saved chat history"}
                                className={BUTTON}
                                disabled={deleting}
                            >
                                <History size={13} strokeWidth={1.5} aria-hidden="true" />
                                <span>History</span>
                                {savedCount > 0 && (
                                    <span className="font-mono text-xs text-subtle tabular-nums">{savedCount}</span>
                                )}
                            </button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                            <DropdownMenu.Content
                                align="end"
                                sideOffset={6}
                                className="motion-dropdown z-[80] w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-surface p-1 shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none"
                            >
                                <div className="flex items-center justify-between border-b border-border px-2.5 py-2">
                                    <span className="text-xs font-medium text-foreground">Saved chats</span>
                                    <button
                                        type="button"
                                        aria-label="Refresh chats"
                                        className="motion-hover inline-flex size-6 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
                                        onClick={() => {
                                            setNotice("");
                                            void readSessions();
                                            void readQuota();
                                        }}
                                        disabled={deleting}
                                    >
                                        <RefreshCw size={12} strokeWidth={1.5} aria-hidden="true" />
                                    </button>
                                </div>
                                <div className="custom-scrollbar max-h-60 overflow-y-auto py-1">
                                    {savedCount === 0 ? (
                                        <p className="px-2.5 py-4 text-center text-xs text-muted">
                                            No saved chats yet.
                                        </p>
                                    ) : (
                                        sessions?.items.map((session) => (
                                            <DropdownMenu.Item
                                                key={session.id}
                                                disabled={streaming || deleting}
                                                aria-current={session.id === sessionId ? "true" : undefined}
                                                onSelect={() => openChat(session.id)}
                                                className="cursor-pointer truncate rounded-lg px-2.5 py-2 text-xs text-foreground outline-none hover:bg-surface-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-hover aria-[current=true]:bg-accent aria-[current=true]:font-medium"
                                            >
                                                {session.title || "Untitled chat"}
                                            </DropdownMenu.Item>
                                        ))
                                    )}
                                </div>
                                {sessions?.next_cursor && (
                                    <div className="border-t border-border p-1">
                                        <DropdownMenu.Item
                                            disabled={deleting}
                                            onSelect={(event) => {
                                                event.preventDefault();
                                                void readSessions(sessions.next_cursor);
                                            }}
                                            className="cursor-pointer rounded-lg px-2.5 py-1.5 text-center text-xs font-medium text-muted outline-none hover:bg-surface-hover hover:text-foreground data-[highlighted]:bg-surface-hover"
                                        >
                                            More chats
                                        </DropdownMenu.Item>
                                    </div>
                                )}
                            </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                    </DropdownMenu.Root>

                    <button type="button" className={BUTTON} onClick={() => openChat(null)} disabled={streaming || deleting}>
                        <Plus size={13} strokeWidth={1.5} aria-hidden="true" />
                        <span>New chat</span>
                    </button>

                    {sessionId && (
                        <>
                            <button
                                type="button"
                                aria-label="Refresh chat"
                                title="Refresh chat"
                                className={`${BUTTON} w-8 px-0`}
                                disabled={streaming || deleting || readingHistory}
                                onClick={() => {
                                    setNotice("");
                                    void readMessages(sessionId);
                                    void readQuota();
                                }}
                            >
                                <RefreshCw size={13} strokeWidth={1.5} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                aria-label="Delete chat"
                                title="Delete chat"
                                className={`${BUTTON} w-8 px-0 text-destructive hover:bg-destructive/10`}
                                disabled={deleting}
                                onClick={() => setDeleteDialogOpen(true)}
                            >
                                <Trash2 size={13} strokeWidth={1.5} aria-hidden="true" />
                            </button>
                        </>
                    )}
                </div>
            </div>

            {messages.next_cursor && sessionId && (
                <button type="button" className={BUTTON} disabled={streaming || deleting || readingHistory} onClick={() => void readMessages(sessionId, messages.next_cursor)}>
                    Older messages
                </button>
            )}
            <ol aria-label="Conversation" aria-busy={streaming || readingHistory} className="space-y-3">
                {messages.items.map((message) => (
                    <li key={message.id} className="rounded-xl border border-border/60 bg-surface-hover p-3 text-sm text-foreground">
                        <p className="mb-1 text-xs font-medium text-subtle">{message.role === "user" ? "You" : "Assistant"}</p>
                        {message.role === "user"
                            ? <p className="break-words whitespace-pre-wrap">{message.content}</p>
                            : <Answer message={message} />}
                    </li>
                ))}
            </ol>
            {(streaming || readingHistory || notice) && (
                <p role="status" className="text-xs font-medium text-muted">
                    {streaming ? "Generating an answer…" : readingHistory ? "Loading chat…" : notice}
                </p>
            )}
            <form className="space-y-2" onSubmit={(event) => void send(event)}>
                <label htmlFor={questionId} className="block text-xs font-medium text-muted">Question</label>
                <textarea
                    ref={questionRef}
                    id={questionId}
                    aria-describedby={disclosureId}
                    className="motion-focus block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none placeholder:text-subtle focus:border-primary"
                    rows={2}
                    maxLength={2000}
                    placeholder="Ask about this document…"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    disabled={deleting}
                />
                <div className="relative flex items-center justify-between gap-2">
                    <div id={disclosureId} className="flex min-w-0 items-center gap-1.5 text-xs text-subtle">
                        <span className="truncate">{provider} processes excerpts &amp; messages</span>
                        <InfoDisclosure
                            label="Data retention and privacy details"
                            content={`${provider} processes your question, recent messages, the document title and selected excerpts. Revize deletes chats after 30 days of inactivity. You can delete them sooner from History.`}
                        />
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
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
                        {streaming
                            ? <button type="button" className={BUTTON} onClick={stop}>Stop</button>
                            : <button type="submit" className={PRIMARY_BUTTON} disabled={!canSend}>Send</button>}
                    </div>
                </div>
            </form>

            <AlertDialog.Root open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <AlertDialog.Portal>
                    <AlertDialog.Overlay className="motion-modal fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm" />
                    <AlertDialog.Content className="motion-modal fixed top-1/2 left-1/2 z-[101] w-[calc(100%-2rem)] max-w-sm -translate-1/2 rounded-2xl border border-border bg-surface p-6 shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none">
                        <AlertDialog.Title className="text-lg font-medium text-foreground">
                            Delete chat
                        </AlertDialog.Title>
                        <AlertDialog.Description className="mt-2 text-sm text-muted">
                            Delete this chat and all its messages? This cannot be undone.
                        </AlertDialog.Description>
                        <div className="mt-5 flex justify-end gap-2">
                            <AlertDialog.Cancel asChild>
                                <button type="button" className={BUTTON}>
                                    Cancel
                                </button>
                            </AlertDialog.Cancel>
                            <AlertDialog.Action asChild>
                                <button
                                    type="button"
                                    disabled={deleting}
                                    onClick={() => void removeChat()}
                                    className="motion-hover motion-active inline-flex h-8 items-center justify-center rounded-lg bg-destructive px-3 text-xs font-medium text-destructive-foreground hover:opacity-90 disabled:opacity-50"
                                >
                                    Delete chat
                                </button>
                            </AlertDialog.Action>
                        </div>
                    </AlertDialog.Content>
                </AlertDialog.Portal>
            </AlertDialog.Root>
        </div>
    );
}

export default function DocumentAiChat({ provider, documentId, onSignIn }: { provider: string; documentId: number; onSignIn: () => void }) {
    const account = useAiAccount();

    if (account === undefined) return <p role="status" className="text-sm text-muted">Checking sign-in…</p>;
    if (!account) {
        return (
            <div className="rounded-xl border border-dashed border-border p-5">
                <p className="mb-3 text-sm text-muted">Sign in to ask questions and access your saved chats.</p>
                <button type="button" className={PRIMARY_BUTTON} onClick={onSignIn}>Sign in</button>
            </div>
        );
    }
    return <ChatWorkspace provider={provider} key={`${documentId}:${account.id}`} documentId={documentId} account={account} />;
}
