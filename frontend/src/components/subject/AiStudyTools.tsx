"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Brain, FileText, GraduationCap, LockKeyhole, MessageCircle } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/app/context/AuthContext";
import { requestAuthPrompt } from "@/app/lib/auth-prompts";
import { getAiStatus, type AiStatus } from "@/app/lib/api/ai-assistant";
import {
    fetchStudySets,
    studySetsKey,
    useStudySetAvailability,
    type StudyKind,
} from "@/app/hooks/useDocumentStudySets";
import { useStudyProgress } from "@/app/hooks/useStudyProgress";
import { answersFor, ratingsFor } from "@/app/lib/api/study-progress";
import type { DocumentAiContent } from "@/app/lib/document-types";
import { InlineSpinner, SkeletonBlock } from "@/components/layout/SharedLayouts";
import StudyPanelShell, { type StudyTabDef } from "./study/StudyPanelShell";
import SummaryTab from "./study/SummaryTab";
import FlashcardsTab from "./study/FlashcardsTab";
import QuizTab from "./study/QuizTab";
import DocumentAiChat from "./ai/DocumentAiChat";
import AiTutorLab from "./ai/AiTutorLab";
import { parseFlashcards, parseQuiz, payloadOf, type SummaryContent } from "./study/payload";

/**
 * The document page's study workspace for published materials, chat and Tutor Lab.
 *
 * The shell is rendered from the first paint and held behind `hidden` rather than
 * mounted on reveal, so the server-rendered summary text is in the HTML and stays
 * indexable. Click-to-reveal markup that is already in the document is ordinary
 * progressive disclosure, the same as an accordion.
 */

type Kind = "summary" | StudyKind;
type WorkspaceTab = Kind | "ask" | "tutor";

const KIND_META: Record<Kind, { label: string; icon: typeof FileText }> = {
    summary: { label: "Summary", icon: FileText },
    flashcards: { label: "Flashcards", icon: BookOpen },
    quiz: { label: "Quiz", icon: Brain },
};

const STAGES = [
    "Reading the document...",
    "Pulling out the main ideas...",
    "Building your cards...",
    "Writing your questions...",
];

const STAGE_MS = 620;

