"use client";

import Link from "next/link";
import Image from "next/image";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Bookmark, MoreHorizontal, Trash2, FileText, NotebookPen, FileQuestion, ListChecks, ThumbsUp, BookOpen, type LucideIcon } from "lucide-react";
import { normalizeTitle } from "@/app/lib/subject-config";
import type { DocumentWithAnalytics } from "@/app/lib/document-types";
import { subjectSlug as generateSlug, documentPath } from "@/components/layout/utils";
import { DiscoveryTooltip } from "@/components/ui/DiscoveryTooltip";
import { getFileLabel } from "@/app/lib/file-types";

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  notes: NotebookPen,
  pyq: FileQuestion,
  tutorial_sheet: BookOpen,
  syllabus: ListChecks
};

const CATEGORY_LABELS: Record<string, string> = {
  notes: "Notes",
  pyq: "PYQ",
  tutorial_sheet: "Tutorial Sheet",
  syllabus: "Syllabus"
};

const getCategoryLabel = (category: string) =>
  CATEGORY_LABELS[category] || category.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

const getTimeAgo = (dateStr: string | null) => {
  if (!dateStr) return "recently";
  const days = Math.floor((new Date().getTime() - new Date(dateStr).getTime()) / (1000 * 3600 * 24));
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
};

export interface DocumentCardProps {
  doc: DocumentWithAnalytics;
  subjectSlug?: string;
  isBookmarked?: boolean;
  isUpvoted?: boolean;
  currentUpvoteCount?: number;
  isAdmin?: boolean;
  isSuggestion?: boolean;
  badgeText?: string;
  onDownload?: (e: React.MouseEvent, doc: DocumentWithAnalytics) => void;
  onToggleBookmark?: (id: number) => void;
  onToggleUpvote?: (id: number) => void;
  onDelete?: (id: number) => void;
  isDownloading?: boolean;
  showBookmarkTooltip?: boolean;
  showReadingProgress?: boolean;
}

