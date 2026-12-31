"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
    AiAssistantError,
    explainWithTutor,
    generateTutorPractice,
    gradeWithTutor,
    type TutorDifficulty,
    type TutorEvidence,
    type TutorExplanation,
    type TutorGradeRequest,
    type TutorGradeResult,
    type TutorLevel,
    type TutorPracticeSet,
} from "@/app/lib/api/ai-assistant";
import { InfoDisclosure } from "./InfoDisclosure";
import { useAiAccount, type AiAccount } from "./useAiAccount";

const INPUT = "motion-focus block w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary";
const SELECT = `${INPUT} max-w-xs`;
const BUTTON = "motion-hover motion-active inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50";
const PRIMARY = "motion-hover motion-active inline-flex h-8 shrink-0 items-center justify-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50";
const RESULT = "space-y-3 break-words rounded-xl border border-border p-4 text-sm";
const TRIGGER = "motion-hover rounded-md px-3 py-1.5 text-xs font-medium text-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface-hover data-[state=active]:bg-surface data-[state=active]:text-foreground";
type Mode = "explain" | "practice" | "grade";

function errorMessage(error: unknown, fromPractice: boolean) {
    if (error instanceof AiAssistantError) {
        if (error.code === "no_evidence") return "There aren’t enough matching passages in this document. Try a question or topic covered in it.";
        if (error.code === "budget") return "The request and passages are too long to fit together. Try making the input shorter.";
        if (error.status === 401) return "Your sign-in expired. Sign in again to continue.";
        if (error.status === 404 && fromPractice) return "This practice set is no longer available for grading. Generate a new set or use a custom question.";
        if (error.status === 404) return "This document is no longer available.";
        if (error.status === 429 || error.code === "rate_limited") return "The AI request limit has been reached. Try again after the quota resets.";
        if (error.status === 503) return "Tutor Lab is currently unavailable. Try again later.";
    }
    return "Tutor Lab could not complete the request. Try again in a moment.";
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="block min-w-0 space-y-1 text-sm font-semibold">
            <span>{label}</span>
            {children}
        </label>
    );
}

function TextList({ title, items }: { title: string; items: string[] }) {
    if (!items.length) return null;
    return (
        <div>
            <h4 className="font-semibold">{title}</h4>
            <ul className="list-disc space-y-1 pl-5">
                {items.map((item, index) => <li key={index}>{item}</li>)}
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
            {groups.map(({ label, sources }) => sources.length > 0 && (
                <div key={label} className="space-y-1">
                    <p className="font-semibold">{label}</p>
                    {sources.map(({ n, page, excerpt }) => (
                        <details key={n} className="rounded-lg border border-border px-3 py-2">
                            <summary>Source {n}{page !== null && ` · Page ${page}`}</summary>
                            <blockquote className="mt-2 whitespace-pre-wrap text-muted">{excerpt}</blockquote>
                        </details>
                    ))}
                </div>
            ))}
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
                                {attempted && <p className="font-semibold">{selected[index] === item.correct_index ? "Correct" : "Incorrect"}</p>}
                                <p>Correct answer: {item.options[item.correct_index]}</p>
                                <p>{item.explanation}</p>
                            </div>
                        ) : <button type="button" className={BUTTON} onClick={() => reveal(`mcq-${index}`)}>Reveal answer</button>}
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
                        {onGrade && <button type="button" className={BUTTON} onClick={() => onGrade(index)}>Write an answer</button>}
                        {!revealed[`short-${index}`] && (
                            <button type="button" className={BUTTON} onClick={() => reveal(`short-${index}`)}>Reveal sample answer</button>
                        )}
                    </div>
                </div>
            ))}
            <Evidence result={practice} />
        </section>
    );
}

