"use client";

import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Bot, Eye, Sparkles, Trash2, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
    type AiContentKind,
    deleteAiContentDraft,
    getAiContent,
    generateAiContent,
    publishAiContent,
} from "@/app/lib/api/ai-content";
import type { DocumentAiContent } from "@/app/lib/document-types";
import { InlineSpinner } from "@/components/layout/SharedLayouts";
import AiTriagePanel from "./AiTriagePanel";
import { parseFlashcards, parseQuiz, payloadOf } from "./study/payload";

type View = AiContentKind | "triage";

const VIEWS: { value: View; label: string }[] = [
    { value: "summary", label: "Summary" },
    { value: "flashcards", label: "Flashcards" },
    { value: "quiz", label: "Quiz" },
    { value: "triage", label: "Triage & Index" },
];

const queryKey = (documentId: number) => ["admin", "ai-content", documentId];

function ArtifactPreview({ selected }: { selected: DocumentAiContent | undefined }) {
    const payload = payloadOf(selected);

    return (
        <div className="rounded-xl border border-border bg-background p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold text-muted"><Eye size={14} /> Preview</div>
            {typeof payload.coverage_warning === "string" && <p className="mb-3 text-sm text-warning">{payload.coverage_warning}</p>}
            {selected?.kind === "summary" && (
                <div className="space-y-3 text-sm text-foreground">
                    <p className="whitespace-pre-wrap leading-6">{String(payload.summary ?? "")}</p>
                    <ul className="list-disc space-y-1 pl-5 text-muted">
                        {Array.isArray(payload.key_points) && payload.key_points.map((point, index) => <li key={index}>{String(point)}</li>)}
                    </ul>
                </div>
            )}
            {selected?.kind === "flashcards" && (
                <div className="space-y-2">
                    {parseFlashcards(payload).map((card, index) => (
                        <div key={index} className="rounded-lg border border-border p-3 text-sm">
                            <p className="font-bold text-foreground">{card.question}</p>
                            <p className="mt-1 whitespace-pre-wrap text-muted">{card.answer}</p>
                        </div>
                    ))}
                </div>
            )}
            {selected?.kind === "quiz" && (
                <div className="space-y-3">
                    {parseQuiz(payload).map((question, index) => (
                        <div key={index} className="rounded-lg border border-border p-3 text-sm">
                            <p className="font-bold text-foreground">{index + 1}. {question.question}</p>
                            <ol className="mt-2 list-[upper-alpha] space-y-1 pl-5 text-muted">
                                {question.options.map((option, optionIndex) => (
                                    <li key={optionIndex} className={optionIndex === question.correctIndex ? "font-bold text-success" : ""}>{option}</li>
                                ))}
                            </ol>
                            <p className="mt-2 whitespace-pre-wrap text-xs text-muted">{question.explanation}</p>
                        </div>
                    ))}
                </div>
            )}
            {!selected && <p className="text-sm text-muted">Generate a draft to see its preview.</p>}
        </div>
    );
}

