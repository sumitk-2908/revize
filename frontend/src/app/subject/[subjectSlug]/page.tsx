import { getCachedSubjectBySlug, getCachedModules, getCachedModuleCounts, getCachedBranches } from "@/app/lib/api/cached-subjects";
import { getYearLabel, normalizeSubjectTitle, normalizeTitle } from "@/app/lib/subject-config";
import SubjectTabs from "@/components/subject/SubjectTabs";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { Metadata } from "next";
import { Suspense } from "react";
import { SubjectPageSkeleton } from "@/components/layout/SharedLayouts";
import { notFound } from "next/navigation";

export async function generateMetadata({ params }: { params: Promise<{ subjectSlug: string }> }): Promise<Metadata> {
  const { subjectSlug } = await params;
  const displayTitle = normalizeTitle(subjectSlug.replace(/-/g, " "));
  const description = `Modules, notes, and previous year questions for ${displayTitle}.`;

  return {
    title: displayTitle,
    description: description,
    openGraph: {
      title: displayTitle,
      description: description,
      url: `/subject/${subjectSlug}`,
    },
    twitter: {
      title: displayTitle,
      description: description,
    }
  };
}

import Breadcrumb from "@/components/ui/Breadcrumb";

// New async component that handles the heavy lifting
async function SubjectTabsFetcher({ subjectSlug }: { subjectSlug: string }) {
  const dbSubject = await getCachedSubjectBySlug(subjectSlug);

  if (!dbSubject) {
    notFound();
  }

  let modules: any[] = [];
  let moduleCounts: Record<number, number> = {};

  if (dbSubject && !dbSubject.is_non_module) {
    modules = await getCachedModules(dbSubject.id);
    moduleCounts = await getCachedModuleCounts(dbSubject.name);
  }

  const branches = await getCachedBranches();
  const offerings = [...(dbSubject.subject_offerings || [])]
    .sort((a, b) => a.year - b.year || (a.branch_id ?? -1) - (b.branch_id ?? -1));

  return (
    <>
      <header className="border-b border-border pb-4">
        <h1 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground sm:text-4xl">
          {normalizeSubjectTitle(dbSubject.name)}
        </h1>
        {offerings.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {offerings.map(o => (
              <span
                key={`${o.branch_id ?? "all"}-${o.year}`}
                className="rounded-md border border-border bg-surface-hover px-2 py-0.5 font-mono text-xs text-muted tabular-nums"
              >
                {o.branch_id === null ? "All branches" : branches.find(b => b.id === o.branch_id)?.code || "Unknown"} · {getYearLabel(o.year)}
              </span>
            ))}
          </div>
        )}
      </header>
      <SubjectTabs
        subjectDetails={{ ...dbSubject, is_non_module: dbSubject.is_non_module ?? false }}
        modules={modules}
        moduleCounts={moduleCounts}
        subjectSlug={subjectSlug}
      />
    </>
  );
}

export default async function SubjectPage({ params }: { params: Promise<{ subjectSlug: string }> }) {
  const { subjectSlug } = await params;

  return (
    <div className="mx-auto max-w-6xl space-y-4 sm:space-y-6">
      <Breadcrumb />

      <ErrorBoundary
        title="Subject page could not load"
        message="The subject browser ran into a problem. Try going back and selecting the subject again."
      >
        <Suspense fallback={<SubjectPageSkeleton moduleView={false} />}>
          <SubjectTabsFetcher subjectSlug={subjectSlug} />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}