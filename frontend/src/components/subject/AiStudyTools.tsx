"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { BookOpen, Brain, FileText, LockKeyhole } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/app/context/AuthContext";
import { requestAuthPrompt } from "@/app/lib/auth-prompts";
import { getAiStatus, type AiStatus } from "@/app/lib/api/ai-assistant";
import { fetchStudySets, studySetsKey, useStudySetAvailability, type StudyKind } from "@/app/hooks/useDocumentStudySets";
import { useStudyProgress } from "@/app/hooks/useStudyProgress";
import { answersFor, ratingsFor } from "@/app/lib/api/study-progress";
import type { DocumentAiContent } from "@/app/lib/document-types";
import { InlineSpinner, SkeletonBlock } from "@/components/layout/SharedLayouts";
import StudyPanelShell, { type StudyTabDef } from "./study/StudyPanelShell";
import SummaryTab from "./study/SummaryTab";
import FlashcardsTab from "./study/FlashcardsTab";
import QuizTab from "./study/QuizTab";
import DocumentAiChat, { StudyAiHeader } from "./ai/DocumentAiChat";

import { parseFlashcards, parseQuiz, payloadOf, type SummaryContent } from "./study/payload";

type Kind = "summary" | StudyKind;

const KIND_META: Record<Kind, { label: string; icon: typeof FileText }> = {
    summary: { label: "Summary", icon: FileText },
    flashcards: { label: "Flashcards", icon: BookOpen },
    quiz: { label: "Quiz", icon: Brain },
};

const STAGES = ["Reading the document...", "Pulling out the main ideas...", "Building your cards...", "Writing your questions..."];

const STAGE_MS = 620;

/** Prompt shown in place of a study set a signed-out student cannot read. */
function SignInPanel({ label }: { label: string }) {
    return (
        <div className="rounded-2xl border border-dashed border-border bg-background p-8 text-center">
            <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <LockKeyhole size={20} aria-hidden="true" />
            </div>
            <p className="mt-4 text-base font-bold text-foreground">Sign in to use the {label}</p>
            <p className="mt-1 text-base text-muted">Answer keys are kept for signed-in students.</p>
            <button
                type="button"
                onClick={() => requestAuthPrompt("studySets")}
                className="motion-hover motion-active mt-4 rounded-xl bg-primary px-4 py-2 text-base font-bold text-primary-foreground hover:opacity-90"
            >
                Sign in
            </button>
        </div>
    );
}

