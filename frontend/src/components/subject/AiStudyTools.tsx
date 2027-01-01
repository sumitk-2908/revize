"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getAiStatus, type AiStatus } from "@/app/lib/api/ai-assistant";
import { SkeletonBlock } from "@/components/layout/SharedLayouts";
import DocumentAiChat, { StudyAiHeader } from "./ai/DocumentAiChat";

export default function AiStudyTools({
    documentId,
    documentTitle,
    embedded = false,
    panelAction,
    renderCommunityAction,
}: {
    documentId: number;
    documentTitle?: string;
    panelAction?: ReactNode;
    renderCommunityAction?: (question: string) => ReactNode;
    /** Renders without outer card chrome when placed inside a split-pane or sheet. */
    embedded?: boolean;
}) {
    const [status, setStatus] = useState<AiStatus>();

    useEffect(() => {
        const controller = new AbortController();
        void getAiStatus(controller.signal)
            .then((status) => {
                if (!controller.signal.aborted) setStatus(status);
            })
            .catch(() => {
                if (!controller.signal.aborted) setStatus({ chat: false, tutor: false, grading: false });
            });
        return () => controller.abort();
    }, []);

    return (
        <section
            aria-label="Study AI"
            className={embedded ? "h-full min-w-0" : "h-[85dvh] min-w-0 rounded-xl border border-border bg-surface"}
        >
            {status?.chat || status?.tutor ? (
                <DocumentAiChat
                    documentId={documentId}
                    documentTitle={documentTitle}
                    panelAction={panelAction}
                    renderCommunityAction={renderCommunityAction}
                    status={status}
                />
            ) : (
                <div className="flex h-full flex-col">
                    <StudyAiHeader>{panelAction}</StudyAiHeader>
                    <div className="min-h-0 flex-1 overflow-y-auto p-3">
                        {!status && <SkeletonBlock className="mt-3 h-20" />}
                        {status && <p className="text-sm text-muted">Study AI is unavailable for this file.</p>}
                    </div>
                </div>
            )}
        </section>
    );
}
