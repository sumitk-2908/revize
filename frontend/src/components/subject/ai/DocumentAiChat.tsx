"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
    History,
    Plus,
    RefreshCw,
    Trash2,
    MessageCircle,
    Lightbulb,
    ListChecks,
    ArrowRight,
    X,
    ArrowUp,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
    AiAssistantError,
    deleteChatSession,
    getAiQuota,
    listChatMessages,
    listChatSessions,
    streamChat,
    type ChatMessage,
    type AiStatus,
} from "@/app/lib/api/ai-assistant";
import { InfoDisclosure } from "./InfoDisclosure";
import { useAiAccount, type AiAccount } from "./useAiAccount";

import { requestAuthPrompt } from "@/app/lib/auth-prompts";
import { defaults, errorMessage, runTutor, TutorCard, type Mode, type TutorOptions, type TutorReply } from "./AiTutorLab";

const modes = {
    ask: {
        title: "Ask",
        icon: MessageCircle,
        hint: "Find a passage",
        label: "Question",
        placeholder: "Ask about this document…",
        limit: 2000,
    },
    explain: {
        title: "Explain",
        icon: Lightbulb,
        hint: "Unpack a concept",
        label: "Concept or excerpt",
        placeholder: "Which concept or passage?",
        limit: 2000,
    },
    practice: {
        title: "Practice",
        icon: ListChecks,
        hint: "Practice with this file",
        label: "Topic",
        placeholder: "What would you like to practice?",
        limit: 2000,
    },
};
const tones = {
    ask: "border-border bg-surface-hover text-muted",
    explain: "border-warning/25 bg-surface text-warning",
    practice: "border-success/25 bg-surface text-success",
};
type Props = {
    documentId: number;
    documentTitle?: string;
    panelAction?: ReactNode;
    renderCommunityAction?: (question: string) => ReactNode;
    status: AiStatus;
};
type Turn = { id: string; after: string | undefined; input: string; reply: TutorReply };
const BUTTON =
    "motion-hover motion-active inline-flex h-8 shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:bg-accent disabled:text-muted";
const PRIMARY_BUTTON =
    "motion-hover motion-active inline-flex h-8 shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:bg-accent disabled:text-muted";

type RequestSlot = "sessions" | "messages" | "quota" | "stream" | "delete";
type Sessions = Awaited<ReturnType<typeof listChatSessions>>;
type Messages = Awaited<ReturnType<typeof listChatMessages>>;
type Quota = Awaited<ReturnType<typeof getAiQuota>>;

export function StudyAiHeader({ children }: { children: ReactNode }) {
    return (
        <header className="flex min-h-12 shrink-0 items-center gap-1.5 border-b border-border px-3">
            <h2 className="mr-auto whitespace-nowrap text-sm font-semibold text-foreground">Study AI</h2>
            {children}
        </header>
    );
}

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
    if (code === "stream_interrupted")
        return "The connection ended before the answer finished. Refresh the chat to check whether it was saved.";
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
            ].map(
                ({ label, sources }) =>
                    sources.length > 0 && (
                        <div key={label} className="mt-3 space-y-1 text-sm">
                            <p className="font-semibold">{label}</p>
                            {sources.map((source) => (
                                <details
                                    key={source.n}
                                    id={`${anchor}-source-${source.n}`}
                                    className="rounded-md border border-border px-2 py-1"
                                >
                                    <summary className="cursor-pointer font-medium tabular-nums">
                                        Source {source.n}
                                        {source.page === null ? "" : ` · Page ${source.page}`}
                                    </summary>
                                    <blockquote className="mt-2 border-s-2 border-border-strong ps-3 wrap-anywhere whitespace-pre-wrap text-muted">
                                        {source.excerpt}
                                    </blockquote>
                                </details>
                            ))}
                        </div>
                    ),
            )}
        </>
    );
}

