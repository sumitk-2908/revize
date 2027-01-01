"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
    AiAssistantError,
    explainWithTutor,
    generateTutorPractice,
    gradeWithTutor,
    type TutorEvidence,
    type TutorExplanation,
    type TutorGradeResult,
    type TutorLevel,
    type TutorPracticeSet,
} from "@/app/lib/api/ai-assistant";
const BUTTON =
    "motion-hover motion-active inline-flex h-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface px-3 text-xs font-medium text-foreground outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50";
const RESULT = "space-y-3 break-words rounded-xl border border-border p-4 text-sm";
export type Mode = "ask" | "explain" | "practice";
export type TutorOptions = { level: TutorLevel };
export const defaults: TutorOptions = { level: "undergrad" };

export type TutorReply =
    | { mode: "explain"; result: TutorExplanation }
    | { mode: "practice"; result: TutorPracticeSet };

export async function runTutor(
    mode: Exclude<Mode, "ask">,
    options: TutorOptions,
    input: string,
    documentId: number,
    userId: string,
    signal: AbortSignal,
): Promise<TutorReply> {
    const request_id = crypto.randomUUID();
    if (mode === "explain") {
        return {
            mode,
            result: await explainWithTutor(
                documentId,
                { request_id, concept: input, level: options.level },
                userId,
                signal,
            ),
        };
    }
    return { mode, result: await generateTutorPractice(documentId, { request_id, topic: input }, userId, signal) };
}

export function errorMessage(error: unknown, fromPractice: boolean) {
    if (error instanceof AiAssistantError) {
        if (error.code === "no_evidence")
            return "There aren’t enough matching passages in this document. Try a question or topic covered in it.";
        if (error.code === "budget") return "The request and passages are too long to fit together. Try making the input shorter.";
        if (error.status === 401) return "Your sign-in expired. Sign in again to continue.";
        if (error.status === 404 && fromPractice)
            return "This practice set is no longer available for grading. Generate a new set.";
        if (error.status === 404) return "This document is no longer available.";
        if (error.status === 429 || error.code === "rate_limited")
            return "The AI request limit has been reached. Try again after the quota resets.";
        if (error.status === 503) return "Study AI is currently unavailable. Try again later.";
    }
    return "Study AI could not complete the request. Try again in a moment.";
}

function TextList({ title, items }: { title: string; items: string[] }) {
    if (!items.length) return null;
    return (
        <div>
            <h4 className="font-semibold">{title}</h4>
            <ul className="list-disc space-y-1 pl-5">
                {items.map((item, index) => (
                    <li key={index}>{item}</li>
                ))}
            </ul>
        </div>
    );
}

function Evidence({ result }: { result: TutorEvidence }) {
    const cited = new Set(result.cited);
    const groups = [
        { label: "Cited passages", sources: result.sources.filter(({ n }) => cited.has(n)) },
        { label: "Other retrieved passages", sources: result.sources.filter(({ n }) => !cited.has(n)) },
    ];

    return (
        <div className="space-y-2 text-sm">
            {groups.map(
                ({ label, sources }) =>
                    sources.length > 0 && (
                        <div key={label} className="space-y-1">
                            <p className="font-semibold">{label}</p>
                            {sources.map(({ n, page, excerpt }) => (
                                <details key={n} className="rounded-lg border border-border px-3 py-2">
                                    <summary className="tabular-nums">
                                        Source {n}
                                        {page !== null && ` · Page ${page}`}
                                    </summary>
                                    <blockquote className="mt-2 border-s-2 border-border-strong ps-3 wrap-anywhere whitespace-pre-wrap text-muted">{excerpt}</blockquote>
                                </details>
                            ))}
                        </div>
                    ),
            )}
        </div>
    );
}

type PracticeQuestion = TutorPracticeSet["questions"][number];
type GradingProps = {
    documentId: number;
    userId: string;
    grading: boolean;
    onRemaining: (remaining: number) => void;
};

function MultipleChoice({ item }: { item: Extract<PracticeQuestion, { type: "mcq" }> }) {
    const group = useId();
    const [selected, setSelected] = useState<number | null>(null);
    const [revealed, setRevealed] = useState(false);
    const showSolution = selected !== null || revealed;
    return (
        <fieldset className="min-w-0 space-y-2 rounded-xl border border-border p-3">
            <legend className="px-1 font-semibold">{item.question}</legend>
            {item.options.map((option, index) => (
                <label key={index} className="flex items-start gap-2">
                    <input
                        type="radio"
                        name={group}
                        className="mt-1 shrink-0 accent-primary"
                        checked={selected === index}
                        disabled={showSolution}
                        onChange={() => setSelected(index)}
                    />
                    {option}
                </label>
            ))}
            {showSolution ? (
                <div className="space-y-1" role="status">
                    {selected !== null && (
                        <p className="font-semibold">{selected === item.correct_index ? "Correct" : "Incorrect"}</p>
                    )}
                    <p>Correct answer: {item.options[item.correct_index]}</p>
                    <p>{item.explanation}</p>
                </div>
            ) : (
                <button type="button" className={BUTTON} onClick={() => setRevealed(true)}>
                    Reveal answer
                </button>
            )}
        </fieldset>
    );
}

