"use client";

import { useAuth } from "@/app/context/AuthContext";
import { motion, useReducedMotion } from "framer-motion";

const HERO_EASE = [0.22, 1, 0.36, 1] as const;

export function LandingHero() {
  const { setAuthMode, setShowAuthModal } = useAuth();
  const reduceMotion = useReducedMotion();

  const reveal = (delay: number) => ({
    initial: reduceMotion ? false : { opacity: 0, y: 10 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: reduceMotion ? 0 : 0.34, delay: reduceMotion ? 0 : delay, ease: HERO_EASE },
  });

  const handleSignUp = () => {
    setAuthMode("signup");
    setShowAuthModal(true);
  };

  return (
    <section className="mx-auto w-full px-1 pt-8 pb-12 sm:pt-14 lg:pt-16">
      <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
        {/* Left: Calm editorial headline + 1 primary + 1 quiet secondary action */}
        <div className="lg:col-span-7">
          <motion.p {...reveal(0)} className="text-xs font-medium text-subtle">
            Peer-reviewed engineering archive
          </motion.p>

          <motion.h1
            {...reveal(0.05)}
            className="font-display mt-3 max-w-[16ch] text-[40px] leading-[1.04] font-normal tracking-[-0.03em] text-foreground sm:text-[56px]"
          >
            Course notes, PYQs, and syllabi in one place
          </motion.h1>

          <motion.p
            {...reveal(0.1)}
            className="mt-5 max-w-[44ch] text-lg leading-[1.55] text-muted sm:text-[16px]"
          >
            Organized by subject and module, reviewed by students before publishing, and ready to read with built-in search, flashcards, and quizzes.
          </motion.p>

          <motion.div {...reveal(0.15)} className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleSignUp}
              className="motion-hover motion-active inline-flex h-11 items-center rounded-lg bg-primary px-5 text-lg font-medium text-primary-foreground hover:opacity-90"
            >
              Join Revize
            </button>
            <a
              href="#subjects"
              className="motion-hover motion-active inline-flex h-11 items-center rounded-lg border border-border bg-surface px-5 text-lg font-medium text-foreground hover:bg-surface-hover"
            >
              Browse subjects
            </a>
          </motion.div>
        </div>

        {/* Right: Single rich moment — coded archive preview card with vermilion ribbon bookmark */}
        <motion.div {...reveal(0.18)} className="lg:col-span-5">
          <div className="relative rounded-xl border border-border-strong bg-surface p-5 shadow-[0_8px_24px_rgba(17,17,19,0.06)] dark:shadow-none">
            <svg
              width="16"
              height="28"
              viewBox="0 0 16 28"
              aria-hidden="true"
              className="absolute -top-px right-5"
            >
              <path d="M0 0 H16 V28 L8 21 L0 28 Z" fill="var(--ribbon)" />
            </svg>

            <div className="flex items-center gap-2 font-mono text-xs text-subtle">
              <span>CS-204</span>
              <span aria-hidden="true">·</span>
              <span>Module 3</span>
            </div>

            <h2 className="mt-2.5 pr-6 text-xl font-medium text-foreground">
              Trees, Heaps, and Graph Traversals
            </h2>

            <div className="mt-4 space-y-2 rounded-lg bg-surface-hover p-3.5">
              <div className="h-1.5 w-4/5 rounded-full bg-border-strong" />
              <div className="h-1.5 w-full rounded-full bg-border-strong" />
              <div className="h-1.5 w-3/5 rounded-full bg-border-strong" />
              <div className="flex items-center justify-between pt-2.5 font-mono text-xs text-subtle">
                <span>Notes · PDF</span>
                <span className="tabular-nums">28 pages</span>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between text-sm text-muted">
              <span>Approved · 2 days ago</span>
              <span className="font-mono text-xs font-medium text-ribbon-text">Saved</span>
            </div>
          </div>
          <div
            aria-hidden="true"
            className="mx-3 -mt-2 h-2.5 rounded-b-xl border border-t-0 border-border bg-surface opacity-70"
          />
        </motion.div>
      </div>

      {/* Quiet factual hairline strip */}
      <motion.div
        {...reveal(0.22)}
        className="mt-12 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-border pt-6 sm:grid-cols-4"
      >
        <div>
          <p className="text-sm font-medium text-foreground">Subject indexing</p>
          <p className="mt-0.5 text-sm text-subtle">By branch, year, and module</p>
        </div>
        <div>
          <p className="text-sm font-medium text-foreground">Peer review</p>
          <p className="mt-0.5 text-sm text-subtle">Moderated before publishing</p>
        </div>
        <div>
          <p className="text-sm font-medium text-foreground">Built-in reader</p>
          <p className="mt-0.5 text-sm text-subtle">Search text inside PDFs</p>
        </div>
        <div>
          <p className="text-sm font-medium text-foreground">Study tools</p>
          <p className="mt-0.5 text-sm text-subtle">Summaries, flashcards, and quizzes</p>
        </div>
      </motion.div>
    </section>
  );
}
