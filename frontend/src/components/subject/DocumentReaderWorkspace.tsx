"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import {
    BookOpen,
    MessageSquare,
    PanelRightClose,
    PanelRightOpen,
    X,
} from "lucide-react";
import { useSidebar } from "@/app/context/SidebarContext";
import { supabase } from "@/app/lib/api/core";
import PDFViewerWrapper from "@/components/pdf/PDFViewerWrapper";
import { CommentSection } from "@/components/comments/CommentSection";
import AiStudyTools from "@/components/subject/AiStudyTools";
import type { SummaryContent } from "@/components/subject/study/payload";

type ReaderTab = "study" | "discussion";

const DESKTOP_QUERY = "(min-width: 1024px)";

function subscribeDesktop(callback: () => void) {
    if (typeof window === "undefined") return () => {};
    const media = window.matchMedia(DESKTOP_QUERY);
    media.addEventListener("change", callback);
    return () => media.removeEventListener("change", callback);
}

function getDesktopSnapshot() {
    if (typeof window === "undefined") return true;
    return window.matchMedia(DESKTOP_QUERY).matches;
}

/** Server always renders the desktop split-pane so SSR summary HTML stays indexable. */
function getDesktopServerSnapshot() {
    return true;
}

const PANE_TRIGGER =
    "motion-hover inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface-hover data-[state=active]:bg-surface data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_2px_rgba(17,17,19,0.04)] dark:data-[state=active]:shadow-none";