function WrittenQuestion({
    item,
    practiceId,
    documentId,
    userId,
    grading,
    onRemaining,
}: {
    item: Exclude<PracticeQuestion, { type: "mcq" }>;
    practiceId: string;
} & GradingProps) {
    const [draft, setDraft] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [feedback, setFeedback] = useState<{ answer: string; grade: TutorGradeResult }>();
    const request = useRef<AbortController | null>(null);
    const answer = draft.trim();
    const grade = feedback?.answer === answer ? feedback.grade : undefined;
    const canSubmit = grading && !pending && !!answer && !grade;

    useEffect(() => () => request.current?.abort(), []);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!canSubmit || request.current) return;

        const controller = new AbortController();
        request.current = controller;
        setPending(true);
        setError("");
        try {
            const result = await gradeWithTutor(
                documentId,
                { request_id: crypto.randomUUID(), practice_id: practiceId, item_index: item.item_index, answer },
                userId,
                controller.signal,
            );
            if (controller.signal.aborted) return;
            setFeedback({ answer, grade: result });
            onRemaining(result.remaining);
        } catch (failure) {
            if (!controller.signal.aborted) setError(errorMessage(failure, true));
        } finally {
            request.current = null;
            if (!controller.signal.aborted) setPending(false);
        }
    };

    return (
        <form className="space-y-2" onSubmit={submit}>
            <fieldset className="min-w-0 space-y-2 rounded-xl border border-border p-3">
                <legend className="px-1 font-semibold">{item.prompt}</legend>
                <label className="block space-y-1">
                    <span className="text-xs font-medium">Your answer</span>
                    <textarea
                        className="block w-full resize-y rounded-lg border border-border bg-surface p-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                        rows={item.type === "long_answer" ? 5 : 3}
                        maxLength={3000}
                        value={draft}
                        disabled={!grading || pending}
                        onChange={(event) => {
                            setDraft(event.target.value);
                            setError("");
                        }}
                    />
                </label>
                <button type="submit" className={BUTTON} disabled={!canSubmit}>
                    {pending ? "Grading…" : "Submit answer"}
                </button>
                {error && <p role="alert">{error}</p>}
                {grade && (
                    <section className="space-y-2 border-t border-border pt-2">
                        <h4 className="font-semibold">Practice feedback</h4>
                        <p className="font-semibold capitalize" role="status">
                            {grade.score}/10 · {grade.verdict}
                        </p>
                        <p className="whitespace-pre-wrap">{grade.feedback}</p>
                        <TextList title="Strengths" items={grade.strengths} />
                        <TextList title="Missing points" items={grade.missing_points} />
                        <div>
                            <h5 className="font-semibold">Model answer</h5>
                            <p className="whitespace-pre-wrap">{grade.model_answer}</p>
                        </div>
                        <Evidence result={grade} />
                    </section>
                )}
            </fieldset>
        </form>
    );
}

export function TutorCard({
    reply,
    onFollowUp,
    ...gradingProps
}: {
    reply: TutorReply;
    onFollowUp: (mode: "practice" | "explain") => void;
} & GradingProps) {
    if (reply.mode === "practice") {
        const practice = reply.result;
        return (
            <section key={`${gradingProps.userId}-${gradingProps.documentId}-${practice.practice_id}`} className={RESULT}>
                <h3 className="font-semibold">{practice.topic_focus}</h3>
                {!gradingProps.grading && practice.questions.some((item) => item.type !== "mcq") && (
                    <p className="text-muted">Grading is currently unavailable.</p>
                )}
                {practice.questions.map((item, index) =>
                    item.type === "mcq" ? (
                        <MultipleChoice key={index} item={item} />
                    ) : (
                        <WrittenQuestion key={index} item={item} practiceId={practice.practice_id} {...gradingProps} />
                    ),
                )}
                <Evidence result={practice} />
            </section>
        );
    }
    const explanation = reply.result;
    return (
        <section className={RESULT}>
            <h3 className="font-semibold">Explanation</h3>
            <p className="whitespace-pre-wrap">{explanation.explanation}</p>
            <TextList title="Key takeaways" items={explanation.key_takeaways} />
            <div>
                <h4 className="font-semibold">Illustrative example</h4>
                <p>{explanation.example}</p>
            </div>
            <div>
                <h4 className="font-semibold">Common misconception</h4>
                <p>{explanation.common_pitfall}</p>
            </div>
            <Evidence result={explanation} />
            <div className="flex flex-wrap gap-2">
                <button type="button" className={BUTTON} onClick={() => onFollowUp("explain")}>
                    Simplify this
                </button>
                <button type="button" className={BUTTON} onClick={() => onFollowUp("practice")}>
                    Practice this
                </button>
            </div>
        </section>
    );
}
