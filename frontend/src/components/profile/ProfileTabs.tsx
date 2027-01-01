"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Eye, Download, BookOpen, Clock, Sparkles, Upload, Trash2, Plus } from "lucide-react";
import Link from "next/link";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { getCategoryLabel } from "@/app/lib/subject-config";
import {
  trackDocumentStat,
  getTrendingDocuments
} from "@/app/lib/api/analytics";
import { triggerStreakUpdate, getSuggestedNextSteps, deleteUserAccount } from "@/app/lib/api/profile";
import { supabase } from "@/app/lib/api/core";
import { dispatchToast } from "@/app/lib/toast";
import ActivityHeatmap from "./ActivityHeatmap";
import AchievementsList from "./AchievementsList";
import ActivityTimeline from "./ActivityTimeline";
import UserDocumentCard from "./UserDocumentCard";
import RequestCard from "@/components/requests/RequestCard";
import { recordStudentDownload, requestUploadPrompt, requestUploadPromptFor, shouldShowContributionPrompt, dismissContributionPrompt } from "@/app/lib/student-prompts";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { DocumentWithAnalytics } from "@/app/lib/document-types";
import { buildDownloadHref } from "@/app/lib/file-types";
import { ensureDownloadAuth } from "@/app/lib/auth-prompts";
import { Tables } from "@/app/lib/database.types";
import { User } from "@supabase/supabase-js";
import { useLogStudySessionMutation } from "@/app/hooks/useStudyHistory";
import {
  useDeleteResourceRequestMutation,
  useMyRequestUpvotes,
  useMyResourceRequests,
  useResourceRequestStatusMutation,
  useToggleRequestUpvoteMutation,
} from "@/app/hooks/useResourceRequests";
import type { ResourceRequest } from "@/app/lib/api/requests";
import type { StudyActivityDay } from "@/app/lib/api/history";
import { useQueryClient } from "@tanstack/react-query";
import { documentHref } from "@/components/layout/utils";

interface ProfileTabsProps {
  user: User | null;
  history: DocumentWithAnalytics[];
  /** Per-day study activity; drives the heatmap. */
  studyActivity?: StudyActivityDay[];
  bookmarks: DocumentWithAnalytics[];
  uploads: DocumentWithAnalytics[];
  achievements: Tables<'user_achievements'>[];
}