/** Prompt shown in place of a study set a signed-out student cannot read. */
function SignInPanel({ label }: { label: string }) {
    return (
        <div className="rounded-2xl border border-dashed border-border bg-background p-8 text-center">
            <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <LockKeyhole size={20} aria-hidden="true" />
            </div>
            <p className="mt-4 text-base font-bold text-foreground">Sign in to use the {label}</p>
            <p className="mt-1 text-base text-muted">
                Answer keys are kept for signed-in students.
            </p>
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
    summary,
    embedded = false,
}: {
    documentId: number;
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
    const [tab, setTab] = useState<WorkspaceTab | null>(null);
    const [{ chat: chatEnabled, tutor: tutorEnabled, grading: gradingEnabled, sarvam_tasks: sarvamTasks = [] }, setStatus] = useState<AiStatus>({
        chat: false, tutor: false, grading: false,
    });
    const [assistantOpened, setAssistantOpened] = useState(false);

    const progress = useStudyProgress(documentId, signedIn && revealed);

    useEffect(() => {
        const controller = new AbortController();
        void getAiStatus(controller.signal).then((status) => {
            if (!controller.signal.aborted) setStatus(status);
        }).catch(() => {
            // Published study tools are available when the assistant API is offline.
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
        const reduced =
            typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

    const assistantTab = chatEnabled ? "ask" : tutorEnabled ? "tutor" : null;
    if (curatedKinds.length === 0 && !assistantTab && !probing) return null;

    // With no public summary, signed-out students go straight to an assistant and can
    // still reach the sign-in prompts for the protected study sets.
    const openAssistantDirectly = assistantTab !== null && !probing
        && (curatedKinds.length === 0 || (!signedIn && !summary));
    const fallbackTab = openAssistantDirectly ? assistantTab : curatedKinds[0] ?? assistantTab ?? "ask";
    const availableTab = tab === "ask" ? chatEnabled : tab === "tutor" ? tutorEnabled : tab && curatedKinds.includes(tab);
    const activeTab = availableTab && tab ? tab : fallbackTab;
    const shellVisible = revealed || assistantOpened || openAssistantDirectly;

    const openAssistant = (tab: "ask" | "tutor") => {
        setTab(tab);
        setAssistantOpened(true);
    };

    const tabs: StudyTabDef[] = curatedKinds.map((kind) => {
        const { label, icon } = KIND_META[kind];

        if (kind === "summary") {
            return {
                value: kind,
                label,
                icon,
                meta: summary ? `${summary.keyPoints.length}` : undefined,
                content: summary ? <div hidden={!revealed}><SummaryTab summary={summary} /></div> : null,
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

    if (chatEnabled) {
        tabs.push({
            value: "ask",
            label: "Ask",
            icon: MessageCircle,
            content: shellVisible && activeTab === "ask" ? (
                <DocumentAiChat
                    provider={sarvamTasks.includes("rag_chat") ? "Sarvam AI" : "Groq"}
                    documentId={documentId}
                    onSignIn={() => {
                        openAssistant("ask");
                        requestAuthPrompt("documentChat");
                    }}
                />
            ) : null,
        });
    }

    if (tutorEnabled) {
        tabs.push({
            value: "tutor",
            label: "Tutor Lab",
            icon: GraduationCap,
            content: shellVisible && activeTab === "tutor" ? (
                <AiTutorLab
                    sarvamTasks={sarvamTasks}
                    documentId={documentId}
                    grading={gradingEnabled}
                    onSignIn={() => {
                        openAssistant("tutor");
                        requestAuthPrompt("documentTutor");
                    }}
                />
            ) : null,
        });
    }

    const showGenerate = !revealed && curatedKinds.length > 0
        && (!shellVisible || (activeTab !== "ask" && activeTab !== "tutor" && (signedIn || activeTab === "summary")));

    return (
        <section
            className={embedded ? "w-full min-w-0" : "w-full rounded-xl border border-border bg-surface p-5 sm:p-6"}
            aria-labelledby={embedded ? undefined : "ai-study-tools-heading"}
            aria-label={embedded ? "Study tools" : undefined}
        >
            <div className="min-w-0">
                {!embedded && (
                    <h2 id="ai-study-tools-heading" className="text-xl font-medium text-foreground">
                        Study tools
                    </h2>
                )}
                <p className={`${embedded ? "text-sm" : "mt-1 text-base"} text-muted`}>
                    {activeTab === "ask" && shellVisible
                        ? "Ask questions and inspect the passages behind each answer."
                        : activeTab === "tutor" && shellVisible
                            ? "Explore concepts and practice with questions from this document."
                        : revealed
                            ? "Curated from this document and reviewed before publishing."
                            : "Open a reviewed summary, flashcards, or practice quiz for this file."}
                </p>
            </div>

            {(showGenerate || (!shellVisible && (assistantTab || probing))) && (
                <>
                    <div className={`${embedded ? "mt-3" : "mt-5"} flex flex-wrap gap-2`} aria-live="polite">
                        {generating ? (
                            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-hover px-3 py-2 text-xs font-medium text-foreground">
                                <InlineSpinner label="Generating study tools" size={14} />
                                <span>{stage ?? STAGES[0]}</span>
                            </div>
                        ) : showGenerate ? (
                            <button
                                type="button"
                                onClick={handleGenerate}
                                className="motion-hover motion-active flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:opacity-90 sm:text-sm"
                            >
                                Open study tools
                            </button>
                        ) : null}
                        {chatEnabled && !shellVisible && (
                            <button
                                type="button"
                                onClick={() => openAssistant("ask")}
                                className="motion-hover motion-active flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-medium text-foreground hover:bg-surface-hover sm:text-sm"
                            >
                                <MessageCircle size={14} strokeWidth={1.5} aria-hidden="true" /> Ask about this document
                            </button>
                        )}
                        {tutorEnabled && !shellVisible && (
                            <button
                                type="button"
                                onClick={() => openAssistant("tutor")}
                                className="motion-hover motion-active flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-medium text-foreground hover:bg-surface-hover sm:text-sm"
                            >
                                <GraduationCap size={14} strokeWidth={1.5} aria-hidden="true" /> Open Tutor Lab
                            </button>
                        )}
                        {probing && <SkeletonBlock className="h-9 w-40" />}
                    </div>

                    {error && <p className="mt-3 text-sm font-medium text-destructive">{error}</p>}
                </>
            )}

            {/*
              Present from the first paint and merely hidden, so the
              server-rendered summary text is in the HTML and stays indexable.
            */}
            {tabs.length > 0 && (
                <div hidden={!shellVisible} className={embedded ? "mt-3" : "mt-5"}>
                    <StudyPanelShell
                        tabs={tabs}
                        value={activeTab}
                        onValueChange={(next) => setTab(next as WorkspaceTab)}
                    />
                </div>
            )}
        </section>
    );
}
