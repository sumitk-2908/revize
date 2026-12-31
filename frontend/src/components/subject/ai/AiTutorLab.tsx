"use client";

import { useState } from "react";
import {
    AiAssistantError,
    explainWithTutor,
    generateTutorPractice,
    gradeWithTutor,
    type TutorDifficulty,
    type TutorEvidence,
    type TutorExplanation,
    type TutorGradeResult,
    type TutorLevel,
    type TutorPracticeSet,
} from "@/app/lib/api/ai-assistant";
const BUTTON =
    "motion-hover motion-active inline-flex h-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface px-3 text-xs font-medium text-foreground outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50";
const RESULT = "space-y-3 break-words rounded-xl border border-border p-4 text-sm";
export type Mode = "ask" | "explain" | "practice" | "grade";
export type PracticeItem = { practice_id: string; item_index: number; prompt: string };
export type TutorOptions = {
    level: TutorLevel;
    difficulty: TutorDifficulty;
    mcq_count: number;
    short_answer_count: number;
    item?: PracticeItem;
    question: string;
    rubric: string;
};
export const defaults: TutorOptions = {
    level: "undergrad",
    difficulty: "medium",
    mcq_count: 2,
    short_answer_count: 1,
    question: "",
    rubric: "",
};

export type TutorReply =
    | { mode: "explain"; result: TutorExplanation }
    | { mode: "practice"; result: TutorPracticeSet }
    | { mode: "grade"; result: TutorGradeResult; question: string };

export function rubricPoints(text: string) {
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
}

export async function runTutor(
    mode: Exclude<Mode, "ask">,
    options: TutorOptions,
    input: string,
    documentId: number,
    userId: string,
    signal: AbortSignal,
): Promise<TutorReply> {
    const request_id = crypto.randomUUID();
    const { level, difficulty, mcq_count, short_answer_count, item, question, rubric } = options;
    if (mode === "explain") {
        return { mode, result: await explainWithTutor(documentId, { request_id, concept: input, level }, userId, signal) };
    }
    if (mode === "practice") {
        return {
            mode,
            result: await generateTutorPractice(
                documentId,
                {
                    request_id,
                    difficulty,
                    mcq_count,
                    short_answer_count,
                    ...(input && { topic: input }),
                },
                userId,
                signal,
            ),
        };
    }
    const points = rubricPoints(rubric);
    const selection = item
        ? { practice_id: item.practice_id, item_index: item.item_index }
        : { question: question.trim(), ...(points.length && { rubric_points: points }) };
    return {
        mode,
        question: item?.prompt ?? question.trim(),
        result: await gradeWithTutor(
            documentId,
            {
                request_id,
                answer: input,
                ...selection,
            },
            userId,
            signal,
        ),
    };
}

export function errorMessage(error: unknown, fromPractice: boolean) {
    if (error instanceof AiAssistantError) {
        if (error.code === "no_evidence")
            return "There aren’t enough matching passages in this document. Try a question or topic covered in it.";
        if (error.code === "budget") return "The request and passages are too long to fit together. Try making the input shorter.";
        if (error.status === 401) return "Your sign-in expired. Sign in again to continue.";
        if (error.status === 404 && fromPractice)
            return "This practice set is no longer available for grading. Generate a new set or use a custom question.";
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
                                    <summary>
                                        Source {n}
                                        {page !== null && ` · Page ${page}`}
                                    </summary>
                                    <blockquote className="mt-2 whitespace-pre-wrap text-muted">{excerpt}</blockquote>
                                </details>
                            ))}
                        </div>
                    ),
            )}
        </div>
    );
}

function PracticeQuestions({ practice, onGrade }: { practice: TutorPracticeSet; onGrade?: (index: number) => void }) {
    const [selected, setSelected] = useState<Record<number, number>>({});
    const [revealed, setRevealed] = useState<Record<string, boolean>>({});

    const reveal = (key: string) => setRevealed((previous) => ({ ...previous, [key]: true }));

    return (
        <section className={RESULT}>
            <h3 className="font-semibold">{practice.topic_focus}</h3>
            {practice.mcq_questions.map((item, index) => {
                const attempted = selected[index] !== undefined;
                const showSolution = attempted || revealed[`mcq-${index}`];
                return (
                    <fieldset key={index} className="min-w-0 space-y-2 rounded-xl border border-border p-3">
                        <legend className="px-1 font-semibold">{item.question}</legend>
                        {item.options.map((option, optionIndex) => (
                            <label key={optionIndex} className="flex items-start gap-2">
                                <input
                                    type="radio"
                                    name={`tutor-${practice.practice_id}-${index}`}
                                    className="mt-1 shrink-0 accent-primary"
                                    checked={selected[index] === optionIndex}
                                    disabled={showSolution}
                                    onChange={() => setSelected((previous) => ({ ...previous, [index]: optionIndex }))}
                                />
                                {option}
                            </label>
                        ))}
                        {showSolution ? (
                            <div className="space-y-1">
                                {attempted && (
                                    <p className="font-semibold">{selected[index] === item.correct_index ? "Correct" : "Incorrect"}</p>
                                )}
                                <p>Correct answer: {item.options[item.correct_index]}</p>
                                <p>{item.explanation}</p>
                            </div>
                        ) : (
                            <button type="button" className={BUTTON} onClick={() => reveal(`mcq-${index}`)}>
                                Reveal answer
                            </button>
                        )}
                    </fieldset>
                );
            })}
            {practice.short_answer_prompts.map((item, index) => (
                <div key={index} className="space-y-2 rounded-xl border border-border p-3">
                    <h4 className="font-semibold">{item.prompt}</h4>
                    {revealed[`short-${index}`] && (
                        <div className="space-y-2">
                            <TextList title="Rubric" items={item.rubric_points} />
                            <p>{item.sample_answer}</p>
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                        {onGrade && (
                            <button type="button" className={BUTTON} onClick={() => onGrade(index)}>
                                Grade my answer
                            </button>
                        )}
                        {!revealed[`short-${index}`] && (
                            <button type="button" className={BUTTON} onClick={() => reveal(`short-${index}`)}>
                                Reveal sample answer
                            </button>
                        )}
                    </div>
                </div>
            ))}
            <Evidence result={practice} />
        </section>
    );
}

export function TutorCard({
    reply,
    onGrade,
    onFollowUp,
}: {
    reply: TutorReply;
    onGrade?: (item: PracticeItem) => void;
    onFollowUp: (mode: "practice" | "explain") => void;
}) {
    if (reply.mode === "practice") {
        const practice = reply.result;
        return (
            <PracticeQuestions
                practice={practice}
                onGrade={
                    onGrade &&
                    ((index) =>
                        onGrade({
                            practice_id: practice.practice_id,
                            item_index: index,
                            prompt: practice.short_answer_prompts[index].prompt,
                        }))
                }
            />
        );
    }
    if (reply.mode === "grade") {
        const grade = reply.result;
        return (
            <section className={RESULT}>
                <p>{reply.question}</p>
                <h3 className="font-semibold">Practice feedback</h3>
                <p className="font-semibold capitalize">
                    {grade.score}/10 · {grade.verdict}
                </p>
                <p className="whitespace-pre-wrap">{grade.feedback}</p>
                <TextList title="Strengths" items={grade.strengths} />
                <TextList title="Missing points" items={grade.missing_points} />
                <div>
                    <h4 className="font-semibold">Model answer</h4>
                    <p>{grade.model_answer}</p>
                </div>
                <Evidence result={grade} />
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