function ChatWorkspace({
    status,
    documentId,
    documentTitle,
    panelAction,
    renderCommunityAction,
    account,
}: Props & { account: AiAccount | null | undefined }) {
    const available: Mode[] = [];
    if (status.chat) available.push("ask");
    if (status.tutor) available.push("explain", "practice");
    const [mode, setMode] = useState<Mode>(available[0]);
    const [options, setOptions] = useState<TutorOptions>(defaults);
    const [turns, setTurns] = useState<Turn[]>([]);
    const [menuOpen, setMenuOpen] = useState(false);
    const [menuContainer, setMenuContainer] = useState<HTMLDivElement | null>(null);
    const [expired, setExpired] = useState(false);
    const thread = useRef<HTMLDivElement>(null);
    const followStream = useRef(true);
    const provider = status.sarvam_tasks?.includes(mode === "ask" ? "rag_chat" : "tutor_" + mode) ? "Sarvam AI" : "Groq";
    const gradingProvider = status.sarvam_tasks?.includes("tutor_grade") ? "Sarvam AI" : "Groq";
    const gradingNotice = status.grading && gradingProvider !== provider ? ` ${gradingProvider} handles answer checks.` : "";
    const signIn = () => requestAuthPrompt(mode === "ask" ? "documentChat" : "documentTutor");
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
    useEffect(() => {
        const field = questionRef.current;
        if (!field) return;
        field.style.height = "auto";
        field.style.height = field.scrollHeight + "px";
    }, [draft, mode, account]);

    const choose = (next: Mode, value = draft, override: Partial<TutorOptions> = {}) => {
        if (streaming || deleting) return;
        setMode(next);
        setDraft(value);
        setOptions({ ...defaults, ...override });
        setNotice("");
        setRetry(null);
        requestAnimationFrame(() => questionRef.current?.focus());
    };
    const resetComposer = () => {
        setTurns([]);
        setMode(available[0]);
        setOptions(defaults);
        setDraft("");
    };
    const disclosureId = useId();

    const start = useCallback(
        (slot: RequestSlot) => {
            controllers.current[slot]?.abort();
            const controller = new AbortController();
            controllers.current[slot] = controller;
            return account ? AbortSignal.any([account.controller.signal, controller.signal]) : AbortSignal.abort();
        },
        [account],
    );

    const readSessions = useCallback(
        (cursor: string | null = null) => {
            if (!status.chat) return;
            const signal = start("sessions");
            return listChatSessions(documentId, cursor, signal)
                .then((page) => {
                    if (signal.aborted) return;
                    setSessions((previous) => ({
                        items: [...(cursor ? (previous?.items ?? []) : []), ...page.items].filter(
                            (session, index, all) => all.findIndex(({ id }) => id === session.id) === index,
                        ),
                        next_cursor: page.next_cursor,
                    }));
                })
                .catch(() => {
                    if (!signal.aborted) {
                        setSessions((previous) => previous ?? { items: [], next_cursor: null });
                        setNotice("Saved chats could not be loaded.");
                    }
                });
        },
        [documentId, start, status.chat],
    );

    const readQuota = useCallback(() => {
        const signal = start("quota");
        return getAiQuota(signal)
            .then((next) => {
                if (!signal.aborted) setQuota(next);
            })
            .catch(() => {
                if (!signal.aborted) setQuota(null);
            });
    }, [start]);

    useEffect(() => {
        if (!account) return;
        const activeControllers = controllers.current;
        void readSessions();
        void readQuota();
        return () => Object.values(activeControllers).forEach((controller) => controller.abort());
    }, [account, readQuota, readSessions]);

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
        resetComposer();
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
            setSessions(
                (previous) =>
                    previous && {
                        ...previous,
                        items: previous.items.filter(({ id }) => id !== sessionId),
                    },
            );
            setSessionId(null);
            setMessages({ items: [], next_cursor: null });
            resetComposer();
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
    const canSend =
        draft.trim() &&
        draft.length <= modes[mode].limit &&
        !streaming &&
        !pending &&
        !readingHistory &&
        !deleting &&
        quota?.remaining !== 0;

    const send = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!canSend || !account || account.controller.signal.aborted) return;
        followStream.current = true;
        if (mode !== "ask") {
            const signal = start("stream");
            setStreaming(true);
            setNotice("");
            const input = draft.trim();
            try {
                const reply = await runTutor(mode, options, input, documentId, account.id, signal);
                if (signal.aborted) return;
                setTurns((previous) => [...previous, { id: crypto.randomUUID(), input, reply, after: messages.items.at(-1)?.id }]);
                setQuota((previous) => previous && { ...previous, remaining: reply.result.remaining });
                setDraft("");
                setOptions(defaults);
                setMode(available[0]);
            } catch (error) {
                if (signal.aborted) return;
                setExpired(error instanceof AiAssistantError && error.status === 401);
                setNotice(errorMessage(error, false));
            } finally {
                if (!signal.aborted) {
                    setStreaming(false);
                    void readQuota();
                }
            }
            return;
        }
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
                items: previous.items.map((item) =>
                    item.id === assistantId ? { ...item, ...(typeof patch === "function" ? patch(item) : patch) } : item,
                ),
            }));
        };
        const fail = (message: string, stopped = false) => {
            patchAnswer({ state: stopped ? "interrupted" : "failed" });
            setRetry(question);
            setNotice(message);
        };

        setMessages((previous) => ({
            ...previous,
            items: [
                ...previous.items,
                { ...optimistic, id: requestId, role: "user", content: question, state: "completed" },
                optimistic,
            ],
        }));
        setDraft("");
        setRetry(null);
        setNotice("");
        setStreaming(true);
        try {
            await streamChat(
                documentId,
                { request_id: requestId, message: question, session_id: sessionId ?? undefined },
                (frame) => {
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
                },
                signal,
            );
        } catch (error) {
            if (!signal.aborted) {
                fail(error instanceof AiAssistantError ? questionError(error.code, error.status) : questionError("stream_interrupted"));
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
        if (mode !== "ask") {
            setNotice("Request stopped.");
            void readQuota();
            return;
        }
        setMessages((previous) => ({
            ...previous,
            items: previous.items.map((message) =>
                message.role === "assistant" && message.state === "pending" ? { ...message, state: "interrupted" } : message,
            ),
        }));
        const question = messages.items.findLast(({ role }) => role === "user");
        setRetry(question?.content ?? null);
        setNotice("Stopped. Refresh the chat to check its saved state.");
        void readSessions();
        void readQuota();
    };

    // Tutor results are temporary. Anchor them to the preceding Ask message so history pagination preserves order.
    const byAnchor = new Map<string | undefined, Turn[]>();
    const ids = new Set(messages.items.map((message) => message.id));
    for (const turn of turns) {
        const key = turn.after && ids.has(turn.after) ? turn.after : undefined;
        byAnchor.set(key, [...(byAnchor.get(key) ?? []), turn]);
    }
    const renderTurns = (anchor?: string) =>
        account && byAnchor.get(anchor)?.map(({ id, input, reply }) => (
            <li key={id} className="space-y-2 text-sm">
                <p className="ml-6 rounded-xl bg-surface-hover p-3 whitespace-pre-wrap break-words">
                    {input}
                </p>
                <TutorCard
                    reply={reply}
                    documentId={documentId}
                    userId={account.id}
                    grading={status.grading && !streaming && !deleting && !expired && quota?.remaining !== 0}
                    onRemaining={(remaining) => setQuota((previous) => previous && { ...previous, remaining })}
                    onFollowUp={(next) => choose(next, input, { level: "eli5" })}
                />
                {renderCommunityAction?.(input)}
            </li>
        ));

    useEffect(() => {
        const list = thread.current;
        if (!list || readingHistory) return;
        if (streaming || notice) {
            if (followStream.current) list.scrollTop = list.scrollHeight;
        } else if (turns.length) {
            const last = list.querySelector('[aria-label="Conversation"] > li:last-child');
            if (last) list.scrollTop += last.getBoundingClientRect().top - list.getBoundingClientRect().top;
        }
    }, [streaming, notice, turns, readingHistory, messages.items]);

    const savedCount = sessions?.items.length ?? 0;
    const hasConversation = !!sessionId || messages.items.length > 0 || turns.length > 0 || streaming;
    const documentName = documentTitle?.trim() || "this document";
    const topic = documentName.slice(0, 240);
    const explanationMode = status.tutor ? "explain" : "ask";
    const starters: { key: Mode; prompt: string }[] = [
        status.chat
            ? { key: "ask", prompt: `What are the key points in ${topic}, and which pages cover them?` }
            : { key: "explain", prompt: `Explain the main ideas in ${topic}` },
        { key: explanationMode, prompt: `Show me a worked example of ${topic}` },
    ];
    if (status.tutor) starters.push({
        key: "practice",
        prompt: `Give me 2 MCQs and 1 short answer on ${topic}${status.grading ? " and grade my written answer" : ""}`,
    });

    return (
        <div ref={setMenuContainer} className="flex h-full min-w-0 flex-col text-foreground">
            <StudyAiHeader>
                {quota && (
                    <Tooltip.Provider>
                        <Tooltip.Root>
                            <Tooltip.Trigger asChild>
                                <span tabIndex={0} className="shrink-0 rounded-md bg-surface-hover px-1.5 py-1 text-xs whitespace-nowrap text-muted tabular-nums">
                                    {quota.remaining}/{quota.limit} left
                                </span>
                            </Tooltip.Trigger>
                            <Tooltip.Portal>
                                <Tooltip.Content sideOffset={6} className="z-[90] rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground shadow-sm">
                                    {quota.reset_at ? `Resets ${new Date(quota.reset_at).toLocaleString()}` : "Study AI request quota"}
                                </Tooltip.Content>
                            </Tooltip.Portal>
                        </Tooltip.Root>
                    </Tooltip.Provider>
                )}
                {status.chat && (
                    <DropdownMenu.Root modal={false}>
                        <DropdownMenu.Trigger asChild>
                            <button
                                type="button"
                                aria-label={savedCount > 0 ? `Saved chat history, ${savedCount} chats` : "Saved chat history"}
                                title="History"
                                className={`${BUTTON} w-8 px-0`}
                                disabled={!account || deleting}
                            >
                                <History size={13} strokeWidth={1.5} aria-hidden="true" />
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
                                        <p className="px-2.5 py-4 text-center text-xs text-muted">No saved chats yet.</p>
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
                                {sessionId && (
                                    <div className="border-t border-border pt-1">
                                        <DropdownMenu.Item
                                            disabled={streaming || deleting || readingHistory}
                                            onSelect={() => {
                                                setNotice("");
                                                void readMessages(sessionId);
                                                void readQuota();
                                            }}
                                            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-hover"
                                        >
                                            <RefreshCw size={13} strokeWidth={1.5} aria-hidden="true" />
                                            Refresh chat
                                        </DropdownMenu.Item>
                                        <DropdownMenu.Item
                                            disabled={deleting}
                                            onSelect={() => setDeleteDialogOpen(true)}
                                            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-destructive outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-destructive/10"
                                        >
                                            <Trash2 size={13} strokeWidth={1.5} aria-hidden="true" />
                                            Delete chat
                                        </DropdownMenu.Item>
                                    </div>
                                )}
                            </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                )}

                {hasConversation && (
                    <button type="button" className={BUTTON} onClick={() => {
                        openChat(null);
                        questionRef.current?.focus();
                    }} disabled={streaming || deleting}>
                        <Plus size={13} strokeWidth={1.5} aria-hidden="true" />
                        <span>New chat</span>
                    </button>
                )}
                {panelAction}
            </StudyAiHeader>
            <div
                ref={thread}
                onScroll={(event) => {
                    const list = event.currentTarget;
                    followStream.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
                }}
                className={`custom-scrollbar min-h-0 flex-1 overflow-y-auto p-3 ${hasConversation ? "space-y-3" : "flex flex-col"} ${menuOpen && !hasConversation ? "mb-40" : ""}`}
            >
                {!hasConversation && !readingHistory && (
                    <div className="my-auto w-full shrink-0 space-y-3 py-3" role="group" aria-label="Suggested questions">
                        {starters.map(({ key, prompt }) => {
                            const { icon: Icon, title } = modes[key];
                            return (
                                <button
                                    key={prompt}
                                    type="button"
                                    aria-label={`${title} ${prompt}`}
                                    title={prompt}
                                    className="motion-hover block w-full rounded-2xl border border-border bg-surface p-4 text-left text-sm hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-primary"
                                    onClick={() => {
                                        if (!account || expired) return requestAuthPrompt(key === "ask" ? "documentChat" : "documentTutor");
                                        choose(key, prompt);
                                    }}
                                >
                                    <span className="mb-2 flex items-center justify-between">
                                        <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium ${tones[key]}`}>
                                            <Icon size={14} /> {title}
                                        </span>
                                        <ArrowRight size={16} className="text-subtle" />
                                    </span>
                                    <span className="line-clamp-3 break-words">{prompt}</span>
                                </button>
                            );
                        })}
                    </div>
                )}
                {messages.next_cursor && sessionId && (
                    <button
                        type="button"
                        className={BUTTON}
                        disabled={streaming || deleting || readingHistory}
                        onClick={() => void readMessages(sessionId, messages.next_cursor)}
                    >
                        Older messages
                    </button>
                )}
                <ol aria-label="Conversation" aria-busy={streaming || readingHistory} className="space-y-3">
                    {renderTurns()}
                    {messages.items.map((message, index) => (
                        <Fragment key={message.id}>
                            <li
                                key={message.id}
                                className="rounded-xl border border-border/60 bg-surface-hover p-3 text-sm text-foreground"
                            >
                                <p className="mb-1 text-xs font-medium text-subtle">{message.role === "user" ? "You" : "Assistant"}</p>
                                {message.role === "user" ? (
                                    <p className="break-words whitespace-pre-wrap">{message.content}</p>
                                ) : (
                                    <>
                                        <Answer message={message} />
                                        {message.state === "completed" && messages.items[index - 1]?.role === "user" && (
                                            <div className="mt-2">{renderCommunityAction?.(messages.items[index - 1].content)}</div>
                                        )}
                                    </>
                                )}
                            </li>
                            {renderTurns(message.id)}
                        </Fragment>
                    ))}
                </ol>
                {(streaming || readingHistory || notice) && (
                    <p role="status" className="text-xs font-medium text-muted">
                        {streaming ? "Generating an answer…" : readingHistory ? "Loading chat…" : notice}
                    </p>
                )}
            </div>
            {!account || expired ? (
                <div className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                    {account === undefined ? (
                        "Checking sign-in…"
                    ) : (
                        <>
                            <span>Sign in to use Study AI.</span>
                            <button type="button" className={PRIMARY_BUTTON} onClick={signIn}>
                                Sign in
                            </button>
                        </>
                    )}
                </div>
            ) : (
                <form
                    onSubmit={send}
                    className="mx-3 max-h-[55%] shrink-0 overflow-y-auto rounded-2xl border border-border bg-background p-2 focus-within:border-primary"
                >
                    <div className="flex min-w-0 items-center gap-2">
                        {status.tutor && (
                            <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
                                <DropdownMenu.Trigger asChild>
                                    <button type="button" aria-label="Choose mode" disabled={streaming || deleting}
                                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-hover hover:bg-border focus-visible:ring-2 focus-visible:ring-primary">
                                        {menuOpen ? <X size={18} /> : <Plus size={18} />}
                                    </button>
                                </DropdownMenu.Trigger>
                                {/* Keep menu focus inside the mobile Study AI dialog. */}
                                <DropdownMenu.Portal container={menuContainer}>
                                    <DropdownMenu.Content side="top" align="start" sideOffset={18} collisionPadding={8}
                                        className="z-[100] max-h-36 w-60 overflow-y-auto rounded-2xl border border-border bg-surface p-2 text-foreground shadow-xl">
                                        {(["explain", "practice"] as const).map((key) => {
                                            const { icon: Icon, title, hint } = modes[key];
                                            return (
                                                <DropdownMenu.Item key={key} aria-label={title} onSelect={() => choose(key)}
                                                    className="flex cursor-pointer items-center gap-3 rounded-xl p-2 outline-none data-[highlighted]:bg-surface-hover">
                                                    <span className={`rounded-lg border p-2 ${tones[key]}`}><Icon size={16} /></span>
                                                    <span className="text-sm font-medium">{title}<span className="block text-xs font-normal text-muted">{hint}</span></span>
                                                </DropdownMenu.Item>
                                            );
                                        })}
                                    </DropdownMenu.Content>
                                </DropdownMenu.Portal>
                            </DropdownMenu.Root>
                        )}
                        {mode !== "ask" && (
                            <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-1 text-xs font-medium ${tones[mode]}`}>
                                {modes[mode].title}
                                {status.chat && (
                                    <button type="button" disabled={streaming || deleting} className="ml-1 p-1" aria-label="Remove mode" onClick={() => choose("ask")}>
                                        <X size={13} />
                                    </button>
                                )}
                            </span>
                        )}
                        <textarea
                            ref={questionRef}
                            rows={1}
                            disabled={streaming || deleting}
                            aria-label={modes[mode].label}
                            aria-describedby={disclosureId}
                            placeholder={modes[mode].placeholder}
                            maxLength={modes[mode].limit}
                            className="max-h-[15dvh] min-h-9 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-2 text-base leading-5 outline-none placeholder:text-muted lg:text-sm"
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                        />
                        {streaming ? (
                            <button key="stop" type="button" className={BUTTON} onClick={stop}>
                                Stop
                            </button>
                        ) : (
                            <button
                                key="send"
                                type="submit"
                                aria-label="Send"
                                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background disabled:bg-accent disabled:text-muted"
                                disabled={!canSend}
                            >
                                <ArrowUp size={17} />
                            </button>
                        )}
                    </div>
                    {retry && !streaming && (
                        <button type="button" className={BUTTON} onClick={() => choose("ask", retry)}>Retry</button>
                    )}
                    {quota?.remaining === 0 && <p className="text-xs text-muted">Resets {new Date(quota.reset_at).toLocaleString()}</p>}
                </form>
            )}
            <footer id={disclosureId} className="relative mx-3 flex shrink-0 items-center justify-center gap-1 py-2 text-xs text-muted">
                <span>{provider + " processes excerpts & messages" + gradingNotice}</span>
                <InfoDisclosure
                    label="Data retention and privacy details"
                    content={
                        provider +
                        " processes your question, selected passages and the document title. Chat includes recent messages. Saved chats expire after 30 days of inactivity and can be deleted sooner. Tutor responses are temporary. Practice prompts and rubrics are available for grading for up to 30 minutes." + gradingNotice
                    }
                />
            </footer>
            <AlertDialog.Root open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <AlertDialog.Portal>
                    <AlertDialog.Overlay className="motion-modal fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm" />
                    <AlertDialog.Content className="motion-modal fixed top-1/2 left-1/2 z-[101] w-[calc(100%-2rem)] max-w-sm -translate-1/2 rounded-2xl border border-border bg-surface p-6 shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none">
                        <AlertDialog.Title className="text-lg font-medium text-foreground">Delete chat</AlertDialog.Title>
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

export default function DocumentAiChat(props: Props) {
    const account = useAiAccount();
    return <ChatWorkspace key={props.documentId + ":" + account?.id} {...props} account={account} />;
}
