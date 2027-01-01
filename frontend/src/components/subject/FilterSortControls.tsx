"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { ArrowDownUp, Filter } from "lucide-react";

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "notes", label: "Notes" },
  { id: "pyq", label: "PYQs" },
  { id: "tutorial_sheet", label: "Tutorials" },
  { id: "syllabus", label: "Syllabus" },
] as const;

type CategoryCounts = Record<(typeof CATEGORIES)[number]["id"], number>;

const SORT_OPTIONS = [
  { id: "created_at", label: "Newest" },
  { id: "upvotes", label: "Most upvoted" },
  { id: "download_count", label: "Most downloaded" },
];

export default function FilterSortControls({ counts }: { counts: CategoryCounts | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [showRightFade, setShowRightFade] = useState(false);

  const currentCategory = searchParams.get("category") || "all";
  const currentSort = searchParams.get("sort") || "created_at";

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
  }, [updateScrollFade, counts]);

  const updateParams = useCallback(
    (name: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value && value !== "all" && value !== "created_at") {
        params.set(name, value);
      } else {
        params.delete(name);
      }

      startTransition(() => {
        router.push(`${pathname}?${params.toString()}`);
      });
    },
    [searchParams, pathname, router]
  );

  return (
    <div className="mb-2 flex flex-col gap-1.5 sm:mb-5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="relative min-w-0 overflow-hidden">
        <div
          ref={scrollerRef}
          onScroll={updateScrollFade}
          className="scrollbar-none flex items-center gap-1 overflow-x-auto sm:gap-1.5"
        >
          <Filter size={14} strokeWidth={1.5} className="mr-0.5 hidden shrink-0 text-subtle sm:block" aria-hidden="true" />
          {CATEGORIES.map((category) => {
            const isActive = currentCategory === category.id;
            const count = counts?.[category.id];
            return (
              <button
                key={category.id}
                type="button"
                onClick={() => updateParams("category", category.id)}
                aria-pressed={isActive}
                className={`motion-hover inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium sm:gap-1.5 sm:px-2.5 sm:py-1 ${isActive
                    ? "bg-primary text-primary-foreground"
                    : "bg-surface-hover text-muted hover:text-foreground"
                  } ${!isActive && count === 0 ? "opacity-60" : ""}`}
              >
                {category.label}
                {count !== undefined && (
                  <span className={`min-w-4 rounded-full px-1 text-center text-[11px] leading-4 tabular-nums ${isActive
                    ? "bg-primary-foreground/15"
                    : "bg-foreground/5"
                  }`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {showRightFade && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent" />
        )}
      </div>

      <div className="flex shrink-0 items-center justify-start gap-2 sm:justify-end">
        <label htmlFor="sort-select" className="flex items-center gap-1.5 text-xs font-medium text-muted">
          <ArrowDownUp size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>Sort<span className="hidden sm:inline"> by</span></span>
        </label>
        <select
          id="sort-select"
          value={currentSort}
          onChange={(e) => updateParams("sort", e.target.value)}
          disabled={isPending}
          className="motion-focus appearance-none rounded-lg border border-border bg-surface px-2.5 py-1 pr-7 text-xs font-medium text-foreground outline-none focus:border-primary disabled:opacity-50 bg-[url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20width%3D%2224%22%20height%3D%2224%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20fill%3D%22none%22%20stroke%3D%22currentColor%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolyline%20points%3D%226%209%2012%2015%2018%209%22%2F%3E%3C%2Fsvg%3E')] bg-[length:1em] bg-no-repeat bg-[right_0.5rem_center]"
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
