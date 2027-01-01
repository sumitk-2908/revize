"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import * as Tabs from "@radix-ui/react-tabs";
import { Layers, FileText, ArrowDownUp } from "lucide-react";
import { searchDocuments } from "@/app/lib/api/documents";
import { type Module, type Subject } from "@/app/lib/api/subjects";
import { normalizeTitle } from "@/app/lib/subject-config";
import DocumentInteractiveGrid from "./DocumentInteractiveGrid";
import dynamic from "next/dynamic";
const DiscussionWorkspace = dynamic(() => import("@/components/discussions/DiscussionWorkspace"));
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { ScrollReveal } from "@/components/ui/Motion";
import type { DocumentWithAnalytics } from "@/app/lib/document-types";

const RESOURCE_CATEGORIES = ["all", "notes", "pyq", "tutorial_sheet", "syllabus"] as const;
type ResourceCategory = (typeof RESOURCE_CATEGORIES)[number];
type ResourceSort = "created_at" | "upvotes" | "download_count";
const triggerClassName = "motion-hover whitespace-nowrap border-b-2 border-transparent px-2.5 py-2 font-medium text-muted hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground sm:px-4";

export default function SubjectTabs({
  subjectDetails,
  modules,
  moduleCounts,
  subjectSlug
}: {
  subjectDetails: Subject;
  modules: Module[];
  moduleCounts: Record<number, number>;
  subjectSlug: string;
}) {
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const activeTab = requestedTab === "discussions" || requestedTab === "resources"
    ? requestedTab
    : subjectDetails.is_non_module ? "resources" : "modules";
  const category = RESOURCE_CATEGORIES.find(value => value === searchParams.get("category")) ?? "all";
  function setCategory(value: ResourceCategory) {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "resources");
    if (value === "all") url.searchParams.delete("category");
    else url.searchParams.set("category", value);
    window.history.replaceState(null, "", url);
  }
  const [sortBy, setSortBy] = useState<ResourceSort>("created_at");

  function selectTab(tab: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    window.history.pushState(null, "", url);
  }

  return (
    <Tabs.Root value={activeTab} onValueChange={selectTab} activationMode="manual">
      <Tabs.List aria-label="Subject sections" className="flex gap-1 border-b border-border">
        {!subjectDetails.is_non_module && (
          <Tabs.Trigger value="modules" className={`${triggerClassName} text-sm`}>Modules</Tabs.Trigger>
        )}
        <Tabs.Trigger value="discussions" className={`${triggerClassName} text-sm`}>Discussions</Tabs.Trigger>
        <Tabs.Trigger value="resources" className={`${triggerClassName} text-sm`}>Resources</Tabs.Trigger>
      </Tabs.List>
      {!subjectDetails.is_non_module && (
        <Tabs.Content value="modules">
          <ModuleGrid modules={modules} moduleCounts={moduleCounts} subjectSlug={subjectSlug} />
        </Tabs.Content>
      )}
      <Tabs.Content value="discussions" className="pt-4 sm:pt-6">
        <DiscussionWorkspace subject={subjectDetails} />
      </Tabs.Content>
      <Tabs.Content value="resources" className="pt-4 sm:pt-6">
        <Resources
          subjectName={subjectDetails.name}
          subjectSlug={subjectSlug}
          category={category}
          setCategory={setCategory}
          sortBy={sortBy}
          setSortBy={setSortBy}
        />
      </Tabs.Content>
    </Tabs.Root>
  );
}

