"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/app/lib/api/core";
import { updateDocumentStatus, getFlaggedDocuments, dismissDocumentFlags, bulkUpdateDocumentStatus } from "@/app/lib/api/moderation";
import { Inbox, Check, CheckCircle, Trash2, Eye, FileText, ArrowLeft, X, Flag, ShieldAlert, MessageSquareWarning, Search, Palette, Bot } from "lucide-react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { DocumentGridSkeleton, InlineSpinner } from "@/components/layout/SharedLayouts";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import SubjectCardDesigner from "@/components/subject/SubjectCardDesigner";
import AiContentPanel from "@/components/subject/AiContentPanel";
import { DocumentWithAnalytics, FlaggedDocument } from "@/app/lib/document-types";
import { documentHref } from "@/components/layout/utils";
import { useNotifications } from "@/app/context/NotificationsContext";

/** The three artifacts AiContentPanel curates, for the per-card coverage chips. */
const AI_KINDS = [
  { kind: 'summary', label: 'Summary' },
  { kind: 'flashcards', label: 'Cards' },
  { kind: 'quiz', label: 'Quiz' },
] as const;

const INBOX_TABS = ['pending', 'approved', 'flagged', 'design'] as const;
type InboxTab = (typeof INBOX_TABS)[number];

/** Per-tab header copy matching the flat Carbon & Vermilion workspace headers. */
const TAB_HERO: Record<InboxTab, { title: string; blurb: string }> = {
  pending: {
    title: 'Admin moderation hub',
    blurb: 'Audit crowdsourced materials before publishing them to the archive.',
  },
  approved: {
    title: 'AI study content',
    blurb: 'Add summaries, flashcards, and quizzes to published documents.',
  },
  flagged: {
    title: 'Flagged content',
    blurb: 'Review community-flagged resources for quality control.',
  },
  design: {
    title: 'Subject card design',
    blurb: 'Customize how each subject appears in the student grid.',
  },
};