export default function DocumentCard({
  doc,
  subjectSlug,
  isBookmarked = false,
  isUpvoted = false,
  currentUpvoteCount,
  isAdmin = false,
  isSuggestion = false,
  badgeText,
  onToggleBookmark,
  onToggleUpvote,
  onDelete,
  showBookmarkTooltip = false,
  showReadingProgress = false
}: DocumentCardProps) {

  const slug = subjectSlug || (doc.subject ? generateSlug(doc.subject) : "default");
  const analyticsObj = Array.isArray(doc.document_analytics) ? doc.document_analytics[0] : doc.document_analytics;
  const viewCount = analyticsObj?.view_count ?? doc.view_count ?? 0;
  const upvoteCount = currentUpvoteCount !== undefined ? currentUpvoteCount : (analyticsObj?.upvotes || 0);

  const Icon = CATEGORY_ICONS[doc.category] || FileText;
  const targetSubjectSlug = subjectSlug || slug;
  // Module-less documents (syllabus, non-module subjects) sit directly under the
  // subject; the rest keep their /module-<n>/ segment.
  const docHref = documentPath(targetSubjectSlug, doc);

  const metadataItems: string[] = [];
  if (doc.page_count && doc.page_count > 0) {
    metadataItems.push(`${doc.page_count} ${doc.page_count === 1 ? "page" : "pages"}`);
  } else {
    metadataItems.push(getFileLabel(doc.file_url));
  }
  if (doc.file_size && doc.file_size > 0) {
    metadataItems.push(`${doc.file_size.toFixed(1)} MB`);
  }
  metadataItems.push(`${viewCount} ${viewCount === 1 ? "view" : "views"}`);
  metadataItems.push(getTimeAgo(doc.created_at ?? null));

  const bookmarkButton = onToggleBookmark ? (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggleBookmark(doc.id);
      }}
      className={`motion-hover motion-active flex size-7 items-center justify-center rounded-md border ${isBookmarked
        ? "border-ribbon bg-ribbon text-ribbon-foreground"
        : "border-border bg-surface text-subtle hover:border-border-strong hover:text-foreground"
        }`}
      aria-label={isBookmarked ? "Remove bookmark" : "Bookmark resource"}
    >
      <Bookmark size={13} strokeWidth={1.5} className={isBookmarked ? "fill-current" : ""} />
    </button>
  ) : null;

  const adminOverflowMenu = isAdmin && onDelete ? (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`More actions for ${normalizeTitle(doc.title)}`}
          className="motion-hover motion-active flex size-7 items-center justify-center rounded-md border border-border bg-surface text-subtle hover:border-border-strong hover:text-foreground"
        >
          <MoreHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="motion-dropdown z-50 min-w-[160px] rounded-xl border border-border bg-surface p-1 shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none"
        >
          <DropdownMenu.Item
            onSelect={() => onDelete(doc.id)}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium text-destructive outline-none hover:bg-destructive/10 data-[highlighted]:bg-destructive/10"
          >
            <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
            <span>Delete document</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  ) : null;

  return (
    <article className="group motion-hover flex flex-col rounded-xl border border-border bg-surface p-4 shadow-[0_1px_2px_rgba(17,17,19,0.03)] hover:border-border-strong dark:shadow-none">

      {isSuggestion && badgeText && (
        <span className="mb-3 self-start rounded-md border border-border bg-surface-hover px-2 py-0.5 text-xs font-medium text-muted">
          {badgeText}
        </span>
      )}

      {/* Unobstructed thumbnail frame with consistent ratio and dark-mode attenuation */}
      <div className="relative mb-3 flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-hover">
        {doc.thumbnail_url ? (
          <Image
            src={doc.thumbnail_url}
            alt={`${doc.title} thumbnail`}
            fill
            sizes="(max-width: 768px) 100vw, 33vw"
            className="motion-hover size-full object-contain object-center opacity-95 group-hover:opacity-100 dark:brightness-[0.88] dark:contrast-[1.04]"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-subtle">
            <Icon size={26} strokeWidth={1.5} aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col">
        {/* Category badge, file type chip, bookmark, and separated admin overflow menu */}
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="rounded-md border border-border bg-surface-hover px-2 py-0.5 text-xs font-medium text-foreground">
              {getCategoryLabel(doc.category)}
            </span>
            <span className="shrink-0 rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-subtle">
              {getFileLabel(doc.file_url)}
            </span>
          </div>
          {(bookmarkButton || adminOverflowMenu) && (
            <div className="flex shrink-0 items-center gap-1">
              {showBookmarkTooltip && bookmarkButton ? (
                <DiscoveryTooltip featureKey="bookmark_button" text="Save this document for later" side="left" align="center">
                  {bookmarkButton}
                </DiscoveryTooltip>
              ) : (
                bookmarkButton
              )}
              {adminOverflowMenu}
            </div>
          )}
        </div>

        {/* Card Title */}
        <h3 className="line-clamp-2 min-w-0 text-xl leading-snug font-medium text-foreground">
          {normalizeTitle(doc.title)}
        </h3>

        <div className="mt-1 flex items-center gap-1.5">
          {doc.uploaded_by && doc.uploader_name ? (
            <Link
              href={`/contributor/${doc.uploaded_by}`}
              className="truncate text-sm text-muted hover:text-foreground hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {doc.uploader_name}
            </Link>
          ) : (
            <span className="truncate text-sm text-muted">
              {doc.uploader_name || "Anonymous"}
            </span>
          )}
        </div>

        {/* Metadata */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-xs text-subtle tabular-nums">
          {metadataItems.map((item, idx) => (
            <span key={`${item}-${idx}`} className="inline-flex items-center gap-1.5">
              {idx > 0 && <span aria-hidden="true">·</span>}
              <span>{item}</span>
            </span>
          ))}
        </div>
        {showReadingProgress && (doc.last_page ?? 0) > 1 && (doc.last_page ?? 0) < (doc.page_count ?? 0) && (
          <p className="mt-2 font-mono text-xs font-medium text-ribbon-text tabular-nums">Resume at page {doc.last_page}</p>
        )}
      </div>

      {/* Bottom action row */}
      <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
        <Link
          href={docHref}
          aria-label={`Open ${normalizeTitle(doc.title)}`}
          className="motion-hover motion-active inline-flex h-8 flex-1 items-center justify-center rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          Open
        </Link>

        {onToggleUpvote ? (
          <button
            type="button"
            onClick={() => onToggleUpvote(doc.id)}
            aria-label={`${isUpvoted ? "Remove upvote from" : "Upvote"} ${doc.title}, ${upvoteCount} upvote${upvoteCount !== 1 ? "s" : ""}`}
            aria-pressed={isUpvoted}
            className={`motion-hover motion-active flex h-8 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-xs font-medium tabular-nums ${isUpvoted ? "border-foreground bg-accent text-foreground" : "border-border text-muted hover:border-border-strong hover:text-foreground"}`}
          >
            <ThumbsUp size={13} strokeWidth={1.5} aria-hidden="true" className={isUpvoted ? "fill-current" : ""} />
            {upvoteCount}
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2 font-mono text-xs text-subtle tabular-nums" aria-label={`${upvoteCount} upvote${upvoteCount !== 1 ? "s" : ""}`}>
            <ThumbsUp size={13} strokeWidth={1.5} aria-hidden="true" />
            {upvoteCount}
          </span>
        )}
      </div>
    </article>
  );
}