function TutorWorkspace({ documentId, account, grading, sarvamTasks, onSignIn }: {
    sarvamTasks: string[];
    documentId: number;
    account: AiAccount;
    grading: boolean;
    onSignIn: () => void;
}) {
    const [mode, setMode] = useState<Mode>("explain");
    const [concept, setConcept] = useState("");
    const [level, setLevel] = useState<TutorLevel>("undergrad");
    const [topic, setTopic] = useState("");
    const [difficulty, setDifficulty] = useState<TutorDifficulty>("medium");
    const [mcqCount, setMcqCount] = useState(3);
    const [shortCount, setShortCount] = useState(2);
    const [question, setQuestion] = useState("");
    const [rubric, setRubric] = useState("");
    const [answer, setAnswer] = useState("");
    const [practiceIndex, setPracticeIndex] = useState<number | null>(null);
    const [explanation, setExplanation] = useState<TutorExplanation | null>(null);
    const [practice, setPractice] = useState<TutorPracticeSet | null>(null);
    const [grade, setGrade] = useState<TutorGradeResult | null>(null);
    const [remaining, setRemaining] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const [expiredSignIn, setExpiredSignIn] = useState(false);
    const request = useRef<AbortController | null>(null);

    useEffect(() => () => request.current?.abort(), []);

    function stop() {
        request.current?.abort();
        request.current = null;
        setBusy(false);
    }

    function changeMode(next: Mode) {
        stop();
        setNotice("");
        setMode(next);
    }

    const rubricPoints = rubric.split("\n").map((line) => line.trim()).filter(Boolean);
    const rubricValid = rubricPoints.length <= 8 && rubricPoints.every((point) => point.length <= 300);
    const fromPractice = practiceIndex !== null && practice !== null;
    const canGrade = answer.trim() && (fromPractice || (question.trim() && rubricValid));

    async function run<Result extends TutorEvidence>(
        event: FormEvent,
        action: (requestId: string, signal: AbortSignal) => Promise<Result>,
        onResult: (result: Result) => void,
    ) {
        event.preventDefault();
        if (request.current || account.controller.signal.aborted) return;
        const controller = new AbortController();
        request.current = controller;
        const signal = AbortSignal.any([account.controller.signal, controller.signal]);
        setBusy(true);
        setNotice("");
        setExpiredSignIn(false);

        try {
            const result = await action(crypto.randomUUID(), signal);
            if (signal.aborted) return;
            onResult(result);
            setRemaining(result.remaining);
        } catch (error) {
            if (!signal.aborted) {
                setNotice(errorMessage(error, mode === "grade" && fromPractice));
                setExpiredSignIn(error instanceof AiAssistantError && error.status === 401);
            }
        } finally {
            if (request.current === controller && !signal.aborted) {
                request.current = null;
                setBusy(false);
            }
        }
    }

    function pickGradeQuestion(index: number | null) {
        if (index === practiceIndex) return;
        setPracticeIndex(index);
        setGrade(null);
        setAnswer("");
    }

    function submitGrade(event: FormEvent) {
        event.preventDefault();
        if (!canGrade || !grading) return;
        const selection = fromPractice
            ? { practice_id: practice.practice_id, item_index: practiceIndex }
            : { question: question.trim(), ...(rubricPoints.length > 0 && { rubric_points: rubricPoints }) };
        setGrade(null);
        void run<TutorGradeResult>(event, (request_id, signal) => {
            const body: TutorGradeRequest = { request_id, answer: answer.trim(), ...selection };
            return gradeWithTutor(documentId, body, account.id, signal);
        }, setGrade);
    }

    function controls(label: string, disabled: boolean) {
        if (!busy) return <button key="submit" type="submit" className={PRIMARY} disabled={disabled}>{label}</button>;
        return (
            <button key="stop" type="button" className={BUTTON} onClick={(event) => {
                event.preventDefault();
                stop();
                setNotice("Request stopped.");
            }}>
                Stop
            </button>
        );
    }

    const activeProvider = sarvamTasks.includes(`tutor_${mode}`) ? "Sarvam AI" : "Groq";

    return (
        <Tabs.Root value={mode} onValueChange={(value) => changeMode(value as Mode)} className="min-w-0 space-y-3">
            <Tabs.List aria-label="Tutor Lab activities" className="inline-flex flex-wrap gap-1 rounded-lg border border-border bg-surface-hover p-1">
                <Tabs.Trigger value="explain" className={TRIGGER}>Explain</Tabs.Trigger>
                <Tabs.Trigger value="practice" className={TRIGGER}>Practice</Tabs.Trigger>
                {grading && <Tabs.Trigger value="grade" className={TRIGGER}>Grade</Tabs.Trigger>}
            </Tabs.List>
            <div className="relative flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-xs text-subtle">
                    <span className="truncate">{activeProvider} processes excerpts temporarily</span>
                    <InfoDisclosure
                        label="Tutor Lab privacy and retention details"
                        content={`${activeProvider} processes the document title, selected passages and the information you submit. Submissions and feedback are temporary. Generated practice prompts and rubrics are available for grading for up to 30 minutes.`}
                        side="bottom"
                    />
                </div>
                {remaining !== null && <p className="shrink-0 font-mono text-xs text-subtle tabular-nums">{remaining} left</p>}
            </div>
            {(busy || notice) && <p role="status" className="text-sm font-semibold">{busy ? "Working on your request…" : notice}</p>}
            {expiredSignIn && <button type="button" className={BUTTON} onClick={onSignIn}>Sign in</button>}
            <Tabs.Content value="explain" className="min-w-0 space-y-4">
                <form className="space-y-3" onSubmit={(event) => {
                    if (!concept.trim()) return event.preventDefault();
                    setExplanation(null);
                    void run<TutorExplanation>(event, (request_id, signal) => explainWithTutor(
                        documentId, { request_id, concept: concept.trim(), level }, account.id, signal,
                    ), setExplanation);
                }}>
                    <fieldset disabled={busy} className="min-w-0 space-y-3">
                        <Field label="Concept or excerpt">
                            <textarea required maxLength={2000} rows={3} className={INPUT} value={concept} onChange={(event) => setConcept(event.target.value)} />
                        </Field>
                        <Field label="Explanation level">
                            <select className={SELECT} value={level} onChange={(event) => setLevel(event.target.value as TutorLevel)}>
                                <option value="eli5">Simple</option>
                                <option value="undergrad">Undergraduate</option>
                                <option value="exam_prep">Exam preparation</option>
                            </select>
                        </Field>
                    </fieldset>
                    {controls("Explain concept", !concept.trim())}
                </form>
                {explanation && (
                    <section className={RESULT}>
                        <h3 className="font-semibold">Explanation</h3>
                        <p className="whitespace-pre-wrap">{explanation.explanation}</p>
                        <TextList title="Key takeaways" items={explanation.key_takeaways} />
                        <div><h4 className="font-semibold">Illustrative example</h4><p>{explanation.example}</p></div>
                        <div><h4 className="font-semibold">Common misconception</h4><p>{explanation.common_pitfall}</p></div>
                        <Evidence result={explanation} />
                    </section>
                )}
            </Tabs.Content>
            <Tabs.Content value="practice" forceMount hidden={mode !== "practice"} className="min-w-0 space-y-4">
                <form className="space-y-3" onSubmit={(event) => {
                    if (mcqCount + shortCount === 0) return event.preventDefault();
                    void run(event, (request_id, signal) => generateTutorPractice(documentId, {
                        request_id,
                        difficulty,
                        mcq_count: mcqCount,
                        short_answer_count: shortCount,
                        ...(topic.trim() && { topic: topic.trim() }),
                    }, account.id, signal), (result) => {
                        setPractice(result);
                        if (practiceIndex !== null) pickGradeQuestion(null);
                    });
                }}>
                    <fieldset disabled={busy} className="min-w-0 space-y-3">
                        <Field label="Topic (optional)">
                            <input maxLength={256} className={INPUT} value={topic} onChange={(event) => setTopic(event.target.value)} />
                        </Field>
                        <Field label="Difficulty">
                            <select className={SELECT} value={difficulty} onChange={(event) => setDifficulty(event.target.value as TutorDifficulty)}>
                                <option value="easy">Easy</option>
                                <option value="medium">Medium</option>
                                <option value="hard">Hard</option>
                            </select>
                        </Field>
                        <div className="grid max-w-xs gap-3 sm:grid-cols-2">
                            <Field label="Multiple-choice questions">
                                <select className={SELECT} value={mcqCount} onChange={(event) => setMcqCount(Number(event.target.value))}>
                                    {[0, 1, 2, 3, 4, 5].map((count) => <option key={count}>{count}</option>)}
                                </select>
                            </Field>
                            <Field label="Short-answer questions">
                                <select className={SELECT} value={shortCount} onChange={(event) => setShortCount(Number(event.target.value))}>
                                    {[0, 1, 2, 3].map((count) => <option key={count}>{count}</option>)}
                                </select>
                            </Field>
                        </div>
                    </fieldset>
                    {mcqCount + shortCount === 0 && <p className="text-sm text-muted">Choose at least one question.</p>}
                    {controls("Generate practice", mcqCount + shortCount === 0)}
                </form>
                {practice && (
                    <PracticeQuestions key={practice.practice_id} practice={practice} onGrade={grading && !busy ? (index) => {
                        pickGradeQuestion(index);
                        changeMode("grade");
                    } : undefined} />
                )}
            </Tabs.Content>
            {grading && (
                <Tabs.Content value="grade" className="min-w-0 space-y-4">
                    <p className="text-sm text-muted">Practice feedback for self-study. Official marks and course progress are unaffected.</p>
                    <form className="space-y-3" onSubmit={submitGrade}>
                        <fieldset disabled={busy} className="min-w-0 space-y-3">
                            {practice && practice.short_answer_prompts.length > 0 && (
                                <Field label="Question source">
                                    <select className={INPUT} value={practiceIndex ?? ""} onChange={(event) => pickGradeQuestion(
                                        event.target.value === "" ? null : Number(event.target.value),
                                    )}>
                                        <option value="">Custom question</option>
                                        {practice.short_answer_prompts.map((item, index) => (
                                            <option key={index} value={index}>{item.prompt}</option>
                                        ))}
                                    </select>
                                </Field>
                            )}
                            {fromPractice ? (
                                <p className="font-semibold break-words">{practice.short_answer_prompts[practiceIndex].prompt}</p>
                            ) : (
                                <>
                                    <Field label="Custom question">
                                        <textarea required maxLength={1000} rows={2} className={INPUT} value={question} onChange={(event) => { setQuestion(event.target.value); setGrade(null); }} />
                                    </Field>
                                    <Field label="Rubric points (optional, one per line)">
                                        <textarea maxLength={2407} rows={3} className={INPUT} value={rubric} onChange={(event) => { setRubric(event.target.value); setGrade(null); }} />
                                    </Field>
                                    {!rubricValid && <p className="text-sm text-muted">Use up to eight rubric points, with up to 300 characters per point.</p>}
                                </>
                            )}
                            <Field label="Your answer">
                                <textarea required maxLength={3000} rows={4} className={INPUT} value={answer} onChange={(event) => { setAnswer(event.target.value); setGrade(null); }} />
                            </Field>
                        </fieldset>
                        {controls("Grade answer", !canGrade)}
                    </form>
                    {grade && (
                        <section className={RESULT}>
                            <h3 className="font-semibold">Practice feedback</h3>
                            <p className="font-semibold capitalize">{grade.score}/10 · {grade.verdict}</p>
                            <p className="whitespace-pre-wrap">{grade.feedback}</p>
                            <TextList title="Strengths" items={grade.strengths} />
                            <TextList title="Missing points" items={grade.missing_points} />
                            <div><h4 className="font-semibold">Model answer</h4><p>{grade.model_answer}</p></div>
                            <Evidence result={grade} />
                        </section>
                    )}
                </Tabs.Content>
            )}
        </Tabs.Root>
    );
}

export default function AiTutorLab({ documentId, grading, sarvamTasks, onSignIn }: {
    sarvamTasks: string[];
    documentId: number;
    grading: boolean;
    onSignIn: () => void;
}) {
    const account = useAiAccount();
    if (account === undefined) return <p role="status" className="text-sm text-muted">Checking sign-in…</p>;
    if (!account) return (
        <div className="rounded-xl border border-dashed border-border p-5">
            <p className="mb-3 text-sm text-muted">Sign in to use Tutor Lab.</p>
            <button type="button" className={PRIMARY} onClick={onSignIn}>Sign in</button>
        </div>
    );
    return <TutorWorkspace key={`${documentId}:${account.id}`} {...{ documentId, account, grading, sarvamTasks, onSignIn }} />;
}
