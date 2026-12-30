"use client";

import { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import Fuse from "fuse.js";
import {
  Search, Clock, Bookmark, Upload, BookOpen, History, FileText, Command, X, ArrowDown, ArrowUp, CornerDownLeft, FolderOpen, Sparkles
} from "lucide-react";
import { useSubjects } from "@/app/hooks/useSubjects";
import { useQuery } from "@tanstack/react-query";
import { getSearchModules } from "@/app/lib/api/subjects";
import { normalizeSubjectTitle } from "@/app/lib/subject-config";
import { useSearchHistory, openedAgo, type SearchDestination } from "@/app/hooks/useSearchHistory";
import { useSidebar } from "@/app/context/SidebarContext";
import { useAuth } from "@/app/context/AuthContext";
import { requestUploadPrompt } from "@/app/lib/student-prompts";
import { ALLOWED_TYPES_LABEL } from "@/app/lib/file-types";
import { searchDocuments } from "@/app/lib/api/documents";
import {
  getAiStatus,
  hybridSearchDocuments,
  type HybridSearchItem,
  type SearchMatchMode,
} from "@/app/lib/api/ai-assistant";
import { useAiAccount } from "@/components/subject/ai/useAiAccount";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { InlineSpinner } from "@/components/layout/SharedLayouts";
import { subjectSlug, documentHref } from "@/components/layout/utils";

type CommandItem = {
  id: string;
  label: string;
  description?: string;
  snippet?: string;
  badge?: string;
  pageNumber?: number | null;
  section: string;
  icon: React.ReactNode;
  action: () => void;
  historyEntry?: string;
};

const MATCH_LABELS: Record<SearchMatchMode, string> = {
  keyword: "Keyword",
  semantic: "Semantic",
  hybrid: "Hybrid",
};

export const CommandPalette = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void; isMac: boolean }) => {
  const { searchQuery, setSearchQuery, searchMode, setSearchMode, globalSearchResults, isSearching } = useSidebar();
  const { isAdmin, isStudent, openAuthPrompt } = useAuth();
  const aiAccount = useAiAccount();
  const previousAccount = useRef<string | undefined>(undefined);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hybridAvailable, setHybridAvailable] = useState(false);
  const [tipFor, setTipFor] = useState<string | null>(null);
  const seenTips = useRef(new Set<string>());
  const [hybridResults, setHybridResults] = useState<HybridSearchItem[]>([]);
  const [hybridMode, setHybridMode] = useState<SearchMatchMode>("keyword");
  const [hybridNotice, setHybridNotice] = useState<string | null>(null);
  const [isHybridSearching, setIsHybridSearching] = useState(false);
  const { data: subjects = [] } = useSubjects();
  const { data: modules = [] } = useQuery({
    queryKey: ["search-modules"],
    queryFn: getSearchModules,
    enabled: open,
    staleTime: 5 * 60_000,
  });
  const { history, now, addToHistory, removeFromHistory, clearHistory } = useSearchHistory(aiAccount?.id, open);
  const isSignedIn = isAdmin || isStudent;
  const trimmedQuery = searchQuery.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const isHybridActive = searchMode === "hybrid" && hybridAvailable && isSignedIn && !!aiAccount?.id;
  const activeSearching = isHybridActive ? isHybridSearching : isSearching;
  const tipKey = aiAccount === undefined ? null : `revize:semantic-tip:${aiAccount?.id ?? "guest"}`;
  const showSemanticTip = hybridAvailable && tipKey !== null && tipFor === tipKey;

  useEffect(() => {
    if (!open || !hybridAvailable || !tipKey || trimmedQuery || isHybridActive) return;
    if (seenTips.current.has(tipKey)) return;
    seenTips.current.add(tipKey);
    try {
      if (localStorage.getItem(tipKey)) return;
      localStorage.setItem(tipKey, "seen");
    } catch {
      // The in-memory flag still prevents repeats when storage is unavailable.
    }
    setTipFor(tipKey);
  }, [open, hybridAvailable, tipKey, trimmedQuery, isHybridActive]);

  // Fetch public AI feature flags lazily when the palette opens.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    getAiStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        const enabled = Boolean(status.hybrid_search);
        setHybridAvailable(enabled);
        if (!enabled && searchMode === "hybrid") {
          setSearchMode("keyword");
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setHybridAvailable(false);
        if (searchMode === "hybrid") setSearchMode("keyword");
      });
    return () => controller.abort();
  }, [open, searchMode, setSearchMode]);

  // Reset private semantic search state whenever auth identity changes or clears.
  useEffect(() => {
    const changed = previousAccount.current && previousAccount.current !== aiAccount?.id;
    previousAccount.current = aiAccount?.id;
    if (changed) setSearchQuery("");
    if ((changed || !aiAccount?.id) && searchMode === "hybrid") {
      setSearchMode("keyword");
    }
    setHybridResults([]);
    setHybridNotice(null);
    setIsHybridSearching(false);
  }, [aiAccount?.id, searchMode, setSearchMode, setSearchQuery]);

  // Debounced hybrid search with stale-request cancellation and keyword fallback.
  useEffect(() => {
    if (!open || !isHybridActive || !aiAccount) {
      setIsHybridSearching(false);
      return;
    }
    if (trimmedQuery.length < 2) {
      setHybridResults([]);
      setHybridNotice(null);
      setIsHybridSearching(false);
      return;
    }

    const controller = new AbortController();
    const accountSignal = aiAccount.controller.signal;
    const onAccountAbort = () => controller.abort();
    if (accountSignal.aborted) {
      setIsHybridSearching(false);
      return;
    }
    accountSignal.addEventListener("abort", onAccountAbort, { once: true });

    setHybridResults([]);
    setIsHybridSearching(true);
    const timer = setTimeout(async () => {
      setHybridNotice(null);
      try {
        const result = await hybridSearchDocuments(
          {
            request_id: crypto.randomUUID(),
            query: trimmedQuery,
            limit: 8,
          },
          aiAccount.id,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setHybridResults(result.items);
        setHybridMode(result.mode);
        if (result.fallback_reason === "quota_exceeded") {
          setHybridNotice("Semantic limit reached. Showing keyword matches.");
        } else if (result.fallback_reason === "unavailable") {
          setHybridNotice("Semantic search unavailable. Showing keyword matches.");
        } else if (result.fallback_reason === "disabled") {
          setHybridNotice("Showing keyword matches.");
        }
      } catch {
        if (controller.signal.aborted) return;
        const fallback = await searchDocuments({
          query: trimmedQuery,
          limit: 8,
          signal: controller.signal,
        });
        if (controller.signal.aborted || fallback.aborted) return;
        setHybridResults(
          fallback.data.map((doc) => ({
            document_id: Number(doc.id),
            title: doc.title,
            subject: doc.subject ?? null,
            module_id: doc.module_id ?? null,
            category: doc.category,
            slug: doc.slug ?? null,
            snippet: "",
            page_number: null,
            score: 0,
            match_type: "keyword",
          })),
        );
        setHybridMode("keyword");
        setHybridNotice("Semantic search unavailable. Showing keyword matches.");
      } finally {
        if (!controller.signal.aborted) setIsHybridSearching(false);
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
      accountSignal.removeEventListener("abort", onAccountAbort);
    };
  }, [open, isHybridActive, aiAccount, trimmedQuery]);

  const toggleSemanticMode = useCallback(() => {
    setTipFor(null);
    if (!isSignedIn) {
      onOpenChange(false);
      openAuthPrompt("hybridSearch");
      return;
    }
    setSearchMode(searchMode === "hybrid" ? "keyword" : "hybrid");
    setActiveIndex(0);
    inputRef.current?.focus();
  }, [isSignedIn, onOpenChange, openAuthPrompt, searchMode, setSearchMode]);

  const closePalette = useCallback(() => {
    setTipFor(null);
    onOpenChange(false);
    setSearchQuery("");
    setActiveIndex(0);
  }, [onOpenChange, setSearchQuery]);

  const navigateTo = useCallback((href: string) => {
    closePalette();
    router.push(href);
  }, [closePalette, router]);

  const openResult = useCallback((result: SearchDestination) => {
    addToHistory(result);
    navigateTo(result.href);
  }, [addToHistory, navigateTo]);

  const quickActions = useMemo<CommandItem[]>(() => [
    {
      id: "quick-continue",
      label: "Continue Studying",
      description: isSignedIn ? "Resume your study workspace" : "Sign in to resume your study workspace",
      section: "Quick Actions",
      icon: <Clock size={16} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />,
      action: () => isSignedIn ? navigateTo("/continue-studying") : (closePalette(), openAuthPrompt("continueStudying")),
    },
    {
      id: "quick-bookmarks",
      label: "Bookmarks",
      description: isSignedIn ? "Open saved resources" : "Sign in to view saved resources",
      section: "Quick Actions",
      icon: <Bookmark size={16} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />,
      action: () => isSignedIn ? navigateTo("/bookmarks") : (closePalette(), openAuthPrompt("sidebarBookmark")),
    },
    {
      id: "quick-upload",
      label: "Upload",
      description: ALLOWED_TYPES_LABEL,
      section: "Quick Actions",
      icon: <Upload size={16} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />,
      action: () => { closePalette(); requestUploadPrompt(); },
    },
    {
      id: "quick-subjects",
      label: "Browse Subjects",
      description: "Explore courses, modules & topics",
      section: "Quick Actions",
      icon: <BookOpen size={16} strokeWidth={1.5} aria-hidden="true" />,
      action: () => navigateTo("/#subjects"),
    },
  ], [closePalette, openAuthPrompt, isSignedIn, navigateTo]);

  const catalogue = useMemo(() => {
    const entries: CommandItem[] = [];
    for (const subject of subjects) {
      const label = normalizeSubjectTitle(subject.name);
      const slug = subject.slug || subjectSlug(subject.name);
      const href = `/subject/${slug}`;
      entries.push({
        id: `subject-${slug}`,
        label,
        description: "Subject",
        section: "Subjects & Modules",
        icon: <FolderOpen size={16} aria-hidden="true" />,
        action: () => openResult({ href, label, kind: "Subject" }),
      });
      if (subject.is_non_module) continue;
      for (const mod of modules) {
        if (mod.subject_id !== subject.id) continue;
        const number = `Module ${mod.module_number}`;
        const title = mod.name?.trim() || number;
        const moduleLabel = `${label} — ${number}`;
        entries.push({
          id: `subject-${slug}-module-${mod.module_number}`,
          label: moduleLabel,
          description: title,
          section: "Subjects & Modules",
          icon: <BookOpen size={16} aria-hidden="true" />,
          action: () => openResult({
            href: `${href}/module-${mod.module_number}`,
            label: title.toLowerCase() === number.toLowerCase() ? moduleLabel : `${moduleLabel} · ${title}`,
            kind: "Module",
          }),
        });
      }
    }
    return new Fuse(entries, { keys: ["label", "description"], threshold: 0.4, ignoreLocation: true });
  }, [modules, openResult, subjects]);

  const subjectItems = normalizedQuery
    ? catalogue.search(normalizedQuery, { limit: 8 }).map(result => result.item)
    : [];

  const documentItems = useMemo<CommandItem[]>(() => {
    const docs = isHybridActive
      ? hybridResults.map(doc => ({ ...doc, id: doc.document_id }))
      : globalSearchResults;
    return docs.map(doc => {
      const match = "match_type" in doc ? doc : null;
      const label = doc.title;
      return {
        id: `doc-${doc.id}`,
        label,
        description: [
          doc.subject && normalizeSubjectTitle(doc.subject),
          doc.module_id != null && `Module ${doc.module_id}`,
          doc.category?.replaceAll("_", " "),
        ].filter(Boolean).join(" · "),
        snippet: match?.snippet === label ? undefined : match?.snippet || undefined,
        badge: match ? MATCH_LABELS[match.match_type] : undefined,
        pageNumber: match?.page_number,
        section: "Documents",
        icon: <FileText size={16} aria-hidden="true" />,
        action: () => openResult({
          href: documentHref(doc),
          label,
          kind: doc.category === "notes" ? "Note" : "Document",
        }),
      };
    });
  }, [globalSearchResults, hybridResults, isHybridActive, openResult]);

  const recentItems: CommandItem[] = history.map(({ href, label, kind, openedAt }, index) => ({
    id: `recent-${index}`,
    label,
    description: `${kind} · Opened ${openedAgo(openedAt, now)}`,
    section: "Recent",
    icon: <History size={16} strokeWidth={1.5} aria-hidden="true" />,
    historyEntry: href,
    action: () => openResult({ href, label, kind }),
  }));

  const visibleQuickActions = normalizedQuery
    ? new Fuse(quickActions, { keys: ["label", "description"], threshold: 0.4 })
        .search(normalizedQuery).map(result => result.item)
    : quickActions;

  const items = [
    ...(normalizedQuery ? documentItems : []),
    ...subjectItems,
    ...(!normalizedQuery ? recentItems : []),
    ...visibleQuickActions,
  ];

  const groupedItems = items.reduce<Record<string, CommandItem[]>>((groups, item) => {
    groups[item.section] = [...(groups[item.section] || []), item];
    return groups;
  }, {});
  const selectedIndex = Math.min(activeIndex, Math.max(items.length - 1, 0));

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || !items.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = (selectedIndex + delta + items.length) % items.length;
      setActiveIndex(next);
      document.getElementById(items[next].id)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      items[selectedIndex].action();
    }
  };

  let renderedIndex = 0;

  return (
    <Dialog.Root open={open} onOpenChange={next => next ? onOpenChange(true) : closePalette()}>
      <Dialog.Portal>
        <Dialog.Overlay className="motion-modal fixed inset-0 z-[110] bg-black/55 backdrop-blur-md data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby="command-palette-description"
          onOpenAutoFocus={event => { event.preventDefault(); inputRef.current?.focus(); }}
          className="motion-modal fixed top-3 left-1/2 z-[111] flex max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-[588px] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl sm:top-1/2 sm:max-h-[85dvh] sm:-translate-y-1/2"
        >
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <p id="command-palette-description" className="sr-only">
            Search documents, subjects and modules, reopen recent results, or run quick actions.
          </p>
          <ErrorBoundary
            title="Search could not load"
            message="Close the palette and try again."
            className="m-4"
          >
            <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-4">
              <Command size={18} className="shrink-0 text-muted" aria-hidden="true" />
              <input
                ref={inputRef}
                value={searchQuery}
                onChange={(event) => {
                  setTipFor(null);
                  setSearchQuery(event.target.value);
                  setActiveIndex(0);
                  document.getElementById("command-palette-results")?.scrollTo(0, 0);
                }}
                onKeyDown={handleKeyDown}
                role="combobox"
                aria-label="Search"
                aria-expanded="true"
                aria-controls="command-palette-results"
                aria-activedescendant={items[selectedIndex]?.id}
                placeholder="Search..."
                className="h-10 min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none placeholder:text-subtle focus-visible:ring-0 focus-visible:ring-offset-0 sm:text-lg"
              />
              {hybridAvailable && (
                <button
                  type="button"
                  aria-pressed={searchMode === "hybrid"}
                  aria-describedby={showSemanticTip ? "semantic-search-tip" : undefined}
                  onClick={toggleSemanticMode}
                  className="motion-hover motion-active inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border-strong bg-surface-hover px-2.5 py-1 text-xs font-medium text-muted hover:bg-accent hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary aria-pressed:hover:text-primary-foreground"
                >
                  <Sparkles size={13} aria-hidden="true" />
                  Semantic
                </button>
              )}
              <Dialog.Close aria-label="Close command palette" className="motion-hover rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground">
                <X size={18} aria-hidden="true" />
              </Dialog.Close>
            </div>

            {showSemanticTip && (
              <div className="relative mx-3 mt-2 flex max-w-[20rem] shrink-0 items-center gap-1 self-end rounded-xl border border-border-strong bg-surface-hover py-1.5 pr-1 pl-3 shadow-sm sm:mr-4">
                <span aria-hidden="true" className="absolute -top-1 right-[5rem] size-2 rotate-45 border-t border-l border-border-strong bg-surface-hover" />
                <p id="semantic-search-tip" role="tooltip" aria-live="polite" className="text-sm leading-4 text-muted">
                  Turn on <strong className="font-medium text-foreground">Semantic</strong> to find documents by meaning, even when the words differ.
                </p>
                <button
                  type="button"
                  aria-label="Dismiss semantic search tip"
                  onClick={() => {
                    setTipFor(null);
                    inputRef.current?.focus();
                  }}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-accent hover:text-foreground"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
            <div id="command-palette-results" role="listbox" aria-label="Search results" className="min-h-0 overflow-y-auto overscroll-contain divide-y divide-border">
              <div aria-live="polite" className="sr-only">
                {activeSearching ? "Searching..." : `${items.length} results found`}
              </div>
              {isHybridActive && trimmedQuery.length === 1 && (
                <div className="p-3 text-xs font-semibold text-muted">Type at least 2 characters for semantic search.</div>
              )}
              {isHybridActive && hybridNotice && (
                <div className="mx-2 mb-1 flex items-center justify-between rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted">
                  <span>{hybridNotice}</span>
                  <span>{MATCH_LABELS[hybridMode]}</span>
                </div>
              )}
              {activeSearching && normalizedQuery && (
                <div className="flex items-center gap-2 p-3 text-xs font-bold text-muted">
                  <InlineSpinner label="Searching" size={14} /> Searching documents
                </div>
              )}
              {Object.entries(groupedItems).map(([section, sectionItems]) => (
                <div key={section} role="group" aria-label={section} className="group/section px-2 py-2">
                  <div className="flex h-7 items-center justify-between px-2.5">
                    <p className="text-xs font-medium tracking-wide text-subtle uppercase">{section}</p>
                    {section === "Recent" && (
                      <button
                        type="button"
                        aria-label="Clear recent items"
                        onClick={() => {
                          clearHistory();
                          setActiveIndex(0);
                          inputRef.current?.focus();
                        }}
                        className="text-xs text-muted hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover/section:opacity-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="space-y-1">
                    {sectionItems.map((item) => {
                      const itemIndex = renderedIndex++;
                      const isActive = itemIndex === selectedIndex;
                      return (
                        <div key={item.id} className="group relative">
                          <button
                            id={item.id}
                            type="button"
                            role="option"
                            tabIndex={-1}
                            aria-selected={isActive}
                            onPointerMove={event => {
                              if (event.pointerType === "mouse") setActiveIndex(itemIndex);
                            }}
                            onClick={item.action}
                            className={`motion-hover flex min-h-[46px] w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left ${isActive ? "bg-accent" : "hover:bg-surface-hover"}`}
                          >
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted">{item.icon}</span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2">
                                <span className="truncate text-base font-medium leading-4 sm:text-sm">{item.label}</span>
                                {item.badge && (
                                  <span className="shrink-0 rounded-md border border-border bg-background px-1.5 py-0.5 text-xs font-bold text-muted">
                                    {item.badge}
                                  </span>
                                )}
                                {item.pageNumber != null && (
                                  <span className="shrink-0 text-xs font-semibold text-muted">
                                    Page {item.pageNumber}
                                  </span>
                                )}
                              </span>
                              {item.description && <span className="block truncate text-xs leading-4 text-muted">{item.description}</span>}
                              {item.snippet && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{item.snippet}</span>}
                            </span>
                            <CornerDownLeft size={15} className={`shrink-0 text-muted ${item.historyEntry ? "invisible sm:visible sm:group-hover:invisible sm:group-focus-within:invisible" : ""}`} aria-hidden="true" />
                          </button>
                          {item.historyEntry && (
                            <button
                              type="button"
                              aria-label={`Remove ${item.label} from recent items`}
                              onClick={() => {
                                removeFromHistory(item.historyEntry!);
                                setActiveIndex(0);
                                inputRef.current?.focus();
                              }}
                              className="absolute top-1/2 right-0 flex size-10 -translate-y-1/2 items-center justify-center text-muted hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {!activeSearching && items.length === 0 && !(isHybridActive && trimmedQuery.length < 2) && (
                <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                  <Search size={24} className="text-muted" aria-hidden="true" />
                  <p className="mt-3 text-sm font-semibold">No results found</p>
                  <p className="mt-1 text-xs text-muted">Try a document title, subject, module, or action.</p>
                </div>
              )}
            </div>
          </ErrorBoundary>
          <div className="hidden shrink-0 items-center justify-between border-t border-border px-4 py-1 text-xs text-muted sm:flex [&_kbd]:inline-flex [&_kbd]:h-5 [&_kbd]:items-center [&_kbd]:rounded-md [&_kbd]:border [&_kbd]:border-border [&_kbd]:bg-surface-hover [&_kbd]:px-1">
            <span className="flex items-center gap-1.5"><kbd><ArrowUp size={12} /><ArrowDown size={12} /></kbd> Navigate</span>
            <span className="flex items-center gap-1.5"><kbd><CornerDownLeft size={12} /></kbd> Select · <kbd>Esc</kbd> Close</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