export default function ProfileTabs({ user, history, studyActivity = [], bookmarks, uploads, achievements }: ProfileTabsProps) {
  const [activeTab, setActiveTab] = useState("overview");
  const [suggestions, setSuggestions] = useState<DocumentWithAnalytics[]>([]);
  const [showContributionPrompt, setShowContributionPrompt] = useState(false);
  const [requestToDelete, setRequestToDelete] = useState<ResourceRequest | null>(null);
  const [isDeleteAccountOpen, setIsDeleteAccountOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const downloadingRef = useRef<Set<number>>(new Set());
  const tabScrollerRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [showLeftTabFade, setShowLeftTabFade] = useState(false);
  const [showRightTabFade, setShowRightTabFade] = useState(false);
  const logStudySessionMutation = useLogStudySessionMutation();
  const queryClient = useQueryClient();

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "library", label: "My library" },
    { id: "contributions", label: "Contributions" },
    { id: "requests", label: "My requests" },
    { id: "achievements", label: "Achievements" },
    { id: "activity", label: "Activity" },
    { id: "settings", label: "Settings" }
  ];

  const updateTabFades = useCallback(() => {
    const el = tabScrollerRef.current;
    if (!el) return;
    setShowLeftTabFade(el.scrollLeft > 2);
    setShowRightTabFade(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    updateTabFades();
    const el = tabScrollerRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateTabFades) : null;
    ro?.observe(el);
    window.addEventListener("resize", updateTabFades);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateTabFades);
    };
  }, [updateTabFades]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      nextIndex = (index + 1) % tabs.length;
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (e.key === "Home") {
      e.preventDefault();
      nextIndex = 0;
    } else if (e.key === "End") {
      e.preventDefault();
      nextIndex = tabs.length - 1;
    }
    if (nextIndex !== index) {
      setActiveTab(tabs[nextIndex].id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  // Kept off the wire until the tab is opened, so /profile's existing load gate
  // is unaffected.
  const { data: myRequests = [], isLoading: loadingRequests } = useMyResourceRequests(
    user?.id,
    activeTab === "requests"
  );
  const { data: myRequestUpvotes = [] } = useMyRequestUpvotes(activeTab === "requests" ? user?.id : undefined);
  const toggleRequestUpvote = useToggleRequestUpvoteMutation();
  const setRequestStatus = useResourceRequestStatusMutation();
  const deleteRequest = useDeleteResourceRequestMutation();

  const handleDeleteRequest = (request: ResourceRequest) => {
    setRequestToDelete(request);
  };

  const confirmDeleteAccount = async () => {
    if (deleteConfirmText.trim() !== "DELETE") return;
    setIsDeletingAccount(true);
    try {
      await deleteUserAccount();
      await supabase.auth.signOut();
      dispatchToast("Account deleted", "Your account has been permanently deleted.", "success");
      window.location.href = "/";
    } catch {
      dispatchToast("Error", "Failed to delete account. Please try again.", "error");
      setIsDeletingAccount(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab');
      if (tab && tabs.some(t => t.id === tab)) {
        setActiveTab(tab);
        window.history.replaceState(null, '', '/profile');
      }
    }
  }, []);

  useEffect(() => {
    setShowContributionPrompt(shouldShowContributionPrompt(bookmarks.length));
  }, [bookmarks.length]);

  useEffect(() => {
    const fetchSuggestions = async () => {
      if (activeTab !== "overview") return;

      try {
        if (history.length > 0 && history.length < 5) {
          const lastDoc = history[0];
          const excludeIds = history.map((d: any) => d.id);
          const related = await getSuggestedNextSteps(lastDoc, excludeIds, 3);
          setSuggestions(related || []);
        } else if (history.length === 0) {
          const trending = await getTrendingDocuments();
          setSuggestions(trending ? trending.slice(0, 3) : []);
        } else {
          setSuggestions([]);
        }
      } catch (error) {
        console.error("Failed to load profile suggestions:", error);
      }
    };

    fetchSuggestions();
  }, [history, activeTab]);

  const handleViewDocument = async (docId: number) => {
    await trackDocumentStat(docId, 'view');
    if (user?.id) {
      await triggerStreakUpdate(user.id);
      logStudySessionMutation.mutate({ userId: user.id, documentId: docId });
    }
  };

  const handleDownload = async (e: React.MouseEvent, doc: any) => {
    e.preventDefault();

    if (!(await ensureDownloadAuth())) return;
    if (downloadingRef.current.has(doc.id)) return;
    downloadingRef.current.add(doc.id);

    try {
      await trackDocumentStat(doc.id, 'download');
      const downloadCount = recordStudentDownload();
      if (downloadCount >= 3) setShowContributionPrompt(shouldShowContributionPrompt(bookmarks.length));
      const link = document.createElement("a");
      link.href = buildDownloadHref(doc.file_url, doc.title);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setTimeout(() => {
        downloadingRef.current.delete(doc.id);
      }, 2000);
    }
  };

  return (
    <div>
      <div className="sticky top-16 z-30 -mx-4 mb-6 border-b border-border bg-background px-4 pt-2 sm:static sm:mx-0 sm:px-0 sm:pt-0">
        <div className="relative">
          <div
            ref={tabScrollerRef}
            onScroll={updateTabFades}
            role="tablist"
            aria-label="Profile sections"
            className="hide-scrollbar flex gap-1 overflow-x-auto pb-1.5"
          >
            {tabs.map((tab, index) => (
              <button
                key={tab.id}
                ref={(el) => { tabRefs.current[index] = el; }}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                tabIndex={activeTab === tab.id ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`motion-hover shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors sm:px-3.5 sm:text-sm ${activeTab === tab.id
                  ? "bg-accent text-foreground"
                  : "text-muted hover:bg-surface-hover hover:text-foreground"
                  }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {showLeftTabFade && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-background to-transparent"
            />
          )}
          {showRightTabFade && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-background to-transparent"
            />
          )}
        </div>
      </div>

      {activeTab === "overview" && (
        <div className="animate-fade-up">
          {(history.length > 0 || studyActivity.length > 0) && (
            <ErrorBoundary title="Activity chart could not load" message="The activity heatmap hit an unexpected problem.">
              <ActivityHeatmap history={history} activity={studyActivity} />
            </ErrorBoundary>
          )}

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-muted">Continue studying</h3>
              <Link href="/continue-studying" className="motion-hover text-xs font-medium text-foreground underline-offset-4 hover:underline">View all</Link>
            </div>

            {history.length > 0 ? history.slice(0, 3).map((item: any, idx: number) => (
              <div key={idx} className="flex items-center gap-4 rounded-xl border border-border bg-surface p-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-foreground">
                  <Clock size={18} strokeWidth={1.5} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                  <p className="truncate text-xs text-muted">{item.subject} · {getCategoryLabel(item.category)}</p>
                  {/* Same guard as DocumentCard: page 1 is not a position, and a
                      document read to its last page has nothing left to resume. */}
                  {(item.last_page ?? 0) > 1 && (item.last_page ?? 0) < (item.page_count ?? 0) && (
                    <p className="truncate font-mono text-xs font-medium text-foreground tabular-nums">
                      Page {item.last_page} of {item.page_count}
                    </p>
                  )}
                </div>
                <Link
                  href={documentHref(item)}
                  onClick={() => handleViewDocument(item.id)}
                  className="motion-hover motion-active flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  <Eye size={12} strokeWidth={1.5} /> Resume
                </Link>
              </div>
            )) : (
              <div className="rounded-xl border border-dashed border-border bg-surface-hover/50 py-8 text-center">
                <h3 className="text-base font-medium text-foreground">Start studying from your dashboard</h3>
                <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">Open a resource and your recent study activity will appear here.</p>
                <Link href="/recent-uploads" className="motion-hover motion-active mt-4 inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
                  Start studying
                </Link>
              </div>
            )}

            {showContributionPrompt && (
              <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-foreground">These resources helped you.</p>
                  <p className="mt-1 text-sm leading-6 text-muted">Consider uploading your own notes to help future students.</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button onClick={requestUploadPrompt} className="motion-hover motion-active inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
                    <Upload size={15} strokeWidth={1.5} /> Upload notes
                  </button>
                  <button
                    onClick={() => {
                      dismissContributionPrompt();
                      setShowContributionPrompt(false);
                    }}
                    className="motion-hover motion-active rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-surface-hover"
                  >
                    Later
                  </button>
                </div>
              </div>
            )}

            {suggestions.length > 0 && (
              <div className="mt-8 space-y-4 border-t border-border pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-medium text-warning">
                    <Sparkles size={14} strokeWidth={1.5} />
                    {history.length === 0 ? "Trending right now" : "Suggested next steps"}
                  </h3>
                </div>

                {suggestions.map((item: any, idx: number) => (
                  <div key={`sugg-${idx}`} className="motion-hover flex items-center gap-4 rounded-xl border border-warning/20 bg-warning/5 p-3 hover:border-warning">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning/10 text-warning">
                      <Sparkles size={18} strokeWidth={1.5} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                      <p className="truncate text-xs text-muted">{item.subject} · {getCategoryLabel(item.category)}</p>
                    </div>
                    <Link
                      href={documentHref(item)}
                      onClick={() => handleViewDocument(item.id)}
                      className="motion-hover motion-active flex shrink-0 items-center gap-1.5 rounded-lg bg-warning px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
                    >
                      <Eye size={12} strokeWidth={1.5} /> View
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "library" && (
        <div className="animate-fade-up space-y-4">
          {bookmarks.length > 0 ? bookmarks.map((item: any, idx: number) => (
            <div key={idx} className="flex items-center gap-4 rounded-xl border border-border bg-surface p-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning/10 text-warning"><BookOpen size={18} strokeWidth={1.5} /></div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                <p className="truncate text-xs text-muted">{item.subject}</p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Link
                  href={documentHref(item)}
                  onClick={() => handleViewDocument(item.id)}
                  className="motion-hover motion-active flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  <Eye size={12} strokeWidth={1.5} /> View
                </Link>
                <button
                  onClick={(e) => handleDownload(e, item)}
                  aria-label={`Download ${item.title}`}
                  className="motion-hover motion-active flex items-center gap-1.5 rounded-lg border border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-foreground hover:opacity-80"
                >
                  <Download size={12} strokeWidth={1.5} />
                </button>
              </div>
            </div>
          )) : (
            <div className="rounded-xl border border-dashed border-warning/30 bg-warning/5 p-8 text-center">
              <h3 className="text-base font-medium text-foreground">Build your study library</h3>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">Bookmark resources you want to revisit before exams.</p>
              <Link href="/recent-uploads" className="motion-hover motion-active mt-4 inline-flex rounded-lg bg-warning px-4 py-2 text-sm font-medium text-white hover:opacity-90">
                Bookmark resources
              </Link>
            </div>
          )}
        </div>
      )}

      {activeTab === "contributions" && (
        <div className="animate-fade-up space-y-4">
          <div className="mb-6 grid grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="mb-1 text-xs font-medium text-muted">Total uploads</div>
              <div className="text-3xl font-medium tracking-tight text-foreground tabular-nums">{uploads.length}</div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="mb-1 text-xs font-medium text-muted">Total impact</div>
              <div className="text-3xl font-medium tracking-tight text-success tabular-nums">
                {uploads.reduce((acc: number, u: any) => acc + (u.document_analytics?.download_count || 0), 0)} DLs
              </div>
            </div>
          </div>

          <h3 className="text-sm font-medium text-muted">Upload history</h3>
          {uploads.length > 0 ? uploads.map((item: any, idx: number) => (
            <UserDocumentCard
              key={idx}
              item={item}
              onRefresh={() => queryClient.invalidateQueries()}
            />
          )) : (
            <div className="rounded-xl border border-dashed border-success/30 bg-success/5 p-8 text-center">
              <h3 className="text-base font-medium text-foreground">Share the notes you wish you had earlier</h3>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">Upload notes, PYQs, or syllabus PDFs so the next student has a better starting point.</p>
              <button onClick={requestUploadPrompt} className="motion-hover motion-active mt-4 inline-flex items-center gap-2 rounded-lg bg-success px-4 py-2 text-sm font-medium text-white hover:opacity-90">
                <Upload size={15} strokeWidth={1.5} /> Upload notes
              </button>
            </div>
          )}
        </div>
      )}

      {activeTab === "requests" && (
        <div className="animate-fade-up space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-muted">My requests</h3>
            <Link href="/requests" className="motion-hover text-xs font-medium text-foreground underline-offset-4 hover:underline">
              Browse board
            </Link>
          </div>

          {loadingRequests ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface-hover/50 py-8 text-center text-sm font-bold text-muted">
              Loading your requests...
            </div>
          ) : myRequests.length > 0 ? (
            myRequests.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                isUpvoted={myRequestUpvotes.includes(request.id)}
                isOwner
                onToggleUpvote={(target) =>
                  user?.id &&
                  toggleRequestUpvote.mutate({
                    requestId: target.id,
                    userId: user.id,
                    isAdding: !myRequestUpvotes.includes(target.id),
                  })
                }
                onFulfil={(target) =>
                  requestUploadPromptFor({
                    subject: target.subject,
                    moduleId: target.module_id,
                    category: target.category,
                    title: target.title,
                    fulfilsRequestId: target.id,
                    requestTitle: target.title,
                  })
                }
                onSetStatus={(target, status) =>
                  setRequestStatus.mutate({ requestId: target.id, status })
                }
                onDelete={handleDeleteRequest}
              />
            ))
          ) : (
            <div className="rounded-2xl border border-dashed border-primary/30 bg-primary/5 p-8 text-center">
              <h3 className="text-base font-medium text-foreground">Ask for what is missing</h3>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 font-medium text-muted">
                Post the notes, PYQs, or tutorials you cannot find. Other students upvote them, and contributors
                use the board to decide what to upload next.
              </p>
              <Link
                href="/requests"
                className="motion-hover motion-active mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground hover:opacity-90"
              >
                <Plus size={15} /> Request a Resource
              </Link>
            </div>
          )}
        </div>
      )}

      {activeTab === "achievements" && (
        <div className="animate-fade-up">
          <ErrorBoundary title="Achievements could not load" message="The achievements list hit an unexpected problem.">
            <AchievementsList achievements={achievements} />
          </ErrorBoundary>
        </div>
      )}

      {activeTab === "activity" && (
        <div className="animate-fade-up">
          <ErrorBoundary title="Timeline could not load" message="The activity timeline hit an unexpected problem.">
            <ActivityTimeline history={history} bookmarks={bookmarks} uploads={uploads} />
          </ErrorBoundary>
        </div>
      )}

      {activeTab === "settings" && (
        <div className="animate-fade-up space-y-6">
          <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-6">
            <div className="flex items-start gap-4">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                <Trash2 size={22} strokeWidth={1.5} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-medium text-foreground">Danger zone</h3>
                <p className="mt-1 text-sm leading-6 text-muted">
                  Permanently delete your account and all associated data. This action cannot be undone.
                </p>

                <button
                  type="button"
                  onClick={() => {
                    setDeleteConfirmText("");
                    setIsDeleteAccountOpen(true);
                  }}
                  className="motion-hover motion-active mt-4 inline-flex items-center gap-2 rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:opacity-90"
                >
                  <Trash2 size={15} strokeWidth={1.5} /> Delete my account
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <AlertDialog.Root open={requestToDelete !== null} onOpenChange={(open) => { if (!open) setRequestToDelete(null); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
          <AlertDialog.Content className="motion-modal fixed top-[50%] left-[50%] z-50 grid w-[calc(100%-2rem)] max-w-md translate-[-50%] gap-4 rounded-2xl border border-border bg-surface p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-medium text-foreground">Delete request</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted">
              Delete the request &ldquo;{requestToDelete?.title}&rdquo;? This cannot be undone.
            </AlertDialog.Description>
            <div className="mt-2 flex justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <button className="motion-hover motion-active rounded-lg border border-border bg-surface-hover px-4 py-2 text-sm font-medium text-foreground">Cancel</button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button
                  onClick={() => {
                    if (requestToDelete) deleteRequest.mutate(requestToDelete.id);
                    setRequestToDelete(null);
                  }}
                  className="motion-hover motion-active rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:opacity-90"
                >
                  Delete request
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>

      <AlertDialog.Root open={isDeleteAccountOpen} onOpenChange={(open) => { if (!open && !isDeletingAccount) setIsDeleteAccountOpen(false); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
          <AlertDialog.Content className="motion-modal fixed top-[50%] left-[50%] z-50 grid w-[calc(100%-2rem)] max-w-md translate-[-50%] gap-4 rounded-2xl border border-border bg-surface p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-medium text-foreground">Delete account permanently</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted">
              This will permanently remove your account and associated data. Type <strong className="font-mono text-foreground">DELETE</strong> to confirm.
            </AlertDialog.Description>
            <input
              type="text"
              aria-label="Type DELETE to confirm account deletion"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              className="motion-focus w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-foreground outline-none focus:border-destructive"
            />
            <div className="mt-2 flex justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <button disabled={isDeletingAccount} className="motion-hover motion-active rounded-lg border border-border bg-surface-hover px-4 py-2 text-sm font-medium text-foreground disabled:opacity-50">
                  Cancel
                </button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button
                  disabled={deleteConfirmText.trim() !== "DELETE" || isDeletingAccount}
                  onClick={(e) => {
                    e.preventDefault();
                    void confirmDeleteAccount();
                  }}
                  className="motion-hover motion-active rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {isDeletingAccount ? "Deleting..." : "Delete account"}
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
