"use client";

import { useEffect, useState, useRef, useMemo } from "react";
import { trackDocumentStat } from "../lib/api/analytics";
import { searchDocuments } from "../lib/api/documents";
import { supabase } from "../lib/api/core";
import { Upload, Eye, Download, FileText, NotebookPen, FileQuestion, ListChecks, Bookmark, BookOpen } from "lucide-react";
import Link from "next/link";
import { getUploadPromptCopy, recordStudentDownload, requestUploadPrompt, shouldShowContributionPrompt, dismissContributionPrompt } from "../lib/student-prompts";
import { ensureDownloadAuth, requestAuthPrompt } from "../lib/auth-prompts";
import { manageOfflineFile } from "../lib/offline-manager";
import { buildDownloadHref } from "@/app/lib/file-types";
import { DocumentGridSkeleton, InlineSpinner } from "@/components/layout/SharedLayouts";
import DocumentCard from "@/components/ui/DocumentCard";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { DocumentWithAnalytics } from "@/app/lib/document-types";
import { useBookmarks, useToggleBookmarkMutation } from "@/app/hooks/useBookmarks";

const CATEGORY_ICONS: Record<string, any> = { notes: NotebookPen, pyq: FileQuestion, tutorial_sheet: BookOpen, syllabus: ListChecks };

function RecentUploadsContent() {
  const [documents, setDocuments] = useState<DocumentWithAnalytics[]>([]);
  const [loading, setLoading] = useState(true);
  const [showContributionPrompt, setShowContributionPrompt] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [downloadingIds, setDownloadingIds] = useState<number[]>([]);

  const downloadingRef = useRef<Set<number>>(new Set());

  const { data: bookmarkedDocs } = useBookmarks(userId || undefined);
  const bookmarks = useMemo(() => bookmarkedDocs?.map((d: any) => d.id) || [], [bookmarkedDocs]);
  const toggleBookmarkMutation = useToggleBookmarkMutation();

  useEffect(() => {
    const fetchRecent = async () => {
      setLoading(true);

      const { data: sess } = await supabase.auth.getSession();
      setUserId(sess?.session?.user?.id || null);

      const response = await searchDocuments({ limit: 24, sortBy: "created_at", sortOrder: "desc" });
      setDocuments(response.data);
      setLoading(false);
    };
    fetchRecent();
  }, []);

  useEffect(() => {
    setShowContributionPrompt(shouldShowContributionPrompt(bookmarks.length));
  }, [bookmarks.length]);

  const toggleBookmark = async (doc: any) => {
    if (!userId) {
      requestAuthPrompt("bookmark");
      return;
    }

    const isBookmarked = bookmarks.includes(doc.id);

    if (isBookmarked) {
      if (doc.file_url) manageOfflineFile(doc.file_url, "REMOVE_PDF").catch(console.error);
    } else {
      if (doc.file_url) manageOfflineFile(doc.file_url, "CACHE_PDF").catch(console.error);
    }

    toggleBookmarkMutation.mutate({ userId, documentId: doc.id, isAdding: !isBookmarked, doc });
  };

  const handleDownload = async (e: React.MouseEvent, doc: any) => {
    e.preventDefault();

    if (!(await ensureDownloadAuth())) return;
    if (downloadingRef.current.has(doc.id)) return;
    downloadingRef.current.add(doc.id);
    setDownloadingIds((prev) => [...prev, doc.id]);

    try {
      await trackDocumentStat(doc.id, "download");
      const downloadCount = recordStudentDownload();
      if (downloadCount >= 3) setShowContributionPrompt(shouldShowContributionPrompt(0));
      const link = document.createElement("a");
      link.href = buildDownloadHref(doc.file_url, doc.title);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setTimeout(() => {
        downloadingRef.current.delete(doc.id);
        setDownloadingIds((prev) => prev.filter((id) => id !== doc.id));
      }, 2000);
    }
  };

  return (
    <div className="animate-fade-up mx-auto w-full max-w-6xl space-y-6">
      <header className="border-b border-border pb-5">
        <h1 className="font-display text-4xl font-normal tracking-[-0.02em] text-foreground">Recent uploads</h1>
        <p className="mt-1 text-base text-muted">Newest approved files across all subjects</p>
      </header>

      {showContributionPrompt && (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">Share notes that helped you</p>
            <p className="mt-0.5 text-sm text-muted">Upload material for subjects your classmates need.</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button onClick={requestUploadPrompt} className="motion-hover motion-active rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              Upload notes
            </button>
            <button
              onClick={() => {
                dismissContributionPrompt();
                setShowContributionPrompt(false);
              }}
              className="motion-hover motion-active rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-surface-hover hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="grid w-full gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {loading ? (
          <div className="col-span-full"><DocumentGridSkeleton count={6} /></div>
        ) : documents.length === 0 ? (
          <div className="col-span-full rounded-xl border border-dashed border-border bg-surface p-8 text-center">
            <h2 className="text-lg font-medium text-foreground">{getUploadPromptCopy(0).title}</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">{getUploadPromptCopy(0).message}</p>
            <button onClick={requestUploadPrompt} className="motion-hover motion-active mt-4 inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              Upload notes
            </button>
          </div>
        ) : (
          documents.map((doc) => (
            <DocumentCard
              key={doc.id}
              doc={doc}
              isBookmarked={bookmarks.includes(doc.id)}
              onDownload={handleDownload}
              onToggleBookmark={() => toggleBookmark(doc)}
              isDownloading={downloadingIds.includes(doc.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}

export default function RecentUploadsPage() {
  return (
    <ErrorBoundary
      title="Uploads could not load"
      message="The recent uploads section hit an unexpected problem. Retry it or continue using the rest of the portal."
    >
      <RecentUploadsContent />
    </ErrorBoundary>
  );
}
