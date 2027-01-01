"use client";

import { useState, useRef } from "react";
import { ScrollReveal } from "@/components/ui/Motion";
import { Subject, Branch, subjectMatchesFilters } from "@/app/lib/api/subjects";
import { ACADEMIC_YEARS } from "@/app/lib/subject-config";
import { resolveSubjectDesign, spanClass } from "@/app/lib/subject-design";
import SubjectCard from "@/components/subject/SubjectCard";
import { CardGrid, EmptyState } from "@/components/layout/SharedLayouts";
import * as Dialog from "@radix-ui/react-dialog";
import { BookOpen, Check, Filter, Upload, X } from "lucide-react";
import { requestUploadPrompt } from "@/app/lib/student-prompts";

interface SubjectGridProps {
  heading: "h1" | "h2";
  subjects: Subject[];
  subjectCounts: Record<string, number>;
  branches: Branch[];
  defaultBranchId?: number | null;
  defaultYear?: number | null;
}


type Filters = { branches: number[]; years: number[] };

function FilterGroup({ title, options, selected, onChange }: {
  title: string;
  options: readonly { value: number; label: string }[];
  selected: number[];
  onChange: (values: number[]) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-3 text-sm font-medium">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(({ value, label }) => {
          const checked = selected.includes(value);
          return (
            <label key={value} className="relative cursor-pointer">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={checked}
                onChange={() => onChange(checked
                  ? selected.filter(item => item !== value)
                  : [...selected, value])}
              />
              <span className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium text-muted hover:border-border-strong peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface">
                <span className="flex size-3.5 items-center justify-center rounded border border-current/50">
                  {checked && <Check size={12} strokeWidth={2.5} aria-hidden="true" />}
                </span>
                {label}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export default function SubjectGrid({ heading: Heading, subjects, subjectCounts, branches, defaultBranchId = null, defaultYear = null }: SubjectGridProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const elementsRef = useRef<(HTMLElement | null)[]>([]);

  // Use the profile until the student changes or clears the selection.
  const [override, setOverride] = useState<Filters | null>(null);
  const filters = override ?? {
    branches: defaultBranchId === null ? [] : [defaultBranchId],
    years: defaultYear === null ? [] : [defaultYear],
  };
  const selectedCount = filters.branches.length + filters.years.length;
  const filteredSubjects = subjects.filter(sub => subjectMatchesFilters(sub, filters.branches, filters.years));
  const resultLabel = filteredSubjects.length + (filteredSubjects.length === 1 ? " subject" : " subjects");

  const applyFilters = (next: Filters) => {
    setOverride(next);
    setActiveIndex(0);
  };
  const clearFilters = () => applyFilters({ branches: [], years: [] });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>, index: number) => {
    const totalItems = filteredSubjects.length;
    if (totalItems === 0) return;
    let newIndex = index;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); newIndex = (index + 1) % totalItems; }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); newIndex = (index - 1 + totalItems) % totalItems; }
    else if (e.key === 'Home') { e.preventDefault(); newIndex = 0; }
    else if (e.key === 'End') { e.preventDefault(); newIndex = totalItems - 1; }
    if (newIndex !== index) { setActiveIndex(newIndex); elementsRef.current[newIndex]?.focus(); }
  };


  return (
    <>
      <div className="mb-5 flex items-center justify-between gap-2 sm:mb-6">
        <div>
          <Heading className="text-[clamp(20px,6.4vw,26px)] leading-tight font-bold tracking-tight text-foreground">
            Browse subjects
          </Heading>
          <p role="status" className="mt-0.5 text-[15px] leading-5 text-muted tabular-nums">Showing {resultLabel}</p>
        </div>
        <Dialog.Root>
          <Dialog.Trigger asChild>
            <button
              type="button"
              className="motion-hover motion-active inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl border border-border-strong bg-surface px-3 text-[14px] font-medium text-foreground hover:bg-surface-hover min-[370px]:px-4"
            >
              <Filter size={16} className="text-muted" aria-hidden="true" />
              Filter
              {selectedCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs leading-5 text-primary-foreground tabular-nums">
                  {selectedCount}<span className="sr-only"> selected</span>
                </span>
              )}
            </button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/50" />
            <Dialog.Content className="fixed inset-x-0 bottom-0 z-[111] mx-auto flex max-h-[90dvh] w-full max-w-md flex-col rounded-t-3xl border border-border bg-surface text-foreground shadow-xl sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 sm:rounded-3xl">
              <div className="flex items-center justify-between gap-3 px-5 pt-4">
                <Dialog.Title className="text-xl font-semibold tracking-tight">Filter subjects</Dialog.Title>
                <Dialog.Close aria-label="Close filters" className="inline-flex size-10 items-center justify-center rounded-full text-muted hover:bg-surface-hover">
                  <X size={18} aria-hidden="true" />
                </Dialog.Close>
              </div>
              <Dialog.Description className="px-5 text-sm text-muted">Select one or more branches and years.</Dialog.Description>
              <div className="space-y-5 overflow-y-auto overscroll-contain p-5">
                {branches.length > 0 && (
                  <FilterGroup
                    title="Branch"
                    options={branches.map(branch => ({ value: branch.id, label: branch.code }))}
                    selected={filters.branches}
                    onChange={values => applyFilters({ ...filters, branches: values })}
                  />
                )}
                <FilterGroup
                  title="Academic year"
                  options={ACADEMIC_YEARS}
                  selected={filters.years}
                  onChange={values => applyFilters({ ...filters, years: values })}
                />
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-border px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                <button type="button" onClick={clearFilters} disabled={!selectedCount} className="h-11 text-sm font-medium hover:underline disabled:opacity-50">Clear all</button>
                <Dialog.Close className="h-11 rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground tabular-nums hover:opacity-90">
                  Show {resultLabel}
                </Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>

      {filteredSubjects.length === 0 ? (
        <EmptyState
          title="No subjects match this filter"
          message="Clear the branch and year filters to view all subjects, or upload notes for a class."
          icon={BookOpen}
          action={
            <>
              <button onClick={clearFilters} className="motion-hover motion-active rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover">
                Show all subjects
              </button>
              <button onClick={requestUploadPrompt} className="motion-hover motion-active inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
                <Upload size={15} strokeWidth={1.5} /> Upload notes
              </button>
            </>
          }
        />
      ) : (
        <CardGrid cols={filteredSubjects.length === 2 ? "2" : filteredSubjects.length === 3 ? "3" : "5"}>
          {filteredSubjects.map((sub, index) => {
            const design = resolveSubjectDesign(sub);
            const count = subjectCounts[sub.name.toUpperCase()] || 0;

            return (
              <ScrollReveal role="listitem" key={sub.slug} layout className={`flex w-full ${spanClass(design.span)}`} transition={{ duration: 0.28, delay: Math.min(index * 0.035, 0.21), ease: [0.22, 1, 0.36, 1] }}>
                <SubjectCard
                  name={sub.name}
                  count={count}
                  design={design}
                  href={`/subject/${sub.slug}`}
                  tabIndex={(activeIndex < filteredSubjects.length ? activeIndex : 0) === index ? 0 : -1}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  ref={(el) => { elementsRef.current[index] = el; }}
                />
              </ScrollReveal>
            );
          })}
        </CardGrid>
      )}
    </>
  );
}
