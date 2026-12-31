"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BookOpen, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { useSidebar } from "@/app/context/SidebarContext";
import type { DocumentWithAnalytics } from "@/app/lib/document-types";
import DocumentDiscussionButton from "@/components/discussions/DocumentDiscussionButton";
import PDFViewerWrapper from "@/components/pdf/PDFViewerWrapper";
import Breadcrumb from "@/components/ui/Breadcrumb";
import AiStudyTools from "@/components/subject/AiStudyTools";
import type { SummaryContent } from "@/components/subject/study/payload";

const DESKTOP_QUERY = "(min-width: 1024px)";

function subscribeDesktop(callback: () => void) {
    const media = window.matchMedia(DESKTOP_QUERY);
    media.addEventListener("change", callback);
    return () => media.removeEventListener("change", callback);
}

function getDesktopSnapshot() {
    return window.matchMedia(DESKTOP_QUERY).matches;
}

// Keep the published summary in the server render.
function getDesktopServerSnapshot() {
    return true;
}

const ICON_BUTTON =
    "motion-hover inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary";

export default function DocumentReaderWorkspace({
    documentMeta,
    summary,
}: {
    documentMeta: Omit<DocumentWithAnalytics, "document_ai_content">;
    summary: SummaryContent | null;
}) {
    const isDesktop = useSyncExternalStore(subscribeDesktop, getDesktopSnapshot, getDesktopServerSnapshot);
    const { setReaderCollapsed } = useSidebar();
    useEffect(() => {
        if (!isDesktop || !getDesktopSnapshot()) return;
        setReaderCollapsed(true);
        return () => setReaderCollapsed(null);
    }, [documentMeta.id, isDesktop, setReaderCollapsed]);

    const [isPaneCollapsed, setIsPaneCollapsed] = useState(false);
    const [isMobileOpen, setIsMobileOpen] = useState(false);
    const [pdfLocation, setPdfLocation] = useState<{ pageNumber: number; pageCount: number }>();
    const panelClose = useRef<HTMLButtonElement>(null);
    const panelExpand = useRef<HTMLButtonElement>(null);

    const studyTools = (
        <AiStudyTools
            key={documentMeta.id}
            documentId={documentMeta.id}
            documentTitle={documentMeta.title}
            pageCount={pdfLocation?.pageCount ?? documentMeta.page_count}
            summary={summary}
            embedded
            renderCommunityAction={(question) => (
                <DocumentDiscussionButton documentMeta={documentMeta} pageNumber={pdfLocation?.pageNumber} question={question} />
            )}
            panelAction={isDesktop ? (
                <button
                    ref={panelClose}
                    type="button"
                    aria-label="Collapse side panel"
                    title="Collapse side panel"
                    onClick={() => {
                        setIsPaneCollapsed(true);
                        requestAnimationFrame(() => panelExpand.current?.focus());
                    }}
                    className={ICON_BUTTON}
                >
                    <PanelRightClose size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
            ) : (
                <Dialog.Close asChild>
                    <button type="button" aria-label="Close panel" className={ICON_BUTTON}>
                        <X size={16} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                </Dialog.Close>
            )}
        />
    );

    return (
        <div className="min-w-0 space-y-3">
            <div className="flex min-w-0 items-center gap-2">
                <Breadcrumb className="mb-0 min-w-0 flex-1" />
                <div className="shrink-0">
                    <DocumentDiscussionButton documentMeta={documentMeta} pageNumber={pdfLocation?.pageNumber} />
                </div>
            </div>

            <div className="flex min-w-0 flex-col lg:h-[calc(100dvh-8.5rem)] lg:min-h-[520px] lg:flex-row lg:gap-4">
                <div className="h-[calc(100dvh-14.5rem)] min-h-[380px] min-w-0 flex-1 lg:h-full">
                    <PDFViewerWrapper documentMeta={documentMeta} className="h-full" onPdfLocationChange={setPdfLocation} />
                </div>
                {isDesktop && (
                    <>
                        <aside
                            aria-label="Document study panel"
                            hidden={isPaneCollapsed}
                            className={isPaneCollapsed
                                ? "hidden"
                                : "hidden min-h-0 w-[380px] shrink-0 overflow-hidden rounded-2xl border border-border bg-surface lg:block xl:w-[420px]"}
                        >
                            {studyTools}
                        </aside>
                        {isPaneCollapsed && (
                            <div className="hidden w-11 shrink-0 flex-col items-center rounded-2xl border border-border bg-surface py-2.5 lg:flex">
                                <button
                                    ref={panelExpand}
                                    type="button"
                                    aria-label="Expand side panel"
                                    title="Expand Study AI"
                                    onClick={() => {
                                        setIsPaneCollapsed(false);
                                        requestAnimationFrame(() => panelClose.current?.focus());
                                    }}
                                    className={ICON_BUTTON}
                                >
                                    <PanelRightOpen size={16} strokeWidth={1.5} aria-hidden="true" />
                                </button>
                            </div>
                        )}
                    </>
                )}
            </div>

            {!isDesktop && (
                <Dialog.Root open={isMobileOpen} onOpenChange={setIsMobileOpen}>
                    <div
                        role="toolbar"
                        aria-label="Document study actions"
                        className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-30 flex h-12 items-center border-t border-border bg-surface/95 px-3 backdrop-blur lg:hidden"
                    >
                        <Dialog.Trigger asChild>
                            <button
                                type="button"
                                className="motion-hover motion-active inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-border bg-surface-hover px-3 text-sm font-medium text-foreground hover:bg-accent"
                            >
                                <BookOpen size={15} strokeWidth={1.5} aria-hidden="true" className="text-muted" />
                                Study AI
                            </button>
                        </Dialog.Trigger>
                    </div>
                    <Dialog.Portal>
                        <Dialog.Overlay className="motion-modal fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm lg:hidden" />
                        <Dialog.Content
                            aria-describedby={undefined}
                            className="motion-sidebar-sheet pb-safe fixed inset-x-0 bottom-0 z-[61] flex h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-surface shadow-2xl lg:hidden"
                        >
                            <Dialog.Title className="sr-only">Study AI</Dialog.Title>
                            {studyTools}
                        </Dialog.Content>
                    </Dialog.Portal>
                </Dialog.Root>
            )}
        </div>
    );
}