function AdminInboxAuditingContent() {
  const [activeTab, setActiveTab] = useState<InboxTab>('pending');
  const tabScrollerRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [showTabRightFade, setShowTabRightFade] = useState(false);

  const updateTabScrollFade = useCallback(() => {
    const el = tabScrollerRef.current;
    if (!el) return;
    setShowTabRightFade(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    updateTabScrollFade();
    const el = tabScrollerRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateTabScrollFade) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateTabScrollFade);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateTabScrollFade);
    };
  }, [updateTabScrollFade]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      nextIndex = (index + 1) % INBOX_TABS.length;
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      nextIndex = (index - 1 + INBOX_TABS.length) % INBOX_TABS.length;
    } else if (e.key === 'Home') {
      e.preventDefault();
      nextIndex = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      nextIndex = INBOX_TABS.length - 1;
    }
    if (nextIndex !== index) {
      const nextTab = INBOX_TABS[nextIndex];
      setActiveTab(nextTab);
      if (nextTab === 'pending' || nextTab === 'approved') setPage(1);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  const [pendingDocs, setPendingDocs] = useState<DocumentWithAnalytics[]>([]);
  const [approvedDocs, setApprovedDocs] = useState<DocumentWithAnalytics[]>([]);
  /** Which AI artifacts are already live, per document id, for the coverage chips. */
  const [publishedKinds, setPublishedKinds] = useState<Record<number, string[]>>({});
  const [approvedTotalPages, setApprovedTotalPages] = useState(1);
  const [approvedTotalCount, setApprovedTotalCount] = useState(0);
  const [flaggedDocs, setFlaggedDocs] = useState<FlaggedDocument[]>([]);
  const [approvedDuplicateMatches, setApprovedDuplicateMatches] = useState<Record<number, DocumentWithAnalytics>>({});
  const [loading, setLoading] = useState(true);

  // F1 Pagination & Filtering
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  // What the admin is typing, and the debounced value the query actually runs on.
  const [subjectQuery, setSubjectQuery] = useState("");
  const [appliedSubjectQuery, setAppliedSubjectQuery] = useState("");
  const [pendingTotalCount, setPendingTotalCount] = useState(0);

  // F3 Bulk Actions
  const [selectedDocs, setSelectedDocs] = useState<Set<number>>(new Set());
  const [isBulkApproving, setIsBulkApproving] = useState(false);
  const [isBulkRejecting, setIsBulkRejecting] = useState(false);

  const [rejectingDocId, setRejectingDocId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [isRejecting, setIsRejecting] = useState(false);

  // New state for reviewing specific flags
  const [reviewingFlagsDoc, setReviewingFlagsDoc] = useState<FlaggedDocument | null>(null);
  const [isDismissing, setIsDismissing] = useState(false);

  const { setGlobalToast } = useNotifications();
  const setToast = (t: { open: boolean, message: string, type: string }) => {
    setGlobalToast({ open: t.open, title: t.type === 'error' ? 'Error' : 'Success', message: t.message, type: t.type });
  };

  const loadInbox = async () => {
    setLoading(true);

    // Fetch Pending Approvals
    let query = supabase
      .from('documents')
      .select('*', { count: 'exact' })
      .eq('status', 'pending')
      .order('created_at', { ascending: false });

    if (appliedSubjectQuery) {
      // Escape LIKE wildcards so a typed % or _ matches literally.
      const escaped = appliedSubjectQuery.replace(/[%_\\]/g, (c) => `\\${c}`);
      query = query.ilike('subject', `%${escaped}%`);
    }

    const pageSize = 20;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);

    const { data: pending, count } = await query;
    if (pending) {
      setPendingDocs(pending);

      const hashes = pending
        .map((doc) => doc.file_sha256)
        .filter((hash): hash is string => Boolean(hash));
      if (hashes.length > 0) {
        const { data: approved } = await supabase
          .from("documents")
          .select("*")
          .eq("status", "approved")
          .in("file_sha256", hashes);
        const approvedByHash = new Map(
          (approved || []).map((doc) => [doc.file_sha256, doc] as const)
        );
        const matches = pending.reduce<Record<number, DocumentWithAnalytics>>((result, doc) => {
          const approvedDocument = doc.file_sha256
            ? approvedByHash.get(doc.file_sha256)
            : undefined;
          if (approvedDocument) result[doc.id] = approvedDocument;
          return result;
        }, {});
        setApprovedDuplicateMatches(matches);
      } else {
        setApprovedDuplicateMatches({});
      }
    } else {
      setPendingDocs([]);
      setApprovedDuplicateMatches({});
    }
    if (count !== null) {
      setTotalPages(Math.ceil(count / pageSize));
      setPendingTotalCount(count);
    }

    // Fetch lightweight approved count on initial mount so the Approved tab shows its count before click.
    let approvedCountQuery = supabase
      .from('documents')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved');
    if (appliedSubjectQuery) {
      const escaped = appliedSubjectQuery.replace(/[%_\\]/g, (c) => `\\${c}`);
      approvedCountQuery = approvedCountQuery.ilike('subject', `%${escaped}%`);
    }
    const { count: approvedCount } = await approvedCountQuery;
    if (approvedCount !== null) {
      setApprovedTotalCount(approvedCount);
    }

    // Fetch Flagged Content
    const flagged = await getFlaggedDocuments();
    setFlaggedDocs(flagged);

    setLoading(false);
  };

  /**
   * The approved corpus, so AI study content can be curated *after* approval.
   * The pending tab drops a document the moment it is approved, and AiContentPanel
   * used to be mounted only there — which left no path to the bulk of the library.
   */
  const loadApproved = async () => {
    setLoading(true);

    let query = supabase
      .from('documents')
      .select('*', { count: 'exact' })
      .eq('status', 'approved')
      .order('created_at', { ascending: false });

    if (appliedSubjectQuery) {
      // Escape LIKE wildcards so a typed % or _ matches literally.
      const escaped = appliedSubjectQuery.replace(/[%_\\]/g, (c) => `\\${c}`);
      query = query.ilike('subject', `%${escaped}%`);
    }

    const pageSize = 20;
    const from = (page - 1) * pageSize;
    query = query.range(from, from + pageSize - 1);

    const { data: approved, count } = await query;
    setApprovedDocs(approved || []);
    if (count !== null) {
      setApprovedTotalPages(Math.ceil(count / pageSize));
      setApprovedTotalCount(count);
    }

    // One follow-up read for just this page's documents, so the admin can see
    // what is already live without opening every dialog. Only *published* rows
    // come back: the two SELECT policies hide drafts from the browser client,
    // which is why draft state stays behind AiContentPanel's service-role read.
    const ids = (approved || []).map((doc) => doc.id);
    if (ids.length > 0) {
      const { data: content } = await supabase
        .from('document_ai_content')
        .select('document_id, kind')
        .in('document_id', ids)
        .eq('status', 'published');

      setPublishedKinds(
        (content || []).reduce<Record<number, string[]>>((result, row) => {
          result[row.document_id] = [...(result[row.document_id] || []), row.kind];
          return result;
        }, {})
      );
    } else {
      setPublishedKinds({});
    }

    setLoading(false);
  };

  // Debounce typing so the inbox query runs on a settled search term, not per keystroke.
  useEffect(() => {
    const trimmed = subjectQuery.trim();
    if (trimmed === appliedSubjectQuery) return;
    const timer = setTimeout(() => {
      setAppliedSubjectQuery(trimmed);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [subjectQuery, appliedSubjectQuery]);

  useEffect(() => {
    loadInbox();
  }, [page, appliedSubjectQuery]);

  // The approved tab shares the search box and pager, so it reloads on the same
  // inputs — but only while it is the tab actually on screen.
  useEffect(() => {
    if (activeTab !== 'approved') return;
    loadApproved();
  }, [activeTab, page, appliedSubjectQuery]);

  useEffect(() => {
    const channel = supabase
      .channel('admin-inbox-changes')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'documents', filter: "status=eq.pending" },
        (payload) => {
          setToast({ open: true, message: "New document uploaded for review.", type: "success" });
          loadInbox();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const handleApprove = async (id: number) => {
    await updateDocumentStatus(id, 'approved');
    setPendingDocs(prev => prev.filter(d => d.id !== id));
    setPendingTotalCount(prev => Math.max(0, prev - 1));
    setApprovedTotalCount(prev => prev + 1);
  };

  const toggleDocSelection = (id: number) => {
    const next = new Set(selectedDocs);
    if (next.has(id)) {
      next.delete(id);
    } else {
      if (next.size >= 10) {
        setToast({ open: true, message: "You can only select up to 10 documents at a time.", type: "error" });
        return;
      }
      next.add(id);
    }
    setSelectedDocs(next);
  };

  const handleBulkApprove = async () => {
    if (selectedDocs.size === 0) return;
    setIsBulkApproving(true);
    try {
      const ids = Array.from(selectedDocs);
      await bulkUpdateDocumentStatus(ids, 'approved');
      setPendingDocs(prev => prev.filter(d => !selectedDocs.has(d.id)));
      setPendingTotalCount(prev => Math.max(0, prev - ids.length));
      setApprovedTotalCount(prev => prev + ids.length);
      setSelectedDocs(new Set());
      setToast({ open: true, message: `Successfully approved ${ids.length} documents.`, type: "success" });
    } catch (e) {
      setToast({ open: true, message: "Bulk approval failed.", type: "error" });
    } finally {
      setIsBulkApproving(false);
    }
  };

  const handleBulkReject = async () => {
    if (selectedDocs.size === 0) return;
    setIsBulkRejecting(true);
    try {
      const ids = Array.from(selectedDocs);
      await bulkUpdateDocumentStatus(ids, 'rejected', "Bulk rejected by admin");
      setPendingDocs(prev => prev.filter(d => !selectedDocs.has(d.id)));
      setPendingTotalCount(prev => Math.max(0, prev - ids.length));
      setSelectedDocs(new Set());
      setToast({ open: true, message: `Successfully rejected ${ids.length} documents.`, type: "success" });
    } catch (e) {
      setToast({ open: true, message: "Bulk rejection failed.", type: "error" });
    } finally {
      setIsBulkRejecting(false);
    }
  };

  const handleRejectClick = (id: number) => {
    setRejectingDocId(id);
    setRejectReason("");
  };

  const confirmReject = async () => {
    if (!rejectingDocId) return;
    setIsRejecting(true);

    try {
      await updateDocumentStatus(rejectingDocId, 'rejected', rejectReason);

      // Remove from UI depending on which tab we are on
      setPendingDocs(prev => {
        const isPending = prev.some(d => d.id === rejectingDocId);
        if (isPending) setPendingTotalCount(count => Math.max(0, count - 1));
        return prev.filter(d => d.id !== rejectingDocId);
      });
      setFlaggedDocs(prev => prev.filter(d => d.id !== rejectingDocId));

      setRejectingDocId(null);
      setReviewingFlagsDoc(null);
    } catch (error) {
      console.error("Rejection failed:", error);
      setToast({ open: true, message: "Failed to reject document. Please try again.", type: "error" });
    } finally {
      setIsRejecting(false);
      setRejectReason("");
    }
  };

  const handleDismissFlags = async (id: number) => {
    setIsDismissing(true);
    try {
      await dismissDocumentFlags(id);
      setFlaggedDocs(prev => prev.filter(d => d.id !== id));
      setReviewingFlagsDoc(null);
      setToast({ open: true, message: "Flags dismissed successfully.", type: "success" });
    } catch (error) {
      setToast({ open: true, message: "Failed to dismiss flags.", type: "error" });
    } finally {
      setIsDismissing(false);
    }
  };

  const hero = TAB_HERO[activeTab];
  // Pending and approved share the pager but count separately.
  const isPaged = activeTab === 'pending' || activeTab === 'approved';
  const visibleTotalPages = activeTab === 'approved' ? approvedTotalPages : totalPages;

  return (
    <div className="animate-fade-up mx-auto w-full max-w-6xl space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="motion-hover inline-flex items-center gap-2 text-xs font-medium text-muted hover:text-foreground">
          <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /> Back to subjects
        </Link>
        <div className="flex items-center gap-2">
          <Link href="/subject/admin/subjects" className="motion-hover inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground hover:bg-surface-hover">
            Manage content
          </Link>
          <Link href="/portal-admin/analytics" className="motion-hover inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground hover:bg-surface-hover">
            View analytics
          </Link>
        </div>
      </div>

      <header className="border-b border-border pb-5">
        <h1 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground sm:text-4xl">{hero.title}</h1>
        <p className="mt-1 text-sm text-muted sm:text-base">{hero.blurb}</p>
      </header>

      {/* TABS & FILTERS */}
      <div className="flex flex-col justify-between gap-3 border-b border-border pb-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="relative min-w-0 flex-1">
          <div
            ref={tabScrollerRef}
            onScroll={updateTabScrollFade}
            role="tablist"
            aria-label="Moderation hub sections"
            className="scrollbar-none flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            <button
              ref={(el) => { tabRefs.current[0] = el; }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'pending'}
              tabIndex={activeTab === 'pending' ? 0 : -1}
              onClick={() => { setActiveTab('pending'); setPage(1); }}
              onKeyDown={(e) => handleTabKeyDown(e, 0)}
              className={`motion-hover motion-active inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium sm:px-3.5 sm:text-sm ${activeTab === 'pending' ? 'bg-foreground text-background' : 'text-muted hover:bg-surface-hover hover:text-foreground'}`}
            >
              <Inbox size={14} strokeWidth={1.5} aria-hidden="true" className="hidden sm:inline" />
              <span>Pending</span>
              <span className="font-mono text-xs tabular-nums opacity-80">{pendingTotalCount}</span>
            </button>
            <button
              ref={(el) => { tabRefs.current[1] = el; }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'approved'}
              tabIndex={activeTab === 'approved' ? 0 : -1}
              onClick={() => { setActiveTab('approved'); setPage(1); }}
              onKeyDown={(e) => handleTabKeyDown(e, 1)}
              className={`motion-hover motion-active inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium sm:px-3.5 sm:text-sm ${activeTab === 'approved' ? 'bg-foreground text-background' : 'text-muted hover:bg-surface-hover hover:text-foreground'}`}
            >
              <Bot size={14} strokeWidth={1.5} aria-hidden="true" className="hidden sm:inline" />
              <span>Approved</span>
              <span className="font-mono text-xs tabular-nums opacity-80">{approvedTotalCount}</span>
            </button>
            <button
              ref={(el) => { tabRefs.current[2] = el; }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'flagged'}
              tabIndex={activeTab === 'flagged' ? 0 : -1}
              onClick={() => setActiveTab('flagged')}
              onKeyDown={(e) => handleTabKeyDown(e, 2)}
              className={`motion-hover motion-active inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium sm:px-3.5 sm:text-sm ${activeTab === 'flagged' ? 'bg-destructive text-destructive-foreground' : 'text-muted hover:bg-destructive/10 hover:text-destructive'}`}
            >
              <Flag size={14} strokeWidth={1.5} aria-hidden="true" className="hidden sm:inline" />
              <span>Flagged</span>
              <span className="font-mono text-xs tabular-nums opacity-80">{flaggedDocs.length}</span>
            </button>
            <button
              ref={(el) => { tabRefs.current[3] = el; }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'design'}
              tabIndex={activeTab === 'design' ? 0 : -1}
              onClick={() => setActiveTab('design')}
              onKeyDown={(e) => handleTabKeyDown(e, 3)}
              className={`motion-hover motion-active inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium sm:px-3.5 sm:text-sm ${activeTab === 'design' ? 'bg-foreground text-background' : 'text-muted hover:bg-surface-hover hover:text-foreground'}`}
            >
              <Palette size={14} strokeWidth={1.5} aria-hidden="true" className="hidden sm:inline" />
              <span>Cards</span>
            </button>
          </div>
          {showTabRightFade && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent"
            />
          )}
        </div>

        {isPaged && (
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" strokeWidth={1.5} />
            <input
              type="text"
              inputMode="search"
              aria-label={activeTab === 'approved' ? "Search approved documents by subject" : "Search pending audits by subject"}
              placeholder="Search subjects..."
              value={subjectQuery}
              onChange={(e) => setSubjectQuery(e.target.value)}
              className="w-full rounded-lg border border-border bg-surface py-2 pl-9 pr-9 text-sm text-foreground outline-none transition-colors placeholder:text-subtle focus:border-primary"
            />
            {subjectQuery && (
              <button
                type="button"
                onClick={() => setSubjectQuery("")}
                aria-label="Clear subject search"
                className="motion-hover absolute inset-y-0 right-2.5 flex items-center text-subtle hover:text-foreground"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            )}
          </div>
        )}
      </div>

      {activeTab === 'design' ? (
        <SubjectCardDesigner />
      ) : loading ? (
        <DocumentGridSkeleton count={6} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">

          {/* PENDING TAB RENDER */}
          {activeTab === 'pending' && pendingDocs.map(doc => {

            return (
              <article key={doc.id} className="flex flex-col rounded-xl border border-warning/25 bg-surface p-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${doc.title}`}
                      className="size-4 rounded border-border text-primary focus:ring-primary"
                      checked={selectedDocs.has(doc.id)}
                      onChange={() => toggleDocSelection(doc.id)}
                    />
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/10 text-warning">
                      <FileText size={16} strokeWidth={1.5} />
                    </div>
                  </div>
                  <span className="rounded-md bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">Pending</span>
                </div>
                <h3 className="mt-3 line-clamp-2 min-h-[2rem] text-base font-medium text-foreground">{doc.title}</h3>
                <p className="mt-1.5 text-xs text-muted">{doc.subject}{doc.module_id != null && ` · Module ${doc.module_id}`}</p>
                <div className="mt-2 flex flex-col gap-2">
                  {approvedDuplicateMatches[doc.id] && (
                    <div className="rounded-lg border border-border bg-surface-hover p-2 text-xs text-foreground">
                      <strong className="font-medium">Possible duplicate:</strong>{" "}
                      <Link
                        href={documentHref(approvedDuplicateMatches[doc.id])}
                        className="font-medium underline underline-offset-2 hover:opacity-80"
                      >
                        View approved original
                      </Link>
                    </div>
                  )}
                  {(doc.resubmission_count ?? 0) > 0 && (
                    <span className="inline-flex items-center self-start rounded-md bg-accent px-2 py-0.5 text-xs font-medium text-foreground tabular-nums">
                      Resubmission (attempt #{doc.resubmission_count ?? 0})
                    </span>
                  )}

                  {doc.rejection_reason && (
                    <div className="rounded-lg border border-border bg-surface-hover p-2 text-xs text-muted">
                      <strong className="font-medium text-foreground">Prior rejection note:</strong> &ldquo;{doc.rejection_reason}&rdquo;
                    </div>
                  )}
                </div>

                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
                  <a href={doc.file_url} target="_blank" rel="noopener noreferrer" className="motion-hover motion-active inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface-hover py-2 text-xs font-medium text-foreground hover:border-border-strong">
                    <Eye size={13} strokeWidth={1.5} /> View
                  </a>
                  <button onClick={() => handleApprove(doc.id)} className="motion-hover motion-active inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-success py-2 text-xs font-medium text-white hover:opacity-90">
                    <CheckCircle size={13} strokeWidth={1.5} /> Approve
                  </button>
                  <AiContentPanel documentId={doc.id} title={doc.title} />
                  <button
                    onClick={() => handleRejectClick(doc.id)}
                    aria-label={`Reject ${doc.title}`}
                    title="Reject document"
                    className="motion-hover motion-active ml-auto inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-destructive/30 text-destructive hover:bg-destructive/10 sm:size-8"
                  >
                    <Trash2 size={14} strokeWidth={1.5} />
                  </button>
                </div>
              </article>
            );
          })}

          {/* APPROVED TAB RENDER — curate AI study content after approval */}
          {activeTab === 'approved' && approvedDocs.map(doc => {
            const live = publishedKinds[doc.id] || [];
            const liveCount = AI_KINDS.filter(({ kind }) => live.includes(kind)).length;
            return (
              <article key={doc.id} className="flex flex-col rounded-xl border border-border bg-surface p-4">
                <div className="flex items-start justify-between">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-foreground">
                    <FileText size={16} strokeWidth={1.5} />
                  </div>
                  <span className="rounded-md bg-success/10 px-2 py-0.5 text-xs font-medium text-success">Approved</span>
                </div>
                <h3 className="mt-3 line-clamp-2 min-h-[2rem] text-base font-medium text-foreground">{doc.title}</h3>
                <p className="mt-1.5 text-xs text-muted">{doc.subject}{doc.module_id != null && ` · Module ${doc.module_id}`}</p>

                <div className="mt-3 mb-3 flex flex-wrap items-center gap-1.5">
                  {AI_KINDS.map(({ kind, label }) => {
                    const isPublished = live.includes(kind);
                    return (
                      <span
                        key={kind}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${isPublished
                          ? 'border-success/30 bg-success/10 font-medium text-success'
                          : 'border-dashed border-border bg-surface-hover text-subtle'
                          }`}
                      >
                        {isPublished ? (
                          <Check size={11} strokeWidth={2} aria-hidden="true" />
                        ) : (
                          <span className="size-1.5 rounded-full bg-subtle/50" aria-hidden="true" />
                        )}
                        {label}
                        <span className="sr-only">{isPublished ? ' published' : ' missing'}</span>
                      </span>
                    );
                  })}
                  <span className="ml-auto font-mono text-xs text-subtle tabular-nums">
                    {liveCount}/{AI_KINDS.length}
                  </span>
                </div>

                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
                  <Link href={documentHref(doc)} className="motion-hover motion-active inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface-hover py-2 text-xs font-medium text-foreground hover:border-border-strong">
                    <Eye size={13} strokeWidth={1.5} /> View
                  </Link>
                  <AiContentPanel documentId={doc.id} title={doc.title} />
                </div>
              </article>
            );
          })}

          {/* FLAGGED TAB RENDER */}
          {activeTab === 'flagged' && flaggedDocs.map(doc => (
            <article key={doc.id} className="flex flex-col rounded-xl border border-destructive/25 bg-surface p-4">
              <div className="flex items-start justify-between">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
                  <ShieldAlert size={16} strokeWidth={1.5} />
                </div>
                <span className="inline-flex items-center gap-1 rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive tabular-nums">
                  {doc.flags?.length || 0} {(doc.flags?.length || 0) === 1 ? 'flag' : 'flags'}
                </span>
              </div>
              <h3 className="mt-3 line-clamp-2 min-h-[2rem] text-base font-medium text-foreground">{doc.title}</h3>
              <p className="mt-1.5 text-xs text-muted">{doc.subject} · {doc.category}</p>

              <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
                <button onClick={() => setReviewingFlagsDoc(doc)} className="motion-hover motion-active inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-destructive/10 py-2 text-xs font-medium text-destructive hover:bg-destructive/20">
                  <MessageSquareWarning size={13} strokeWidth={1.5} /> Review flags
                </button>
                <AiContentPanel documentId={doc.id} title={doc.title} />
              </div>
            </article>
          ))}

          {/* EMPTY STATES */}
          {activeTab === 'pending' && pendingDocs.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-surface-hover/50 p-8 text-center">
              <h2 className="text-lg font-medium text-foreground">Approval queue is clear</h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">Every pending submission has been reviewed.</p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => { setActiveTab('approved'); setPage(1); }}
                  className="motion-hover motion-active inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                >
                  Review approved content
                </button>
                <Link href="/" className="motion-hover motion-active inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover">
                  Go to subjects
                </Link>
              </div>
            </div>
          )}
          {activeTab === 'approved' && approvedDocs.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-surface-hover/50 p-8 text-center">
              <h2 className="text-lg font-medium text-foreground">No approved documents match</h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">Clear the subject filter, or approve a submission from the Pending tab first.</p>
            </div>
          )}
          {activeTab === 'flagged' && flaggedDocs.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-surface-hover/50 p-8 text-center">
              <h2 className="text-lg font-medium text-foreground">Flag review is clear</h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">No community-flagged documents need attention right now.</p>
              <Link href="/recent-uploads" className="motion-hover motion-active mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
                <Eye size={15} strokeWidth={1.5} /> Browse recent uploads
              </Link>
            </div>
          )}
        </div>
      )}

      {/* PAGINATION */}
      {isPaged && visibleTotalPages > 1 && (
        <div className="mt-8 flex items-center justify-center gap-2">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page === 1}
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
          >
            Previous
          </button>
          <span className="font-mono text-xs text-muted tabular-nums">Page {page} of {visibleTotalPages}</span>
          <button
            onClick={() => setPage(p => Math.min(visibleTotalPages, p + 1))}
            disabled={page === visibleTotalPages}
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
          >
            Next
          </button>
        </div>
      )}

      {/* BULK ACTION BAR */}
      {activeTab === 'pending' && selectedDocs.size > 0 && (
        <div className="fixed bottom-20 left-1/2 z-40 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-2xl border border-border bg-surface/95 px-4 py-2.5 shadow-xl backdrop-blur-md sm:bottom-6 sm:gap-4 sm:px-5">
          <span className="shrink-0 font-mono text-xs font-medium text-foreground tabular-nums">{selectedDocs.size} selected</span>
          <button onClick={handleBulkApprove} disabled={isBulkApproving} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-success px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50">
            {isBulkApproving ? <InlineSpinner label="Approving" size={14} /> : <CheckCircle size={14} strokeWidth={1.5} />} Approve
          </button>
          <div className="h-5 w-px bg-border" aria-hidden="true" />
          <button onClick={handleBulkReject} disabled={isBulkRejecting} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-destructive/30 px-3 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50">
            {isBulkRejecting ? <InlineSpinner label="Rejecting" size={14} /> : <Trash2 size={14} strokeWidth={1.5} />} Reject
          </button>
        </div>
      )}

      {/* --- MODAL: REJECT DOCUMENT --- */}
      <Dialog.Root open={rejectingDocId !== null} onOpenChange={(open) => { if (!open) setRejectingDocId(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
          <Dialog.Content className="motion-modal fixed top-[50%] left-[50%] z-50 grid w-[calc(100%-2rem)] max-w-md translate-[-50%] gap-4 rounded-2xl border border-border bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-lg font-medium text-foreground">Reject document</Dialog.Title>
              <Dialog.Close asChild>
                <button aria-label="Close modal" className="motion-hover rounded-lg p-1 text-muted hover:text-foreground"><X size={18} strokeWidth={1.5} /></button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="text-sm text-muted">
              Provide a reason for rejecting this document. It will be hidden from users.
            </Dialog.Description>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason for rejection..."
              className="motion-focus h-28 w-full rounded-lg border border-border bg-background p-3 text-sm text-foreground outline-none focus:border-primary"
            />
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild><button className="motion-hover rounded-lg border border-border bg-surface-hover px-4 py-2 text-sm font-medium text-foreground">Cancel</button></Dialog.Close>
              <button onClick={confirmReject} disabled={isRejecting || !rejectReason.trim()} className="motion-hover motion-active inline-flex items-center gap-2 rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:opacity-90 disabled:opacity-50">
                {isRejecting ? <InlineSpinner label="Rejecting document" size={16} /> : <Trash2 className="size-4" strokeWidth={1.5} />} Confirm rejection
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* --- MODAL: REVIEW FLAGS --- */}
      <Dialog.Root open={reviewingFlagsDoc !== null} onOpenChange={(open) => { if (!open) setReviewingFlagsDoc(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
          <Dialog.Content className="motion-modal fixed top-[50%] left-[50%] z-50 flex max-h-[85vh] w-[calc(100%-2rem)] max-w-lg translate-[-50%] flex-col gap-4 rounded-2xl border border-border bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div className="min-w-0 pr-3">
                <Dialog.Title className="flex items-center gap-2 text-lg font-medium text-foreground">
                  <ShieldAlert size={18} strokeWidth={1.5} className="text-destructive" /> Review flags
                </Dialog.Title>
                <p className="mt-1 truncate text-xs text-muted">{reviewingFlagsDoc?.title}</p>
              </div>
              <Dialog.Close asChild>
                <button aria-label="Close modal" className="motion-hover shrink-0 rounded-lg p-1 text-muted hover:text-foreground"><X size={18} strokeWidth={1.5} /></button>
              </Dialog.Close>
            </div>

            <div className="custom-scrollbar space-y-3 overflow-y-auto py-2">
              {reviewingFlagsDoc?.flags?.map((flag: any, index: number) => (
                <div key={index} className="rounded-xl border border-destructive/20 bg-destructive/5 p-3">
                  <span className="mb-2 inline-block rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
                    {flag.reason.replace(/_/g, ' ')}
                  </span>
                  <p className="text-sm text-foreground">
                    {flag.description || <span className="text-muted italic">No additional details provided.</span>}
                  </p>
                  <p className="mt-2 text-right font-mono text-xs text-subtle tabular-nums">
                    {new Date(flag.created_at).toLocaleDateString()}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
              <a href={reviewingFlagsDoc?.file_url} target="_blank" rel="noopener noreferrer" className="motion-hover mr-auto rounded-lg border border-border bg-surface-hover px-3.5 py-2 text-xs font-medium text-foreground hover:border-border-strong">
                Open file
              </a>

              <button
                onClick={() => reviewingFlagsDoc && handleDismissFlags(reviewingFlagsDoc.id)}
                disabled={isDismissing}
                className="motion-hover rounded-lg border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                {isDismissing ? <InlineSpinner label="Dismissing flags" size={14} /> : "Dismiss flags"}
              </button>

              <button
                onClick={() => {
                  if (reviewingFlagsDoc) {
                    setRejectingDocId(reviewingFlagsDoc.id);
                    setRejectReason(`Removed due to community reports: ${reviewingFlagsDoc.flags?.[0]?.reason || 'violation'}`);
                  }
                }}
                className="motion-hover rounded-lg bg-destructive px-3.5 py-2 text-xs font-medium text-destructive-foreground hover:opacity-90"
              >
                Reject & remove
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

    </div>
  );
}

export default function AdminInboxAuditingRoute() {
  return (
    <ErrorBoundary
      title="Admin dashboard could not load"
      message="The moderation dashboard ran into a problem. Retry this section without losing access to the rest of the app."
    >
      <AdminInboxAuditingContent />
    </ErrorBoundary>
  );
}