export default function DocumentReaderWorkspace({
    documentMeta,
    summary,
}: {
    documentMeta: { id: number; [key: string]: unknown };
    summary: SummaryContent | null;
}) {
    const isDesktop = useSyncExternalStore(
        subscribeDesktop,
        getDesktopSnapshot,
        getDesktopServerSnapshot,
    );
    const { setReaderCollapsed } = useSidebar();
    useEffect(() => {
        if (!isDesktop || !getDesktopSnapshot()) return;
        setReaderCollapsed(true);
        return () => setReaderCollapsed(null);
    }, [documentMeta.id, isDesktop, setReaderCollapsed]);

    const [activeTab, setActiveTab] = useState<ReaderTab>("study");
    const [isPaneCollapsed, setIsPaneCollapsed] = useState(false);
    const sheetTrigger = useRef<HTMLButtonElement>(null);
    const [mobileSheet, setMobileSheet] = useState<ReaderTab | null>(null);
    const [commentCount, setCommentCount] = useState<number | null>(null);

    // Fetch lightweight count on mobile before the Discussion sheet is ever opened.
    useEffect(() => {
        if (isDesktop || commentCount !== null) return;
        let cancelled = false;
        void supabase
            .from("document_comments")
            .select("id", { count: "exact", head: true })
            .eq("document_id", documentMeta.id)
            .then(({ count, error }) => {
                if (!cancelled && !error && typeof count === "number") {
                    setCommentCount(count);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [isDesktop, documentMeta.id, commentCount]);

    const openDesktopTab = (tab: ReaderTab) => {
        setActiveTab(tab);
        setIsPaneCollapsed(false);
    };

    const countLabel = commentCount === null ? null : `${commentCount}`;

    return (
        <div className="min-w-0">
            <div className="flex min-w-0 flex-col lg:h-[calc(100dvh-8.5rem)] lg:min-h-[520px] lg:flex-row lg:gap-4">
                <div className="h-[calc(100dvh-14.5rem)] min-h-[380px] min-w-0 flex-1 lg:h-full">
                    <PDFViewerWrapper documentMeta={documentMeta} className="h-full" />
                </div>

                {isDesktop && (
                    <>
                        <aside
                            aria-label="Study AI and discussion"
                            hidden={isPaneCollapsed}
                            className={isPaneCollapsed
                                ? "hidden"
                                : "hidden min-h-0 w-[380px] shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface lg:flex xl:w-[420px]"}
                        >
                            <Tabs.Root
                                value={activeTab}
                                onValueChange={(next) => setActiveTab(next as ReaderTab)}
                                className="flex min-h-0 flex-1 flex-col"
                            >
                                <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-2">
                                    <Tabs.List
                                        aria-label="Reader side panel"
                                        className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-border bg-surface-hover p-0.5"
                                    >
                                        <Tabs.Trigger value="study" className={PANE_TRIGGER}>
                                            <BookOpen size={13} strokeWidth={1.5} aria-hidden="true" />
                                            <span>Study AI</span>
                                        </Tabs.Trigger>
                                        <Tabs.Trigger value="discussion" className={PANE_TRIGGER}>
                                            <MessageSquare size={13} strokeWidth={1.5} aria-hidden="true" />
                                            <span>Discussion</span>
                                            {countLabel !== null && (
                                                <span className="font-mono text-xs text-subtle tabular-nums">
                                                    {countLabel}
                                                </span>
                                            )}
                                        </Tabs.Trigger>
                                    </Tabs.List>
                                    <button
                                        type="button"
                                        aria-label="Collapse side panel"
                                        title="Collapse side panel"
                                        onClick={() => setIsPaneCollapsed(true)}
                                        className="motion-hover inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
                                    >
                                        <PanelRightClose size={16} strokeWidth={1.5} aria-hidden="true" />
                                    </button>
                                </div>

                                {/* Both panels stay mounted so summary HTML remains in SSR DOM and state persists across tab switches. */}
                                <Tabs.Content
                                    value="study"
                                    forceMount
                                    hidden={activeTab !== "study"}
                                    className="min-h-0 flex-1 overflow-hidden focus-visible:outline-none data-[state=inactive]:hidden"
                                >
                                    <AiStudyTools
                                        key={documentMeta.id}
                                        documentId={documentMeta.id}
                                        summary={summary}
                                        embedded
                                    />
                                </Tabs.Content>

                                <Tabs.Content
                                    value="discussion"
                                    forceMount
                                    hidden={activeTab !== "discussion"}
                                    className="custom-scrollbar min-h-0 flex-1 flex-col overflow-y-auto focus-visible:outline-none data-[state=active]:flex data-[state=inactive]:hidden"
                                >
                                    <CommentSection
                                        documentId={documentMeta.id}
                                        embedded
                                        onCountChange={setCommentCount}
                                    />
                                </Tabs.Content>
                            </Tabs.Root>
                        </aside>

                        {isPaneCollapsed && (
                            <div
                                aria-label="Expand reader side panel"
                                className="hidden w-11 shrink-0 flex-col items-center gap-2 rounded-2xl border border-border bg-surface py-2.5 lg:flex"
                            >
                                <button
                                    type="button"
                                    aria-label="Expand side panel"
                                    title="Expand side panel"
                                    onClick={() => setIsPaneCollapsed(false)}
                                    className="motion-hover inline-flex size-8 items-center justify-center rounded-lg text-muted outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
                                >
                                    <PanelRightOpen size={16} strokeWidth={1.5} aria-hidden="true" />
                                </button>
                                <span className="h-px w-5 bg-border" aria-hidden="true" />
                                <button
                                    type="button"
                                    aria-label="Open Study AI"
                                    title="Study AI"
                                    onClick={() => openDesktopTab("study")}
                                    className="motion-hover inline-flex size-8 items-center justify-center rounded-lg text-muted outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
                                >
                                    <BookOpen size={16} strokeWidth={1.5} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    aria-label={countLabel !== null ? `Open Discussion (${countLabel})` : "Open Discussion"}
                                    title="Discussion"
                                    onClick={() => openDesktopTab("discussion")}
                                    className="motion-hover flex flex-col items-center justify-center gap-0.5 rounded-lg p-1.5 text-muted outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
                                >
                                    <MessageSquare size={16} strokeWidth={1.5} aria-hidden="true" />
                                    {countLabel !== null && (
                                        <span className="font-mono text-[10px] leading-none text-subtle tabular-nums">
                                            {countLabel}
                                        </span>
                                    )}
                                </button>
                            </div>
                        )}
                    </>
                )}
            </div>

            {!isDesktop && (
                <>
                    {/* Contextual action bar pinned directly above MobileNav */}
                    <div
                        role="toolbar"
                        aria-label="Document study and discussion actions"
                        className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-30 flex h-12 items-center gap-2 border-t border-border bg-surface/95 px-3 backdrop-blur lg:hidden"
                    >
                        <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={(event) => {
                                sheetTrigger.current = event.currentTarget;
                                setMobileSheet("study");
                            }}
                            className="motion-hover motion-active inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-surface-hover px-3 text-sm font-medium text-foreground hover:bg-accent"
                        >
                            <BookOpen size={15} strokeWidth={1.5} aria-hidden="true" className="shrink-0 text-muted" />
                            <span className="truncate">Study AI</span>
                        </button>
                        <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={(event) => {
                                sheetTrigger.current = event.currentTarget;
                                setMobileSheet("discussion");
                            }}
                            className="motion-hover motion-active inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-surface-hover px-3 text-sm font-medium text-foreground hover:bg-accent"
                        >
                            <MessageSquare size={15} strokeWidth={1.5} aria-hidden="true" className="shrink-0 text-muted" />
                            <span className="truncate">Discussion</span>
                            {countLabel !== null && (
                                <span className="font-mono text-xs text-subtle tabular-nums">
                                    {countLabel}
                                </span>
                            )}
                        </button>
                    </div>

                    <Dialog.Root
                        open={mobileSheet !== null}
                        onOpenChange={(open) => {
                            if (!open) setMobileSheet(null);
                        }}
                    >
                        <Dialog.Portal>
                            <Dialog.Overlay className="motion-modal fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm lg:hidden" />
                            <Dialog.Content
                                aria-describedby={undefined}
                                onCloseAutoFocus={(event) => {
                                    event.preventDefault();
                                    sheetTrigger.current?.focus({ preventScroll: true });
                                }}
                                className="motion-sidebar-sheet fixed inset-x-0 bottom-0 z-[61] flex h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-surface shadow-2xl lg:hidden"
                            >
                                <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
                                    <Dialog.Title className="sr-only">
                                        {mobileSheet === "discussion" ? "Discussion" : "Study AI"}
                                    </Dialog.Title>
                                    <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-border bg-surface-hover p-0.5">
                                        <button
                                            type="button"
                                            aria-pressed={mobileSheet === "study"}
                                            onClick={() => setMobileSheet("study")}
                                            className={`motion-hover inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${mobileSheet === "study" ? "bg-surface text-foreground shadow-[0_1px_2px_rgba(17,17,19,0.04)] dark:shadow-none" : "text-muted hover:text-foreground"}`}
                                        >
                                            <BookOpen size={13} strokeWidth={1.5} aria-hidden="true" />
                                            <span>Study AI</span>
                                        </button>
                                        <button
                                            type="button"
                                            aria-pressed={mobileSheet === "discussion"}
                                            onClick={() => setMobileSheet("discussion")}
                                            className={`motion-hover inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${mobileSheet === "discussion" ? "bg-surface text-foreground shadow-[0_1px_2px_rgba(17,17,19,0.04)] dark:shadow-none" : "text-muted hover:text-foreground"}`}
                                        >
                                            <MessageSquare size={13} strokeWidth={1.5} aria-hidden="true" />
                                            <span>Discussion</span>
                                            {countLabel !== null && (
                                                <span className="font-mono text-xs text-subtle tabular-nums">
                                                    {countLabel}
                                                </span>
                                            )}
                                        </button>
                                    </div>
                                    <Dialog.Close asChild>
                                        <button
                                            type="button"
                                            aria-label="Close panel"
                                            className="motion-hover inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-muted hover:text-foreground"
                                        >
                                            <X size={16} strokeWidth={1.5} aria-hidden="true" />
                                        </button>
                                    </Dialog.Close>
                                </div>

                                <div className="custom-scrollbar pb-safe min-h-0 flex-1 overflow-y-auto">
                                    <div hidden={mobileSheet !== "study"} className="h-full">
                                        <AiStudyTools
                                            key={documentMeta.id}
                                            documentId={documentMeta.id}
                                            summary={summary}
                                            embedded
                                        />
                                    </div>
                                    {mobileSheet === "discussion" && (
                                        <CommentSection
                                            documentId={documentMeta.id}
                                            embedded
                                            onCountChange={setCommentCount}
                                        />
                                    )}
                                </div>
                            </Dialog.Content>
                        </Dialog.Portal>
                    </Dialog.Root>
                </>
            )}
        </div>
    );
}
