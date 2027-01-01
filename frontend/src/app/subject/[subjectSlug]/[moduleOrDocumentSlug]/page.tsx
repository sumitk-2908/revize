import { getCachedModules, getCachedSubjectBySlug } from "@/app/lib/api/cached-subjects";
import { normalizeTitle } from "@/app/lib/subject-config";
import DocumentInteractiveGrid from "@/components/subject/DocumentInteractiveGrid";
import FilterSortControls from "@/components/subject/FilterSortControls";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { getModuleCategoryCounts, getPaginatedDocumentsByModule } from "@/app/lib/api/documents";
import Breadcrumb from "@/components/ui/Breadcrumb";
import { Metadata } from "next";
import DocumentView, { documentMetadata } from "../document-view";

/**
 * Two kinds of URL land on this segment, because Next.js allows only one dynamic
 * folder per level:
 *
 *   /subject/<subject>/module-3      → the module's document listing
 *   /subject/<subject>/<title-slug>  → a document with no module (a `syllabus`
 *                                      upload, or any document in a subject
 *                                      flagged `is_non_module`)
 *
 * A `module-<n>` segment always wins, so a document actually titled "Module 3"
 * is only reachable through its `/module-<n>/` URL.
 */
const MODULE_SEGMENT = /^module-\d+$/;

type RouteParams = { subjectSlug: string; moduleOrDocumentSlug: string };

export async function generateMetadata({
  params,
}: {
  params: Promise<RouteParams>;
}): Promise<Metadata> {
  const { subjectSlug, moduleOrDocumentSlug } = await params;

  if (!MODULE_SEGMENT.test(moduleOrDocumentSlug)) {
    return documentMetadata(subjectSlug, null, moduleOrDocumentSlug);
  }

  const subjectName = normalizeTitle(subjectSlug.replace(/-/g, " "));
  const moduleNumber = parseInt(moduleOrDocumentSlug.replace("module-", "")) || 1;

  return {
    title: `Module ${moduleNumber} - ${subjectName}`,
    description: `Study materials and documents for Module ${moduleNumber} of ${subjectName}.`,
  };
}

export default async function ModulePage({
  params,
  searchParams,
}: {
  params: Promise<RouteParams>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { subjectSlug, moduleOrDocumentSlug } = await params;

  if (!MODULE_SEGMENT.test(moduleOrDocumentSlug)) {
    return (
      <DocumentView
        subjectSegment={subjectSlug}
        moduleSlug={null}
        docSegment={moduleOrDocumentSlug}
      />
    );
  }

  const { category, sort } = await searchParams;

  const categoryStr = typeof category === "string" ? category : "all";
  const sortStr = typeof sort === "string" ? sort : "created_at";

  const subjectQueryName = subjectSlug.replace(/-/g, " ").toUpperCase();
  const moduleNumber = parseInt(moduleOrDocumentSlug.replace("module-", "")) || 1;

  const dbSubject = await getCachedSubjectBySlug(subjectSlug).catch(() => null);
  const modules = dbSubject?.id
    ? await getCachedModules(dbSubject.id).catch(() => [])
    : [];
  const currentModule = modules.find((mod) => mod.module_number === moduleNumber);
  const hasDistinctModuleName = Boolean(
    currentModule?.name &&
    currentModule.name.trim().toLowerCase() !== `module ${moduleNumber}`
  );
  const moduleHeading = hasDistinctModuleName
    ? normalizeTitle(currentModule!.name)
    : `Module ${moduleNumber}`;

  const { data: documents, total } = await getPaginatedDocumentsByModule(
    moduleNumber,
    1,
    20,
    categoryStr,
    sortStr,
    subjectQueryName
  );
  const counts = await getModuleCategoryCounts(
    moduleNumber,
    subjectQueryName,
    categoryStr === "all" && documents.length === total ? documents : undefined,
  );

  return (
    <div className="mx-auto max-w-6xl space-y-2 sm:space-y-5">
      <Breadcrumb />

      <header className="border-b border-border pb-3 sm:pb-4">
        <h1 className="font-display text-2xl font-normal tracking-[-0.02em] text-foreground sm:text-3xl">
          {moduleHeading}
        </h1>
        {hasDistinctModuleName && (
          <p className="mt-1 font-mono text-xs text-subtle tabular-nums">Module {moduleNumber}</p>
        )}
      </header>

      <ErrorBoundary
        title="Document grid could not load"
        message="The module resources hit an unexpected problem. You can retry this grid or keep browsing other sections."
      >
        <div>
          <FilterSortControls counts={counts} />
          <DocumentInteractiveGrid
            initialDocuments={documents || []}
            subjectSlug={subjectSlug}
            paginationConfig={{
              queryKey: ["module-docs", moduleNumber.toString(), categoryStr, sortStr, subjectQueryName],
              moduleId: moduleNumber,
              category: categoryStr,
              sortBy: sortStr,
              subjectName: subjectQueryName
            }}
          />
        </div>
      </ErrorBoundary>
    </div>
  );
}
