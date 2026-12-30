"use client";

import { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import Fuse from "fuse.js";
import {
  Search, Clock, Bookmark, Upload, User, FileText, Command, X, ArrowRight, CornerDownLeft, FolderOpen, Sparkles
} from "lucide-react";
import { useSubjects } from "@/app/hooks/useSubjects";
import { useSearchHistory } from "@/app/hooks/useSearchHistory";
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

export const CommandPalette = ({ open, onOpenChange, isMac }: { open: boolean; onOpenChange: (open: boolean) => void; isMac: boolean }) => {
  const { searchQuery, setSearchQuery, searchMode, setSearchMode, globalSearchResults, isSearching } = useSidebar();
  const { isAdmin, isStudent, openAuthPrompt } = useAuth();
  const aiAccount = useAiAccount();
  const previousAccount = useRef<string | undefined>(undefined);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hybridAvailable, setHybridAvailable] = useState(false);
  const [hybridResults, setHybridResults] = useState<HybridSearchItem[]>([]);
  const [hybridMode, setHybridMode] = useState<SearchMatchMode>("keyword");
  const [hybridNotice, setHybridNotice] = useState<string | null>(null);
  const [isHybridSearching, setIsHybridSearching] = useState(false);
  const { data: subjects = [] } = useSubjects();
  const { history, addToHistory, removeFromHistory, clearHistory } = useSearchHistory();
  const isSignedIn = isAdmin || isStudent;
  const trimmedQuery = searchQuery.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const isHybridActive = searchMode === "hybrid" && hybridAvailable && isSignedIn && !!aiAccount?.id;
  const activeSearching = isHybridActive ? isHybridSearching : isSearching;

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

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

    const timer = setTimeout(async () => {
      setIsHybridSearching(true);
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
    onOpenChange(false);
    setActiveIndex(0);
  }, [onOpenChange]);

  const navigateTo = useCallback((href: string) => {
    addToHistory(searchQuery);
    closePalette();
    setSearchQuery("");
    router.push(href);
  }, [addToHistory, closePalette, searchQuery, setSearchQuery, router]);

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
      id: "quick-profile",
      label: "Profile",
      description: isSignedIn ? "Open your profile" : "Sign in to manage your profile",
      section: "Quick Actions",
      icon: <User size={16} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />,
      action: () => isSignedIn ? navigateTo("/profile") : (closePalette(), openAuthPrompt("profile")),
    },
  ], [closePalette, openAuthPrompt, isSignedIn, navigateTo]);

  const allSubjectItems = useMemo<CommandItem[]>(() => subjects.flatMap((subjectObj) => {
    const subject = subjectObj.name;
    const slug = subjectSlug(subject);
    const base: CommandItem = {
      id: `subject-${slug}`,
      label: subject,
      description: "Open subject overview",
      section: "Subjects & Modules",
      icon: <FolderOpen size={16} className="text-primary" aria-hidden="true" />,
      action: () => navigateTo(`/subject/${slug}`),
    };
    const modules: CommandItem[] = subjectObj.is_non_module ? [] : [1, 2, 3, 4, 5].map((module) => ({
      id: `subject-${slug}-module-${module}`,
      label: `${subject} - Module ${module}`,
      description: "Open module resources",
      section: "Subjects & Modules",
      icon: <FileText size={16} className="text-muted" aria-hidden="true" />,
      action: () => navigateTo(`/subject/${slug}/module-${module}`),
    }));
    return [base, ...modules];
  }), [navigateTo, subjects]);

  const subjectItems = useMemo<CommandItem[]>(() => {
    if (!normalizedQuery) return [];
    const fuse = new Fuse(allSubjectItems, { keys: ["label", "description"], threshold: 0.4 });
    return fuse.search(normalizedQuery).map(result => result.item).slice(0, 8);
  }, [allSubjectItems, normalizedQuery]);

  const documentItems = useMemo<CommandItem[]>(() => {
    if (isHybridActive) {
      return hybridResults.map((doc) => ({
        id: `doc-${doc.document_id}`,
        label: doc.title,
        description: `${doc.subject || "Unknown"} • Module ${doc.module_id ?? "N/A"} • ${doc.category}`,
        snippet: doc.snippet === doc.title ? undefined : doc.snippet || undefined,
        badge: MATCH_LABELS[doc.match_type],
        pageNumber: doc.page_number ?? null,
        section: "Documents",
        icon: <FileText size={16} className="text-primary" aria-hidden="true" />,
        action: () => navigateTo(documentHref({
          id: doc.document_id,
          title: doc.title,
          subject: doc.subject,
          module_id: doc.module_id,
          category: doc.category,
          slug: doc.slug,
        })),
      }));
    }
    return globalSearchResults.map((doc) => ({
      id: `doc-${doc.id}`,
      label: doc.title,
      description: `${doc.subject} • Module ${doc.module_id || "N/A"} • ${doc.category}`,
      section: "Documents",
      icon: <FileText size={16} className="text-primary" aria-hidden="true" />,
      action: () => navigateTo(documentHref(doc)),
    }));
  }, [globalSearchResults, hybridResults, isHybridActive, navigateTo]);

  const recentItems = useMemo<CommandItem[]>(() => history
    .filter((item) => !normalizedQuery || item.toLowerCase().includes(normalizedQuery))
    .map((item) => ({
      id: `recent-${item}`,
      label: item,
      description: "Search again",
      section: "Recent",
      icon: <Clock size={16} className="text-muted" aria-hidden="true" />,
      historyEntry: item,
      action: () => {
        setSearchQuery(item);
        addToHistory(item);
        setActiveIndex(0);
        inputRef.current?.focus();
      },
    })), [addToHistory, history, normalizedQuery, setSearchQuery]);

  const visibleQuickActions = useMemo<CommandItem[]>(() => {
    if (!normalizedQuery) return quickActions;
    const fuse = new Fuse(quickActions, { keys: ["label", "description"], threshold: 0.4 });
    return fuse.search(normalizedQuery).map(result => result.item);
  }, [quickActions, normalizedQuery]);

  const items = [
    ...(normalizedQuery ? documentItems : []),
    ...subjectItems,
    ...(!normalizedQuery ? recentItems : recentItems.slice(0, 3)),
    ...visibleQuickActions,
  ];

  const groupedItems = items.reduce<Record<string, CommandItem[]>>((groups, item) => {
    groups[item.section] = [...(groups[item.section] || []), item];
    return groups;
  }, {});
  const selectedIndex = Math.min(activeIndex, Math.max(items.length - 1, 0));

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => items.length ? (index + 1) % items.length : 0);
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => items.length ? (index - 1 + items.length) % items.length : 0);
    }
    if (event.key === "Enter" && items[selectedIndex]) {
      event.preventDefault();
      items[selectedIndex].action();
    }
  };

  let renderedIndex = 0;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="motion-modal data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-[100] bg-black/45 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby="command-palette-description"
          className="motion-modal data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-top-4 data-[state=open]:slide-in-from-top-4 fixed top-20 left-[50%] z-[100] w-[calc(100vw-1.5rem)] max-w-2xl translate-x-[-50%] overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_8px_24px_rgba(17,17,19,0.12)] sm:top-[14vh]"
        >
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <p id="command-palette-description" className="sr-only">
            Search documents, navigate subjects and modules, reopen recent searches, or run quick actions.
          </p>
          <ErrorBoundary
            title="Search could not load"
            message="The search palette hit an unexpected problem. Close it and try again when you are ready."
            className="m-4"
          >
            <div className="flex items-center gap-3 border-b border-border px-4 py-3">
              <Command size={18} className="hidden text-muted sm:block" aria-hidden="true" />
              <Search size={18} className="text-muted sm:hidden" aria-hidden="true" />
              <input
                ref={inputRef}
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
                role="combobox"
                aria-expanded="true"
                aria-controls="command-palette-results"
                aria-activedescendant={items[selectedIndex]?.id}
                placeholder="Search"
                className="h-10 min-w-0 flex-1 bg-transparent text-lg font-medium text-foreground outline-none placeholder:text-subtle"
              />
              {hybridAvailable && (
                <button
                  type="button"
                  aria-pressed={searchMode === "hybrid"}
                  onClick={toggleSemanticMode}
                  className={`motion-hover motion-active inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold ${searchMode === "hybrid" ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted hover:bg-surface-hover hover:text-foreground"}`}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>Semantic</span>
                </button>
              )}
              <kbd className="hidden rounded-lg border border-border bg-background px-2 py-1 font-mono text-xs font-bold text-muted sm:inline-flex">
                {isMac ? "⌘K" : "Ctrl K"}
              </kbd>
              <Dialog.Close asChild>
                <button type="button" aria-label="Close command palette" className="motion-hover motion-active rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground">
                  <X size={18} />
                </button>
              </Dialog.Close>
            </div>

            <div id="command-palette-results" role="listbox" className="max-h-[68vh] overflow-y-auto p-2">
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
              {!activeSearching && normalizedQuery && documentItems.length === 0 && !(isHybridActive && trimmedQuery.length < 2) && (
                <div className="p-3 text-xs font-semibold text-muted">No documents found. Try a subject, module, or quick action.</div>
              )}

              {Object.entries(groupedItems).map(([section, sectionItems]) => (
                <div key={section} className="py-1">
                  <div className="flex items-center justify-between px-3 py-2">
                    <p className="text-xs font-medium text-subtle">{section}</p>
                    {section === "Recent" && (
                      <button
                        type="button"
                        onClick={() => {
                          clearHistory();
                          setActiveIndex(0);
                          inputRef.current?.focus();
                        }}
                        className="text-xs font-semibold text-muted transition-colors duration-150 hover:text-primary"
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
                            aria-selected={isActive}
                            onMouseEnter={() => setActiveIndex(itemIndex)}
                            onClick={item.action}
                            className={`motion-hover flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left ${item.historyEntry ? "pr-10" : ""} ${isActive ? "bg-accent text-foreground" : "text-foreground hover:bg-surface-hover"}`}
                          >
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background">{item.icon}</span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2">
                                <span className="truncate text-sm font-bold">{item.label}</span>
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
                              {item.description && <span className="block truncate text-xs font-semibold text-muted">{item.description}</span>}
                              {item.snippet && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{item.snippet}</span>}
                            </span>
                            {!item.historyEntry && <CornerDownLeft size={14} className={`shrink-0 ${isActive ? "text-primary" : "text-muted"}`} aria-hidden="true" />}
                          </button>
                          {item.historyEntry && (
                            <button
                              type="button"
                              aria-label={`Remove ${item.label} from recent searches`}
                              onClick={() => {
                                removeFromHistory(item.historyEntry!);
                                setActiveIndex(0);
                                inputRef.current?.focus();
                              }}
                              className="absolute top-1/2 right-3 -translate-y-1/2 p-1 text-muted opacity-0 transition-[color,opacity] duration-150 group-hover:opacity-100 hover:text-primary focus-visible:opacity-100"
                            >
                              <X size={12} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {!activeSearching && items.length === 0 && (
                <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                  <Search size={24} className="text-muted" aria-hidden="true" />
                  <p className="mt-3 text-sm font-bold text-foreground">No commands found</p>
                  <p className="mt-1 text-xs font-semibold text-muted">Try a document title, subject name, module, or action.</p>
                </div>
              )}
            </div>
          </ErrorBoundary>

          <div className="hidden items-center justify-between border-t border-border px-4 py-2 text-xs font-semibold text-muted sm:flex">
            <span className="flex items-center gap-2"><ArrowRight size={13} /> Use arrow keys to move</span>
            <span>Enter to open • Esc to close</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