export default function AiContentPanel({ documentId, title }: { documentId: number; title: string }) {
    const [open, setOpen] = useState(false);
    const [view, setView] = useState<View>("summary");
    const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
    const [busy, setBusy] = useState<"generate" | "publish" | "delete" | null>(null);
    const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: queryKey(documentId),
        queryFn: ({ signal }) => getAiContent(documentId, signal),
        enabled: open,
        gcTime: 0,
        retry: false,
    });
    const versions = (query.data?.versions ?? []).filter((row) => row.kind === view).sort((a, b) => b.version - a.version);
    const selected = versions.find((row) => row.version === selectedVersion) ?? versions[0];

    const changeView = (nextView: View) => {
        setView(nextView);
        setSelectedVersion(null);
        setFeedback(null);
    };

    async function run(action: NonNullable<typeof busy>) {
        if (view === "triage") return;
        if (action !== "generate" && !selected) return;
        if (action === "delete" && !window.confirm(`Delete the ${view} draft v${selected.version}?`)) return;

        setBusy(action);
        setFeedback(null);
        try {
            if (action === "delete") {
                const result = await deleteAiContentDraft(documentId, view, selected.version);
                setSelectedVersion(null);
                setFeedback({ message: result.message });
            } else {
                const result = action === "generate"
                    ? await generateAiContent(documentId, view)
                    : await publishAiContent(documentId, view, selected.version);
                setSelectedVersion(result.version.version);
                setFeedback({ message: result.message });
            }
            await queryClient.invalidateQueries({ queryKey: queryKey(documentId) });
        } catch (error) {
            setFeedback({ message: error instanceof Error ? error.message : "The AI content request failed.", error: true });
        } finally {
            setBusy(null);
        }
    }

    return (
        <Dialog.Root open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); setFeedback(null); }}>
            <Dialog.Trigger asChild>
                <button type="button" className="motion-hover motion-active flex items-center justify-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/20" title={`Curate AI content for ${title}`}>
                    <Bot size={13} /> AI Content
                </button>
            </Dialog.Trigger>
            <Dialog.Portal>
                <Dialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
                <Dialog.Content className="motion-modal fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100%-2rem)] max-w-4xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
                    <div className="flex items-start justify-between gap-4 border-b border-border p-5">
                        <div className="min-w-0">
                            <Dialog.Title className="flex items-center gap-2 text-lg font-bold text-foreground"><Bot size={18} className="text-primary" /> AI Content</Dialog.Title>
                            <Dialog.Description className="mt-1 truncate text-xs text-muted">{title}</Dialog.Description>
                        </div>
                        <Dialog.Close asChild><button type="button" aria-label="Close" className="text-muted hover:text-foreground"><X size={19} /></button></Dialog.Close>
                    </div>

                    <div className="grid min-h-0 gap-5 overflow-y-auto p-5 lg:grid-cols-[13rem_1fr]">
                        <aside className="min-w-0 space-y-3">
                            <div role="group" aria-label="AI content views" className="flex gap-2 overflow-x-auto lg:grid lg:overflow-visible">
                                {VIEWS.map((option) => (
                                    <button key={option.value} type="button" aria-pressed={view === option.value} disabled={busy !== null} onClick={() => changeView(option.value)} className={`whitespace-nowrap rounded-xl px-3 py-2 text-left text-sm font-bold ${view === option.value ? "bg-primary text-primary-foreground" : "bg-surface-hover text-muted hover:text-foreground"}`}>
                                        {option.label}
                                    </button>
                                ))}
                            </div>
                            {view !== "triage" && !query.isError && !query.isPending && (
                                <div className="rounded-xl border border-border bg-surface-hover/50 p-3 text-xs text-muted">
                                    <p className="font-bold text-foreground">Versions</p>
                                    {versions.length ? (
                                        <div className="mt-2 space-y-1">
                                            {versions.map((version) => (
                                                <button key={version.version} type="button" aria-label={`Version ${version.version}, ${version.status}`} aria-pressed={selected?.version === version.version} disabled={busy !== null} onClick={() => { setSelectedVersion(version.version); setFeedback(null); }} className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left ${selected?.version === version.version ? "bg-primary/10 text-primary" : "hover:bg-surface-hover"}`}>
                                                    <span>v{version.version}</span><span className="text-[10px] uppercase">{version.status}</span>
                                                </button>
                                            ))}
                                        </div>
                                    ) : <p className="mt-2">No versions yet.</p>}
                                </div>
                            )}
                        </aside>

                        {view === "triage" ? <AiTriagePanel documentId={documentId} documentStatus={query.isSuccess ? query.data.document.status : undefined} /> : (
                            <section aria-label="Artifact versions" className="min-w-0 space-y-4">
                                {query.isLoading && <p className="flex items-center gap-2 text-sm text-muted"><InlineSpinner label="Loading AI content" /> Loading content…</p>}
                                {query.isError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{query.error.message}</p>}
                                {query.isSuccess && (
                                    <>
                                        {!query.data.document.has_content_text && <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-warning">No extracted text is available. Re-extract text in Triage &amp; Index.</p>}
                                        {query.data.document.has_content_text && !query.data.llm_configured && <p className="text-sm text-muted">Draft generation is unavailable.</p>}
                                        <div className="flex flex-wrap items-center gap-2">
                                            <button type="button" onClick={() => void run("generate")} disabled={busy !== null || !query.data.llm_configured || !query.data.document.has_content_text} className="motion-hover flex items-center gap-2 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50">
                                                <Sparkles size={14} /> {busy === "generate" ? "Generating…" : "Generate draft"}
                                            </button>
                                            {selected?.model && <p className="break-all text-xs text-muted">Model <span className="font-semibold text-foreground">{selected.model}</span></p>}
                                        </div>
                                        <ArtifactPreview selected={selected} />
                                        {selected && (
                                            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                                                {selected.status === "draft" && (
                                                    <button type="button" onClick={() => void run("delete")} disabled={busy !== null} className="motion-hover flex items-center gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-xs font-bold text-destructive hover:opacity-80 disabled:opacity-50">
                                                        <Trash2 size={14} /> {busy === "delete" ? "Deleting…" : "Delete draft"}
                                                    </button>
                                                )}
                                                <button type="button" onClick={() => void run("publish")} disabled={busy !== null || selected.status === "published"} className="motion-hover flex items-center gap-2 rounded-xl bg-success px-3 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50">
                                                    <Eye size={14} /> {busy === "publish" ? "Publishing…" : "Publish selected"}
                                                </button>
                                            </div>
                                        )}
                                    </>
                                )}
                                {feedback && <p role={feedback.error ? "alert" : "status"} className={`text-sm font-semibold ${feedback.error ? "text-destructive" : "text-success"}`}>{feedback.message}</p>}
                            </section>
                        )}
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
