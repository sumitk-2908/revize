import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Sparkles } from "lucide-react";
import {
    type AiContentDocument,
    type AiTriageStatus,
    getAiTriageStatus,
    reextractAiContent,
    requestAiTriage,
} from "@/app/lib/api/ai-content";
import { InlineSpinner } from "@/components/layout/SharedLayouts";

const INDEX_LABELS: Record<AiTriageStatus["index_status"], string> = {
    ready: "Ready",
    pending: "Pending",
    failed: "Failed",
    unavailable: "Unavailable",
    approval_required: "Requires approval",
    missing_text: "Missing extracted text",
};

function StatusField({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-xs font-semibold text-muted">{label}</dt>
            <dd className="mt-1 break-words text-sm text-foreground">{children}</dd>
        </div>
    );
}

export default function AiTriagePanel({ documentId, documentStatus }: { documentId: number; documentStatus: AiContentDocument["status"] | undefined }) {
    const queryClient = useQueryClient();
    const triageKey = ["admin", "ai-content-triage", documentId];
    const [busy, setBusy] = useState<"triage" | "extract" | null>(null);
    const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
    const query = useQuery({
        queryKey: triageKey,
        queryFn: ({ signal }) => getAiTriageStatus(documentId, signal),
        gcTime: 0,
        retry: false,
    });
    const triage = query.data;
    const suggestion = triage?.suggestion;
    const canTriage = (documentStatus === "approved" || documentStatus === "pending") && triage?.enabled && triage.configured;

    async function run(action: NonNullable<typeof busy>) {
        setBusy(action);
        setFeedback(null);
        try {
            const result = action === "triage"
                ? await requestAiTriage(documentId)
                : await reextractAiContent(documentId);
            const refreshes = [queryClient.invalidateQueries({ queryKey: triageKey })];
            if (action === "extract") {
                refreshes.push(queryClient.invalidateQueries({ queryKey: ["admin", "ai-content", documentId] }));
            }
            await Promise.all(refreshes);
            setFeedback({ message: result.message });
        } catch (error) {
            setFeedback({ message: error instanceof Error ? error.message : "The request failed.", error: true });
        } finally {
            setBusy(null);
        }
    }

    if (query.isPending) {
        return <p className="flex items-center gap-2 text-sm text-muted"><InlineSpinner label="Loading triage and index status" /> Loading triage and index status…</p>;
    }

    if (query.isError) {
        return (
            <div className="space-y-3">
                <p role="alert" className="text-sm text-destructive">{query.error.message}</p>
                <button type="button" onClick={() => void query.refetch()} className="rounded-xl bg-surface-hover px-3 py-2 text-xs font-bold text-foreground">Retry</button>
            </div>
        );
    }

    if (!triage) return null;

    const pages = triage.pages_total === null || triage.pages_with_text === null
        ? "Unknown"
        : `${triage.pages_with_text} of ${triage.pages_total} pages with text`;
    const unreadablePages = triage.unreadable_pages === null
        ? "Unknown"
        : triage.unreadable_pages.join(", ") || "None reported";
    const sourceFreshness = triage.source_current === null
        ? "Unknown"
        : triage.source_current ? "Current source" : "Outdated source";

    return (
        <section aria-label="Triage and index" className="min-w-0 space-y-4">
            <div className="rounded-xl border border-border bg-surface-hover/50 p-4">
                <h2 className="text-sm font-bold text-foreground">Extraction and student index</h2>
                <dl className="mt-3 grid grid-cols-2 gap-3">
                    <StatusField label="Extracted text">{triage.has_text ? "Available" : "Missing"}</StatusField>
                    <StatusField label="Extraction coverage">{pages}{triage.partial && " · Partial extraction"}</StatusField>
                    <StatusField label="Pages without usable text">{unreadablePages}</StatusField>
                    <StatusField label="Mean reported OCR confidence">{triage.ocr_confidence === null ? "Unknown" : `${triage.ocr_confidence}%`}</StatusField>
                    <StatusField label="Student index">{INDEX_LABELS[triage.index_status]}</StatusField>
                    <StatusField label="Index source freshness">{sourceFreshness}</StatusField>
                </dl>
            </div>

            <div className="rounded-xl border border-border bg-surface-hover/50 p-4">
                <h2 className="text-sm font-bold text-foreground">Metadata suggestions</h2>
                {suggestion ? (
                    <>
                        <dl className="mt-3 grid grid-cols-2 gap-3">
                            <StatusField label="Subject">{suggestion.suggested_subject ?? "No suggestion"}</StatusField>
                            <StatusField label="Module">{suggestion.suggested_module ?? "No suggestion"}</StatusField>
                            <StatusField label="Category">{suggestion.suggested_category?.replaceAll("_", " ") ?? "No suggestion"}</StatusField>
                            <StatusField label="Suggested tags">{suggestion.suggested_tags.join(", ") || "None"}</StatusField>
                            <StatusField label="Last model">{suggestion.model}</StatusField>
                            <StatusField label="Generated"><time dateTime={suggestion.created_at}>{new Date(suggestion.created_at).toLocaleString()}</time></StatusField>
                            <StatusField label="Model classification confidence">{Math.round(suggestion.confidence * 100)}%</StatusField>
                            <StatusField label="Suggestion source">{suggestion.sampled ? "Selected excerpts from current text" : "Current extracted text"}</StatusField>
                        </dl>
                        <p className="mt-3 break-words text-sm text-muted">{suggestion.reasoning}</p>
                        <p className="mt-3 text-xs text-muted">Review suggestions before editing document metadata.</p>
                    </>
                ) : (
                    <p className="mt-2 text-sm text-muted">No suggestions for the current source.</p>
                )}
                {triage.has_text && !canTriage && <p className="mt-2 text-sm text-muted">Triage generation is unavailable.</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                    {triage.has_text ? (
                        <button type="button" disabled={!canTriage || busy !== null || query.isFetching} onClick={() => void run("triage")} className="motion-hover flex items-center gap-2 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50">
                            <Sparkles size={14} /> {busy === "triage" ? "Running triage…" : suggestion ? "Refresh suggestions" : "Generate suggestions"}
                        </button>
                    ) : (
                        <button type="button" disabled={busy !== null || query.isFetching} onClick={() => void run("extract")} className="motion-hover flex items-center gap-2 rounded-xl bg-surface-hover px-3 py-2 text-xs font-bold text-foreground hover:opacity-80 disabled:opacity-50">
                            <RefreshCw size={14} /> {busy === "extract" ? "Extracting text…" : "Re-extract text"}
                        </button>
                    )}
                </div>
            </div>

            <div className="rounded-xl border border-border bg-surface-hover/50 p-4">
                <h2 className="text-sm font-bold text-foreground">Possible duplicates</h2>
                {triage.duplicates.length ? (
                    <ul className="mt-2 space-y-2">
                        {triage.duplicates.map((duplicate) => (
                            <li key={duplicate.id} className="break-words text-sm text-foreground">
                                <span className="font-semibold">{duplicate.title}</span> <span className="text-xs text-muted">#{duplicate.id}</span>
                                <p className="text-xs text-muted">{duplicate.reasons.join(" · ")}</p>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="mt-2 text-sm text-muted">No duplicate candidates found.</p>
                )}
            </div>

            {feedback && <p role={feedback.error ? "alert" : "status"} className={`text-sm font-semibold ${feedback.error ? "text-destructive" : "text-foreground"}`}>{feedback.message}</p>}
        </section>
    );
}