export default function AiStudyTools({
    documentId,
    documentTitle,
    pageCount,
    summary,
    embedded = false,
    panelAction,
    renderCommunityAction,
}: {
    documentId: number;
    documentTitle?: string;
    pageCount?: number | null;
    panelAction?: ReactNode;
    renderCommunityAction?: (question: string) => ReactNode;
    /**
     * Extracted server-side from the document page's existing embed, so the text
     * arrives in the server-rendered HTML.
     */
    summary: SummaryContent | null;
    /** Renders without outer card chrome when placed inside a split-pane or sheet. */
    embedded?: boolean;
}) {
    const { isStudent, isAdmin } = useAuth();
    const signedIn = isStudent || isAdmin;
    const queryClient = useQueryClient();
    const availability = useStudySetAvailability(documentId, signedIn);

    const [revealed, setRevealed] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [stage, setStage] = useState<string | null>(null);
    const [sets, setSets] = useState<DocumentAiContent[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Kind | null>(null);
    const [status, setStatus] = useState<AiStatus>();

    const progress = useStudyProgress(documentId, signedIn && revealed);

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

    // Tickers are cleared on unmount. A stage promise left unsettled by that is
    // harmless: its `await` simply never resumes to touch state.
    const tickers = useRef(new Set<ReturnType<typeof setInterval>>());
    useEffect(() => {
        const running = tickers.current;
        return () => {
            running.forEach(clearInterval);
            running.clear();
        };
    }, []);

    const runStages = () => {
        const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        // Someone who asked for less motion gets the result as soon as it lands
        // instead of waiting out the staging.
        if (reduced) {
            setStage(STAGES[STAGES.length - 1]);
            return Promise.resolve();
        }

        return new Promise<void>((resolve) => {
            let index = 0;
            setStage(STAGES[0]);
            const ticker = setInterval(() => {
                index += 1;
                if (index >= STAGES.length) {
                    clearInterval(ticker);
                    tickers.current.delete(ticker);
                    resolve();
                    return;
                }
                setStage(STAGES[index]);
            }, STAGE_MS);
            tickers.current.add(ticker);
        });
    };

    const setFor = (kind: StudyKind) => sets.find((item) => item.kind === kind);
    const flashcardsSet = setFor("flashcards");
    const quizSet = setFor("quiz");

    const cards = useMemo(() => parseFlashcards(payloadOf(flashcardsSet)), [flashcardsSet]);
    const questions = useMemo(() => parseQuiz(payloadOf(quizSet)), [quizSet]);

    const handleGenerate = async () => {
        if (generating) return;
        setError(null);
        setGenerating(true);

        try {
            // The read and the staging run together, so network time is spent
            // inside the animation rather than after it.
            const [rows] = await Promise.all([
                signedIn
                    ? queryClient.fetchQuery({
                          queryKey: studySetsKey(documentId),
                          queryFn: () => fetchStudySets(documentId),
                          staleTime: 5 * 60 * 1000,
                      })
                    : Promise.resolve(null),
                runStages(),
            ]);

            if (rows) setSets(rows);
            setRevealed(true);
        } catch {
            setError("The study tools could not be opened just now. Try again in a moment.");
        } finally {
            setGenerating(false);
            setStage(null);
        }
    };

    // Signed out, the two study kinds cannot be probed, so they are offered and
    // their panels prompt for sign-in. Signed in, only what exists is offered.
    const probing = signedIn && availability.isLoading;
    const curatedKinds: Kind[] = [];
    if (summary) curatedKinds.push("summary");
    if (!signedIn || availability.data?.flashcards) curatedKinds.push("flashcards");
    if (!signedIn || availability.data?.quiz) curatedKinds.push("quiz");

    const tabs: StudyTabDef[] = curatedKinds.map((kind) => {
        const { label, icon } = KIND_META[kind];

        if (kind === "summary") {
            return {
                value: kind,
                label,
                icon,
                meta: summary ? `${summary.keyPoints.length}` : undefined,
                content: summary ? (
                    <div hidden={!revealed}>
                        <SummaryTab summary={summary} />
                    </div>
                ) : null,
            };
        }

        if (kind === "flashcards") {
            const version = flashcardsSet?.version ?? null;
            return {
                value: kind,
                label,
                icon,
                meta: cards.length > 0 ? `${cards.length}` : undefined,
                content: !signedIn ? (
                    <SignInPanel label="flashcards" />
                ) : !revealed ? null : version === null ? (
                    <p className="text-base text-muted">Nothing came out of this one.</p>
                ) : (
                    <FlashcardsTab
                        cards={cards}
                        ratings={ratingsFor(progress.progress, version)}
                        onRate={(index, confidence) => progress.rateCard(version, index, confidence)}
                        onResetRatings={() => progress.resetRatings(version)}
                    />
                ),
            };
        }

        const version = quizSet?.version ?? null;
        return {
            value: kind,
            label,
            icon,
            meta: questions.length > 0 ? `${questions.length}` : undefined,
            content: !signedIn ? (
                <SignInPanel label="quiz" />
            ) : !revealed ? null : version === null ? (
                <p className="text-base text-muted">Nothing came out of this one.</p>
            ) : (
                <QuizTab
                    questions={questions}
                    answers={answersFor(progress.progress, version)}
                    onAnswer={(index, optionIndex) => progress.answerQuestion(version, index, optionIndex)}
                    onReset={() => progress.resetQuiz(version)}
                />
            ),
        };
    });

    // Keep the published summary in the server HTML even before AI status resolves.
    const materials =
        tabs.length > 0 ? (
            <details
                className="rounded-xl border border-border p-3 text-sm"
                onToggle={(event) => {
                    if (event.currentTarget.open && !revealed) void handleGenerate();
                }}
            >
                <summary className="cursor-pointer font-medium">{tabs.map(({ label }) => label).join(" · ")}</summary>
                {generating && (
                    <div role="status" className="flex items-center gap-2 py-2">
                        <InlineSpinner label="Loading" />
                        {stage}
                    </div>
                )}
                {error && (
                    <button className="text-destructive" onClick={handleGenerate}>
                        {error} Retry
                    </button>
                )}
                <div hidden={!revealed} className="mt-3">
                    <StudyPanelShell
                        tabs={tabs}
                        value={tab && curatedKinds.includes(tab) ? tab : tabs[0].value}
                        onValueChange={(next) => setTab(next as Kind)}
                    />
                </div>
            </details>
        ) : null;

    return (
        <section
            aria-label="Study AI"
            className={embedded ? "h-full min-w-0" : "h-[85dvh] min-w-0 rounded-xl border border-border bg-surface"}
        >
            {status?.chat || status?.tutor ? (
                <DocumentAiChat
                    documentId={documentId}
                    documentTitle={documentTitle}
                    pageCount={pageCount}
                    keyPoints={summary?.keyPoints}
                    panelAction={panelAction}
                    renderCommunityAction={renderCommunityAction}
                    status={status}
                >
                    {materials}
                </DocumentAiChat>
            ) : (
                <div className="flex h-full flex-col">
                    <StudyAiHeader>{panelAction}</StudyAiHeader>
                    <div className="min-h-0 flex-1 overflow-y-auto p-3">
                        {materials}
                        {(!status || probing) && <SkeletonBlock className="mt-3 h-20" />}
                        {status && !probing && !materials && <p className="text-sm text-muted">Study AI is unavailable for this file.</p>}
                    </div>
                </div>
            )}
        </section>
    );
}