function Resources({ subjectName, subjectSlug, category, setCategory, sortBy, setSortBy }: {
  subjectName: string;
  subjectSlug: string;
  category: ResourceCategory;
  setCategory: (category: ResourceCategory) => void;
  sortBy: ResourceSort;
  setSortBy: (sortBy: ResourceSort) => void;
}) {
  const queryKey = JSON.stringify([subjectName, category, sortBy]);
  const [result, setResult] = useState<{ queryKey: string; documents: DocumentWithAnalytics[] }>();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [showRightFade, setShowRightFade] = useState(false);

  const updateScrollFade = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setShowRightFade(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    updateScrollFade();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollFade) : null;
    ro?.observe(el);
    window.addEventListener("resize", updateScrollFade);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateScrollFade);
    };
  }, [updateScrollFade]);

  useEffect(() => {
    const controller = new AbortController();
    void searchDocuments({
      subject: subjectName,
      category: category === "all" ? undefined : category,
      sortBy,
      limit: 50,
      signal: controller.signal,
    }).then((response) => {
      if (controller.signal.aborted) return;
      setResult({ queryKey, documents: response.data });
    });
    return () => controller.abort();
  }, [category, sortBy, subjectName, queryKey]);

  return (
    <Tabs.Root value={category} onValueChange={(value) => setCategory(value as ResourceCategory)}>
      <div className="flex flex-col justify-between gap-3 border-b border-border pb-1 sm:flex-row sm:items-center sm:gap-4">
        <div className="relative min-w-0 flex-1">
          <Tabs.List
            ref={scrollerRef}
            onScroll={updateScrollFade}
            aria-label="Subject resource categories"
            className="scrollbar-none flex gap-1 overflow-x-auto"
          >
            {RESOURCE_CATEGORIES.map((tab) => (
              <Tabs.Trigger
                key={tab}
                value={tab}
                className={`${triggerClassName} text-xs`}
              >
                {tab === "pyq" ? "PYQ" : normalizeTitle(tab === "tutorial_sheet" ? "Tutorial" : tab)}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          {showRightFade && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent"
            />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 self-start pb-1 sm:self-auto sm:pb-0">
          <label htmlFor="subject-sort" className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <ArrowDownUp size={14} strokeWidth={1.5} aria-hidden="true" /> Sort by
          </label>
          <select
            id="subject-sort"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ResourceSort)}
            className="motion-focus appearance-none rounded-lg border border-border bg-surface px-3 py-1.5 pr-8 text-xs font-medium text-foreground outline-none focus:border-primary bg-[url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20width%3D%2224%22%20height%3D%2224%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20fill%3D%22none%22%20stroke%3D%22currentColor%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolyline%20points%3D%226%209%2012%2015%2018%209%22%2F%3E%3C%2Fsvg%3E')] bg-[length:1em] bg-no-repeat bg-[right_0.5rem_center]"
          >
            <option value="created_at">Newest</option>
            <option value="upvotes">Most upvoted</option>
            <option value="download_count">Most downloaded</option>
          </select>
        </div>
      </div>

      <Tabs.Content value={category} className="space-y-4 pt-6">
        {category === "all" && <h2 className="text-sm font-medium text-muted">All resources</h2>}
        <ErrorBoundary
          title="Document grid could not load"
          message="The filtered resources hit an unexpected problem. Try again or switch tabs."
        >
          <DocumentInteractiveGrid
            initialDocuments={result?.queryKey === queryKey ? result.documents : []}
            subjectSlug={subjectSlug}
            loading={result?.queryKey !== queryKey}
          />
        </ErrorBoundary>
      </Tabs.Content>
    </Tabs.Root>
  );
}

function ModuleGrid({ modules, moduleCounts, subjectSlug }: {
  modules: Module[];
  moduleCounts: Record<number, number>;
  subjectSlug: string;
}) {
  return (
    <ErrorBoundary title="Course Modules could not load" message="The module grid hit an unexpected problem. Try refreshing.">
      <div className="space-y-4 pt-6">
        <h2 className="text-sm font-medium text-muted">
          Course modules
        </h2>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {modules.map((mod, index) => {
            const count = moduleCounts[mod.module_number] || 0;

            return (
              <ScrollReveal key={mod.id} transition={{ duration: 0.28, delay: Math.min(index * 0.04, 0.2), ease: [0.22, 1, 0.36, 1] }}>
                <Link
                  href={`/subject/${subjectSlug}/module-${mod.module_number}`}
                  className="group motion-hover relative flex h-full flex-col items-start justify-between overflow-hidden rounded-xl border border-border bg-surface p-4 text-left shadow-[0_1px_2px_rgba(17,17,19,0.03)] hover:border-border-strong dark:shadow-none"
                >
                  <div className="w-full">
                    <div className="mb-3 flex size-9 items-center justify-center rounded-lg bg-surface-hover text-foreground">
                      <Layers size={17} strokeWidth={1.5} />
                    </div>
                    <h2 className="text-base font-medium text-foreground">
                      {normalizeTitle(mod.name || `Module ${mod.module_number}`)}
                    </h2>
                    {mod.name && mod.name.trim().toLowerCase() !== `module ${mod.module_number}` && (
                      <p className="mt-1 font-mono text-xs text-subtle tabular-nums">Module {mod.module_number}</p>
                    )}
                  </div>

                  <div className="mt-4">
                    {count > 0 ? (
                      <div className="inline-flex items-center gap-1.5 font-mono text-xs text-subtle tabular-nums">
                        <FileText size={13} strokeWidth={1.5} />
                        <span>{count} {count === 1 ? "file" : "files"}</span>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 font-mono text-xs text-subtle">
                        <div className="size-1.5 rounded-full bg-current opacity-50" />
                        <span>Empty</span>
                      </div>
                    )}
                  </div>
                </Link>
              </ScrollReveal>
            );
          })}
        </div>
      </div>
    </ErrorBoundary>
  );
}
