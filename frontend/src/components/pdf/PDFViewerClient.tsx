"use client";

import { useEffect, useState, useRef, useCallback, type FormEvent, type ReactNode } from "react";
import {
  Loader2, ChevronLeft, ChevronRight,
  Share2, Link as LinkIcon, Check, Maximize, Minimize, Search, X,
  ThumbsUp, Flag, BookOpen, Keyboard,
  Download, File as FileIcon, FileText, FileSpreadsheet, Presentation,
  ChevronDown, Minus, Plus, Moon, Sun, MoreHorizontal
} from "lucide-react";
import NextImage from "next/image";
import { supabase } from "@/app/lib/api/core";
import { trackDocumentStat, toggleUpvote, getUserUpvotes } from "@/app/lib/api/analytics";
import { triggerStreakUpdate } from "@/app/lib/api/profile";
import { useLogStudySessionMutation, useUpdateReadingProgressMutation } from "@/app/hooks/useStudyHistory";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Document, Page, pdfjs } from 'react-pdf';
import { useVirtualizer } from '@tanstack/react-virtual';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import { InlineSpinner, SkeletonBlock } from "@/components/layout/SharedLayouts";
import { dispatchToast as showToast } from "@/app/lib/toast";
import { buildDownloadFilename, buildDownloadHref, buildViewInNewTabHref, getExtension, getFileKind, getFileLabel } from "@/app/lib/file-types";
import { ensureDownloadAuth } from "@/app/lib/auth-prompts";
import { usePdfTextSearch } from "./usePdfTextSearch";

// Configure PDF.js worker
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

const TOOLBAR_BUTTON_BASE = "motion-hover motion-active size-8 shrink-0 items-center justify-center rounded-lg text-muted outline-none hover:bg-surface-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-35 data-[state=open]:bg-surface-hover data-[state=open]:text-foreground";
const TOOLBAR_BUTTON = `inline-flex ${TOOLBAR_BUTTON_BASE}`;
const HUD_MENU_ITEM = "flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm text-zinc-100 outline-none data-[highlighted]:bg-white/10";
const HUD_MENU = "z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-xl border border-white/10 bg-zinc-900 p-1 shadow-xl";
const HUD_BUTTON = "motion-hover motion-active inline-flex size-8 shrink-0 items-center justify-center rounded-md text-zinc-300 outline-none hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-35 data-[state=open]:bg-white/10 data-[state=open]:text-white focus-visible:ring-white focus-visible:ring-offset-zinc-900";

function ToolTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip.Root delayDuration={350}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content sideOffset={7} className="z-[120] rounded-md bg-zinc-950 px-2 py-1.5 text-xs font-semibold text-white shadow-xl ring-1 ring-white/10">
          {label}
          <Tooltip.Arrow className="fill-zinc-950" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// Icon shown on the download-only card for file types with no in-app preview.
const UNSUPPORTED_ICONS: Record<string, typeof FileIcon> = {
  docx: FileText,
  xlsx: FileSpreadsheet,
  pptx: Presentation,
};

export type PdfLocation = { pageNumber: number; pageCount: number };

function linkedPage(pageCount: number) {
  const match = /^#page=(\d+)$/.exec(window.location.hash);
  const page = match ? Number(match[1]) : 0;
  return page >= 1 && page <= pageCount ? page : null;
}

export default function PDFViewerClient({
  documentMeta,
  className = "h-[calc(100vh-6rem)]",
  onPdfLocationChange,
}: {
  documentMeta: any;
  className?: string;
  onPdfLocationChange?: (location: PdfLocation) => void;
}) {
  const logStudySessionMutation = useLogStudySessionMutation();
  // `mutateAsync` is bound once by the mutation observer, so it is stable enough
  // to appear in a dependency list. The object `useMutation` returns is not — it
  // is a fresh literal every render, and depending on it re-armed the save
  // debounce below on every render instead of on every page change.
  const { mutateAsync: saveReadingProgress } = useUpdateReadingProgressMutation();

  // How this document renders is derived from the extension on its stored URL —
  // there is no file-type column, so this also covers every pre-existing row.
  const fileKind = getFileKind(documentMeta?.file_url);
  const fileLabel = getFileLabel(documentMeta?.file_url);
  const isPdf = fileKind === "pdf";

  const [numPages, setNumPages] = useState<number>(0);
  const [hasRenderedPage, setHasRenderedPage] = useState(false);

  // Reading progress. `savedPage` is this document's stored position: null while
  // it is still being fetched, 0 once we know there is nothing to go back to.
  // `restored` gates the writer further down — it must not run before the stored
  // position has been applied, or the debounce fires on page 1 and overwrites
  // the very position it was about to restore. `resumedAt` only drives the notice.
  const [savedPage, setSavedPage] = useState<number | null>(null);
  const [restored, setRestored] = useState(false);
  const [resumedAt, setResumedAt] = useState<number | null>(null);
  const hasJumpedToSavedPage = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What the stored row holds as far as we know, so the writer can skip work
  // that would change nothing. 0 means no position is stored.
  const storedPageRef = useRef(0);
  // Latest values for the flush-on-exit path, which must not close over the page
  // and gate as they stood when its listener was attached.
  const currentPageRef = useRef(1);
  const restoredRef = useRef(false);
  const [pdfDocument, setPdfDocument] = useState<Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]> | null>(null);
  // A scale of 1 with the responsive width prop is the fit-to-width baseline.
  const [scale, setScale] = useState<number>(1.0);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  // `containerRef` has `p-4` (32px horizontal padding), and `clientWidth` includes
  // padding. Subtract padding plus a small margin so fit-to-width (scale === 1)
  // never triggers a horizontal scrollbar inside the PDF viewport.
  const basePageWidth = Math.max(0, Math.floor((containerWidth - 32) * 0.98));
  const renderedPageWidth = Math.max(0, Math.floor(basePageWidth * scale));
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isHudVisible, setIsHudVisible] = useState(true);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isReadingDark, setIsReadingDark] = useState(false);
  const [pageJump, setPageJump] = useState("1");
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const fullscreenRef = useRef<HTMLDivElement>(null);
  const fullscreenTriggerRef = useRef<HTMLButtonElement>(null);
  const moreActionsTriggerRef = useRef<HTMLButtonElement>(null);

  // Natural aspect ratio of an image document, measured once it loads, so the
  // zoom box matches the image instead of guessing A4 like the PDF path does.
  const [imageRatio, setImageRatio] = useState<number>(1 / 1.414);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textError, setTextError] = useState(false);

  const rowVirtualizer = useVirtualizer({
    count: numPages,
    getScrollElement: () => containerRef.current,
    // First guess only — each page reports its real height through
    // measureElement once rendered. `scale` belongs here because react-pdf
    // renders a page at width * scale, so zooming changes every row's height.
    estimateSize: () => Math.ceil(basePageWidth * scale * 1.414) + 16, // A4 aspect ratio + margin
    overscan: 2,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();

  // The page sitting at the top of the viewport.
  //
  // This used to read `virtualItems[0].index`, but getVirtualItems() includes
  // the `overscan` rows rendered *above* the visible range — so on any page past
  // the second, currentPage read up to 2 pages behind where the user actually
  // was. Next then scrolled to a page already behind them (looking like it went
  // backwards) and Prev appeared to do nothing. Resolving the offset directly
  // asks the virtualizer which row is genuinely at the scroll position.
  const currentPage = numPages > 0
    ? Math.min((rowVirtualizer.getVirtualItemForOffset(rowVirtualizer.scrollOffset ?? 0)?.index ?? 0) + 1, numPages)
    : 1;

  useEffect(() => {
    if (isPdf && numPages > 0) onPdfLocationChange?.({ pageNumber: currentPage, pageCount: numPages });
  }, [isPdf, currentPage, numPages, onPdfLocationChange]);

  // Zoom applies to the two rendered formats; text reflows and Office files
  // have no preview at all.
  const canZoom = isPdf || fileKind === "image";

  const pdfSearch = usePdfTextSearch(pdfDocument);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pendingSearchFocusRef = useRef(false);
  const [copied, setCopied] = useState(false);
  const hasTrackedView = useRef(false);
  const isDownloading = useRef(false);



  const [userRating, setUserRating] = useState<boolean | null>(null);
  const [upvotesCount, setUpvotesCount] = useState(() => {
    const analyticsObj = Array.isArray(documentMeta?.document_analytics) ? documentMeta?.document_analytics[0] : documentMeta?.document_analytics;
    return analyticsObj?.upvotes || 0;
  });
  const [isFlagModalOpen, setIsFlagModalOpen] = useState(false);
  const [flagReason, setFlagReason] = useState<'incorrect' | 'duplicate' | 'low_quality' | 'other'>('incorrect');
  const [flagDescription, setFlagDescription] = useState('');
  const [isSubmittingQuality, setIsSubmittingQuality] = useState(false);

  useEffect(() => {
    // Once a vote has been loaded or changed locally, keep that state authoritative
    // instead of replacing it with the stale server-rendered analytics object.
    if (userRating !== null) return;
    const analyticsObj = Array.isArray(documentMeta?.document_analytics) ? documentMeta?.document_analytics[0] : documentMeta?.document_analytics;
    setUpvotesCount(analyticsObj?.upvotes || 0);
  }, [documentMeta?.document_analytics, userRating]);

  useEffect(() => {
    const fetchUserRating = async () => {
      const { data: sess } = await supabase.auth.getSession();
      if (sess?.session?.user?.id && documentMeta?.id) {
        const upvotes = await getUserUpvotes(sess.session.user.id);
        if (upvotes.includes(documentMeta.id)) {
          setUserRating(true);
        }
      }
    };
    fetchUserRating();
  }, [documentMeta?.id]);

  useEffect(() => {
    const trackAnalytics = async () => {
      if (!hasTrackedView.current && documentMeta) {
        hasTrackedView.current = true;

        await trackDocumentStat(documentMeta.id, 'view');

        const { data: sess } = await supabase.auth.getSession();
        if (sess?.session?.user?.id) {
          logStudySessionMutation.mutate({
            userId: sess.session.user.id,
            documentId: documentMeta.id,
            doc: {
              ...documentMeta,
              accessed_at: new Date().toISOString()
            }
          });
          await triggerStreakUpdate(sess.session.user.id);
        }
      }
    };
    trackAnalytics();
  }, [documentMeta]);

  useEffect(() => {
    const updateWidth = () => {
      if (containerRef.current) setContainerWidth(containerRef.current.clientWidth);
    };
    updateWidth();
    window.addEventListener("resize", updateWidth);
    const observer = containerRef.current ? new ResizeObserver(updateWidth) : null;
    if (containerRef.current && observer) observer.observe(containerRef.current);
    return () => {
      window.removeEventListener("resize", updateWidth);
      observer?.disconnect();
    };
  }, []);

  // .txt / .md are fetched and shown as plain text. They are stored with a
  // text/plain content type, so the contents are never interpreted as HTML.
  useEffect(() => {
    if (fileKind !== "text" || !documentMeta?.file_url) return;

    let cancelled = false;
    const loadText = async () => {
      try {
        const response = await fetch(documentMeta.file_url, { mode: "cors", credentials: "omit" });
        if (!response.ok) throw new Error(`Storage returned ${response.status}`);
        const body = await response.text();
        if (!cancelled) setTextContent(body);
      } catch (error) {
        console.error("Failed to load text document:", error);
        if (!cancelled) setTextError(true);
      }
    };
    loadText();

    return () => { cancelled = true; };
  }, [fileKind, documentMeta?.file_url]);

  function onDocumentLoadSuccess(document: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>) {
    setPdfDocument(document);
    setNumPages(document.numPages);
  }

  // Fetch the stored position for this document. The localStorage mirror is the
  // fallback: it is written alongside every save, so a position still resolves
  // when the reader is offline, or signed out on a device they have used before.
  useEffect(() => {
    setSavedPage(null);
    setRestored(false);
    setResumedAt(null);
    hasJumpedToSavedPage.current = false;
    storedPageRef.current = 0;

    if (!isPdf || !documentMeta?.id) {
      setSavedPage(0);
      return;
    }

    let cancelled = false;
    const loadReadingProgress = async () => {
      const { data: sess } = await supabase.auth.getSession();
      const userId = sess?.session?.user?.id;

      let page: number | null = null;
      if (userId) {
        const { data } = await supabase
          .from('study_history')
          .select('last_page')
          .eq('user_id', userId)
          .eq('document_id', documentMeta.id)
          .maybeSingle();
        page = data?.last_page ?? null;
      }

      if (!page) {
        try {
          const stored = JSON.parse(localStorage.getItem('portal_study_history') || '[]');
          const mirrored = Array.isArray(stored)
            ? stored.find((item: { id: number }) => item.id === documentMeta.id)
            : null;
          page = mirrored?.last_page ?? null;
        } catch {
          page = null;
        }
      }

      if (!cancelled) {
        storedPageRef.current = page ?? 0;
        setSavedPage(page ?? 0);
      }
    };

    loadReadingProgress();
    return () => { cancelled = true; };
  }, [documentMeta?.id, isPdf]);

  const saveProgress = useCallback(async (page: number) => {
    if (!documentMeta?.id || page < 1) return;

    // Nothing worth writing: the row already holds this page, or the reader is
    // on page 1 of a document they have no stored position in — every document
    // opened would otherwise be stamped "resume at page 1". Page 1 *is* worth
    // storing when it replaces a real position; that is how a reader who starts
    // a document over stops being sent back to where they were.
    if (page === storedPageRef.current) return;
    if (page === 1 && storedPageRef.current === 0) return;

    const { data: sess } = await supabase.auth.getSession();
    const userId = sess?.session?.user?.id;
    if (!userId) return;

    // Claimed before the write so the debounce and the flush-on-exit below
    // cannot both send the same page.
    storedPageRef.current = page;

    try {
      await saveReadingProgress({ userId, documentId: documentMeta.id, lastPage: page });
    } catch (error) {
      console.warn('Failed to save reading progress:', error);
    }

    // Mirrored whether or not the write above landed — that is what lets the
    // position survive a failed request. Only an entry already in the list is
    // patched; seeding it is logStudySession's job.
    try {
      const stored = JSON.parse(localStorage.getItem('portal_study_history') || '[]');
      if (Array.isArray(stored)) {
        localStorage.setItem('portal_study_history', JSON.stringify(
          stored.map((item: { id: number }) => (
            item.id === documentMeta.id ? { ...item, last_page: page } : item
          )),
        ));
      }
    } catch { /* localStorage is best effort */ }
  }, [documentMeta?.id, saveReadingProgress]);

  useEffect(() => {
    currentPageRef.current = currentPage;
    restoredRef.current = restored && savedPage !== null;
  }, [currentPage, restored, savedPage]);

  // Page heights are cached per index once measured. Zooming or resizing changes
  // every one of them, so the cache has to be dropped or scrollToIndex keeps
  // aiming at stale offsets and lands on the wrong page.
  useEffect(() => {
    if (numPages > 0) rowVirtualizer.measure();
  }, [scale, containerWidth, numPages, rowVirtualizer]);

  const goToPage = useCallback((page: number) => {
    if (numPages === 0) return;
    rowVirtualizer.scrollToIndex(Math.min(Math.max(page, 1), numPages) - 1, { align: 'start' });
  }, [numPages, rowVirtualizer]);

  // Resume where the reader stopped, once the PDF is loaded and laid out.
  // The ref guard makes the jump strictly once per document: `containerWidth`
  // and `numPages` below keep changing over a document's life — a window resize
  // re-runs this effect — and without it every resize would drag the reader back
  // to the saved page.
  useEffect(() => {
    if (hasJumpedToSavedPage.current) return;

    // Images, text and Office files have no page to return to. Unblock the
    // writer so it does not sit armed forever, and stop.
    if (!isPdf) {
      hasJumpedToSavedPage.current = true;
      setRestored(true);
      return;
    }

    // Wait for the first canvas so the virtualizer has a real row height to
    // anchor the jump. Its loading rows can briefly measure at zero height.
    if (numPages < 1 || !hasRenderedPage) return;
    const requestedPage = linkedPage(numPages);
    if (requestedPage === null && savedPage === null) return;
    const targetPage = requestedPage ?? savedPage ?? 0;
    hasJumpedToSavedPage.current = true;

    if (targetPage <= 1 || targetPage > numPages) {
      setRestored(true);
      return;
    }

    goToPage(targetPage);
    if (requestedPage === null) setResumedAt(targetPage);
    // scrollToIndex re-aims as pages report their real heights, so currentPage
    // is still in flight for a moment after the call. Hold the writer back
    // until that settles instead of saving a page being scrolled past.
    settleTimer.current = setTimeout(() => setRestored(true), 1500);
  }, [savedPage, isPdf, numPages, hasRenderedPage, goToPage]);

  useEffect(() => {
    if (!isPdf || numPages < 1) return;
    const jumpToLinkedPage = () => {
      const page = linkedPage(numPages);
      if (page === null) return;
      setResumedAt(null);
      goToPage(page);
    };
    window.addEventListener("hashchange", jumpToLinkedPage);
    return () => window.removeEventListener("hashchange", jumpToLinkedPage);
  }, [isPdf, numPages, goToPage]);

  useEffect(() => () => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
  }, []);

  // The notice retires itself; nobody should have to dismiss a confirmation.
  useEffect(() => {
    if (resumedAt === null) return;
    const hide = setTimeout(() => setResumedAt(null), 8000);
    return () => clearTimeout(hide);
  }, [resumedAt]);

  // One write per pause in reading, rather than one per page scrolled past.
  useEffect(() => {
    if (!isPdf || !restored || savedPage === null || numPages < 1) return;
    const timer = setTimeout(() => { void saveProgress(currentPage); }, 800);
    return () => clearTimeout(timer);
  }, [currentPage, isPdf, numPages, restored, savedPage, saveProgress]);

  // That debounce is dropped on unmount and when the tab goes away — exactly
  // when the last position matters most — so flush on the way out.
  // `visibilitychange` rather than `pagehide`: a merely hidden page can still
  // finish the request.
  useEffect(() => {
    if (!isPdf) return;

    const flush = () => {
      if (restoredRef.current) void saveProgress(currentPageRef.current);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flush();
    };
  }, [isPdf, saveProgress]);

  useEffect(() => {
    setPageJump(String(currentPage));
  }, [currentPage]);

  useEffect(() => {
    const firstMatch = pdfSearch.matches[0];
    if (firstMatch) goToPage(firstMatch.pageNumber);
  }, [goToPage, pdfSearch.matches]);

  const changePage = useCallback((offset: number) => {
    goToPage(currentPage + offset);
  }, [currentPage, goToPage]);

  const commitPageJump = () => {
    const requestedPage = Number.parseInt(pageJump, 10);
    if (Number.isFinite(requestedPage)) goToPage(requestedPage);
    else setPageJump(String(currentPage));
  };

  const submitPageJump = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    commitPageJump();
  };

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    setIsShortcutsOpen(false);
    requestAnimationFrame(() => {
      const fullscreenTrigger = fullscreenTriggerRef.current;
      if (fullscreenTrigger?.getClientRects().length) fullscreenTrigger.focus();
      else moreActionsTriggerRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    if (!isFullscreen) {
      setIsHudVisible(true);
      return;
    }

    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const revealHud = () => {
      setIsHudVisible(true);
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setIsHudVisible(false), 2500);
    };

    revealHud();
    const reader = fullscreenRef.current;
    reader?.addEventListener('mousemove', revealHud);
    reader?.addEventListener('pointerdown', revealHud);
    reader?.addEventListener('touchstart', revealHud, { passive: true });
    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      reader?.removeEventListener('mousemove', revealHud);
      reader?.removeEventListener('pointerdown', revealHud);
      reader?.removeEventListener('touchstart', revealHud);
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusableSelector = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
    requestAnimationFrame(() => fullscreenRef.current?.focus({ preventScroll: true }));

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('[role="menu"]')) return;
      if (e.key === 'Escape') {
        if (searchInputRef.current) return;
        e.preventDefault();
        exitFullscreen();
        return;
      }
      if (e.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) {
        e.preventDefault();
        setIsShortcutsOpen(open => !open);
        return;
      }
      if (e.key === 'Tab' && fullscreenRef.current) {
        const focusable = Array.from(fullscreenRef.current.querySelectorAll<HTMLElement>(focusableSelector)).filter(element => element.getClientRects().length);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === fullscreenRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [exitFullscreen, isFullscreen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Portalled dialogs, menus and the study pane own their keyboard events.
      // A discovery tooltip may also consume Escape while search has focus.
      const closingSearch = e.key === 'Escape' && e.target === searchInputRef.current;
      if ((e.defaultPrevented && !closingSearch) || (e.target instanceof Node && e.target !== document.body &&
          e.target !== document && !viewerRef.current?.contains(e.target))) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && isPdf) {
        e.preventDefault();
        setIsSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }

      // Don't interfere with inputs or textareas, except Escape which closes search.
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        if (e.key !== 'Escape') return;
      }

      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key.toLowerCase() === 'j') {
        if (isPdf) changePage(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key.toLowerCase() === 'k') {
        if (isPdf) changePage(-1);
      } else if (e.key === '=' || e.key === '+') {
        if (canZoom) setScale(s => Math.min(s + 0.2, 2.5));
      } else if (e.key === '-') {
        if (canZoom) setScale(s => Math.max(s - 0.2, 0.6));
      } else if (e.key.toLowerCase() === 'f' && canZoom && !e.ctrlKey && !e.metaKey) {
        setIsFullscreen(open => !open);
      } else if (e.key === 'Escape' && isSearchOpen) {
        pdfSearch.setQuery('');
        setIsSearchOpen(false);
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [changePage, isSearchOpen, isPdf, canZoom, isFullscreen, pdfSearch]);

  const navigateSearch = useCallback((direction: 'next' | 'prev') => {
    const match = direction === 'next' ? pdfSearch.next() : pdfSearch.prev();
    if (match) goToPage(match.pageNumber);
  }, [goToPage, pdfSearch]);

  const handleCopyLink = () => {
    const pageUrl = `${window.location.origin}${window.location.pathname}#page=${currentPage}`;
    navigator.clipboard.writeText(pageUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && canZoom) {
      event.preventDefault();
      setScale(value => Math.min(2.5, Math.max(0.6, value + (event.deltaY < 0 ? 0.1 : -0.1))));
    }
  };

  const handleWhatsAppShare = () => {
    const url = encodeURIComponent(window.location.href);
    const text = encodeURIComponent(`Check out this document: ${documentMeta.title}\n\n`);
    window.open(`https://api.whatsapp.com/send?text=${text}${url}`, "_blank");
  };

  const shareItem = isFullscreen
    ? HUD_MENU_ITEM
    : "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover";
  const shareMenu = (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={`${shareItem} ${isFullscreen ? 'data-[state=open]:bg-white/10' : 'data-[state=open]:bg-surface-hover'}`}>
        <Share2 size={isFullscreen ? 16 : 14} strokeWidth={1.5} />
        Share
        <ChevronRight size={14} className="ml-auto opacity-70" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          sideOffset={6}
          collisionPadding={8}
          // Overlap the parent menu only when there isn't room beside it.
          className={`data-[side=left]:translate-x-[max(0px,100%-var(--radix-dropdown-menu-content-available-width))] data-[side=right]:translate-x-[min(0px,var(--radix-dropdown-menu-content-available-width)-100%)] ${isFullscreen ? HUD_MENU : "motion-dropdown z-50 min-w-36 rounded-xl border border-border bg-surface p-1 shadow-lg"}`}
        >
          <DropdownMenu.Item onSelect={handleCopyLink} className={shareItem}>
            {copied ? <Check size={14} className="text-success" /> : <LinkIcon size={14} />}
            {copied ? 'Link copied' : 'Copy link'}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={handleWhatsAppShare} className={shareItem}>
            <Share2 size={14} className="text-success" />
            Share on WhatsApp
          </DropdownMenu.Item>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );

  const handleOpenFile = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!documentMeta?.file_url) return;
    window.open(buildViewInNewTabHref(documentMeta.file_url), "_blank", "noopener,noreferrer");
  };

  const handleDownloadClick = async (e?: React.MouseEvent) => {
    e?.preventDefault();
    if (!(await ensureDownloadAuth())) return;
    if (isDownloading.current || !documentMeta?.file_url) return;

    isDownloading.current = true;
    try {
      const response = await fetch(documentMeta.file_url);
      if (!response.ok) throw new Error("The document could not be downloaded");
      const blobUrl = window.URL.createObjectURL(await response.blob());
      const link = window.document.createElement('a');
      link.href = blobUrl;
      link.download = buildDownloadFilename(documentMeta.file_url, documentMeta.title);
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);

      await trackDocumentStat(documentMeta.id, 'download');
      const { data: sess } = await supabase.auth.getSession();
      if (sess?.session?.user?.id) {
        logStudySessionMutation.mutate({
          userId: sess.session.user.id,
          documentId: documentMeta.id,
          doc: {
            ...documentMeta,
            accessed_at: new Date().toISOString()
          }
        });
        await triggerStreakUpdate(sess.session.user.id);
      }
    } catch (error) {
      console.error("Download failed:", error);
      showToast("Download Failed", "Could not download this document. Please try again.", "error");
    } finally {
      setTimeout(() => { isDownloading.current = false; }, 800);
    }
  };

  const handleToggleUpvote = async () => {
    if (!documentMeta) return;

    const isUpvoted = userRating === true;
    try {
      const { data: sess } = await supabase.auth.getSession();
      if (!sess?.session?.user?.id) return showToast("Action Required", "Please log in to upvote.", "error");

      setUserRating(!isUpvoted); // optimistic
      setUpvotesCount((prev: number) => isUpvoted ? Math.max(0, prev - 1) : prev + 1);

      const result = await toggleUpvote(documentMeta.id);
      if (result === null) throw new Error("Failed to toggle upvote");

    } catch (error) {
      setUserRating(isUpvoted); // revert
      setUpvotesCount(isUpvoted ? upvotesCount + 1 : Math.max(0, upvotesCount - 1)); // revert
      const msg = error instanceof Error ? error.message : "Failed to upvote document.";
      showToast("Error", msg, "error");
    }
  };

  const handleSubmitFlag = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingQuality(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      if (!sess?.session?.user?.id) return showToast("Action Required", "Please log in to flag content.", "error");

      const { error } = await supabase.from('document_flags').insert({
        document_id: documentMeta.id,
        user_id: sess.session.user.id,
        reason: flagReason,
        description: flagDescription
      });

      if (error && error.code === '23505') {
        showToast("Notice", "You have already flagged this document.", "error");
      } else if (error) throw error;
      else {
        showToast("Report Submitted", "Thank you! Your report has been sent.", "success");
        setIsFlagModalOpen(false);
        setFlagDescription('');
      }
    } catch (error) {
      showToast("Submission Failed", "Something went wrong. Please try again.", "error");
    } finally {
      setIsSubmittingQuality(false);
    }
  };

  return (
    <div
      ref={isFullscreen ? fullscreenRef : undefined}
      tabIndex={isFullscreen ? -1 : undefined}
      role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={isFullscreen ? `Reading ${documentMeta.title}` : undefined}
      className={`${isFullscreen
        ? "fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-black/90 p-0 backdrop-blur-sm"
        : `flex ${className} w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm`} ${isReadingDark ? 'pdf-reading-dark' : ''}`}
    >
      <div ref={viewerRef} className={isFullscreen ? "relative flex min-h-0 flex-1 flex-col overflow-hidden bg-surface" : "@container flex min-h-0 flex-1 flex-col overflow-hidden"}>
        <Tooltip.Provider>
          {!isFullscreen && (
            <header aria-label="Document reader controls" className="relative z-10 flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-border bg-surface px-2 text-foreground @md:px-3 @lg:grid @lg:grid-cols-3">
              <div className="flex min-w-0 items-center gap-0.5">
                {isPdf && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <ToolTip label="Previous page">
                      <button
                        type="button"
                        aria-label="Previous Page"
                        onClick={() => changePage(-1)}
                        disabled={currentPage <= 1}
                        className={`${TOOLBAR_BUTTON} size-7 @md:size-8`}
                      >
                        <ChevronLeft size={16} strokeWidth={1.5} />
                      </button>
                    </ToolTip>
                    <form onSubmit={submitPageJump} className="flex items-center gap-1">
                      <input
                        aria-label="Jump to page"
                        value={pageJump}
                        onChange={(event) => setPageJump(event.target.value.replace(/[^0-9]/g, ''))}
                        onBlur={commitPageJump}
                        className="motion-focus h-7 w-9 rounded-md border border-border bg-background text-center font-mono text-xs font-medium tabular-nums text-foreground outline-none focus:border-primary @md:h-8 @md:w-10"
                      />
                      <span className="font-mono text-xs tabular-nums text-subtle">/ {numPages || '—'}</span>
                    </form>
                    <ToolTip label="Next page">
                      <button
                        type="button"
                        aria-label="Next Page"
                        onClick={() => changePage(1)}
                        disabled={currentPage >= numPages}
                        className={`${TOOLBAR_BUTTON} size-7 @md:size-8`}
                      >
                        <ChevronRight size={16} strokeWidth={1.5} />
                      </button>
                    </ToolTip>
                  </div>
                )}

                {isPdf && (
                  <ToolTip label={isSearchOpen ? "Close search" : "Find in document (Ctrl + F)"}>
                    <button
                      type="button"
                      aria-label={isSearchOpen ? "Close document search" : "Open document search"}
                      onClick={() => {
                        if (isSearchOpen) pdfSearch.setQuery('');
                        setIsSearchOpen(!isSearchOpen);
                      }}
                      className={`${TOOLBAR_BUTTON_BASE} ${isSearchOpen ? 'hidden bg-accent text-foreground @lg:inline-flex' : 'hidden @md:inline-flex'}`}
                    >
                      <Search size={16} strokeWidth={1.5} />
                    </button>
                  </ToolTip>
                )}
              </div>

              <div className="flex shrink-0 justify-center">
                {canZoom && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <ToolTip label="Zoom out (Ctrl + -)">
                      <button
                        type="button"
                        aria-label="Zoom Out"
                        onClick={() => setScale((s) => Math.max(s - 0.2, 0.6))}
                        className={`${TOOLBAR_BUTTON_BASE} hidden @md:inline-flex`}
                      >
                        <Minus size={16} strokeWidth={1.5} />
                      </button>
                    </ToolTip>
                    <DropdownMenu.Root modal={false}>
                      <ToolTip label="Zoom presets">
                        <DropdownMenu.Trigger asChild>
                          <button
                            type="button"
                            aria-label="Zoom preset"
                            className="motion-hover flex h-7 min-w-12 items-center justify-center gap-0.5 rounded-lg px-1.5 font-mono text-xs font-medium tabular-nums text-foreground hover:bg-surface-hover @md:h-8 @md:min-w-14 @md:px-2"
                          >
                            <span>{Math.round(scale * 100)}%</span>
                            <ChevronDown size={12} strokeWidth={1.5} className="text-subtle" />
                          </button>
                        </DropdownMenu.Trigger>
                      </ToolTip>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content className="motion-dropdown z-50 min-w-32 rounded-xl border border-border bg-surface p-1 shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none" align="center" sideOffset={6}>
                          <DropdownMenu.Item onClick={() => setScale(1)} className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover">Fit to width</DropdownMenu.Item>
                          {[0.5, 0.75, 1, 1.5, 2].map((preset) => (
                            <DropdownMenu.Item key={preset} onClick={() => setScale(preset)} className="cursor-pointer rounded-lg px-2.5 py-1.5 font-mono text-xs text-foreground tabular-nums outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover">{Math.round(preset * 100)}%</DropdownMenu.Item>
                          ))}
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                    <ToolTip label="Zoom in (Ctrl + +)">
                      <button
                        type="button"
                        aria-label="Zoom In"
                        onClick={() => setScale((s) => Math.min(s + 0.2, 2.5))}
                        className={`${TOOLBAR_BUTTON_BASE} hidden @md:inline-flex`}
                      >
                        <Plus size={16} strokeWidth={1.5} />
                      </button>
                    </ToolTip>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center justify-end gap-0.5">
                {isPdf && (
                  <ToolTip label={isReadingDark ? "Light page mode" : "Dark page mode"}>
                    <button
                      type="button"
                      aria-label={isReadingDark ? "Use light page mode" : "Use dark page mode"}
                      aria-pressed={isReadingDark}
                      onClick={() => setIsReadingDark((value) => !value)}
                      className={`${TOOLBAR_BUTTON} size-7 @md:size-8 ${isReadingDark ? 'bg-accent text-foreground' : ''}`}
                    >
                      {isReadingDark ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
                    </button>
                  </ToolTip>
                )}

                <ToolTip label="Download">
                  <button
                    type="button"
                    aria-label="Download document"
                    onClick={handleDownloadClick}
                    className={`${TOOLBAR_BUTTON_BASE} hidden @xs:inline-flex`}
                  >
                    <Download size={16} strokeWidth={1.5} />
                  </button>
                </ToolTip>

                {canZoom ? (
                  <ToolTip label="Fullscreen">
                    <button
                      type="button"
                      ref={fullscreenTriggerRef}
                      aria-label="Open in fullscreen reader"
                      onClick={() => setIsFullscreen(true)}
                      className={`${TOOLBAR_BUTTON_BASE} hidden @lg:inline-flex`}
                    >
                      <Maximize size={16} strokeWidth={1.5} />
                    </button>
                  </ToolTip>
                ) : (
                  <ToolTip label="Open file">
                    <a
                      aria-label="Open file"
                      href={buildViewInNewTabHref(documentMeta?.file_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={handleOpenFile}
                      className={`${TOOLBAR_BUTTON_BASE} hidden @lg:inline-flex`}
                    >
                      <Maximize size={16} strokeWidth={1.5} />
                    </a>
                  </ToolTip>
                )}

                <DropdownMenu.Root modal={false}>
                  <DropdownMenu.Trigger asChild>
                    <button
                      type="button"
                      ref={moreActionsTriggerRef}
                      aria-label="More reader actions"
                      className={`${TOOLBAR_BUTTON_BASE} inline-flex size-7 @md:size-8`}
                    >
                      <MoreHorizontal size={16} strokeWidth={1.5} />
                    </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal container={viewerRef.current}>
                    <DropdownMenu.Content
                      align="end"
                      sideOffset={6}
                      onCloseAutoFocus={(event) => {
                        if (pendingSearchFocusRef.current) {
                          event.preventDefault();
                          pendingSearchFocusRef.current = false;
                          requestAnimationFrame(() => searchInputRef.current?.focus());
                        }
                      }}
                      className="motion-dropdown z-50 min-w-44 rounded-xl border border-border bg-surface p-1 shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none"
                    >
                      {isPdf && !isSearchOpen && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            pendingSearchFocusRef.current = true;
                            setIsSearchOpen(true);
                          }}
                          className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover @md:hidden"
                        >
                          <Search size={14} strokeWidth={1.5} className="text-subtle" />
                          <span>Find in document</span>
                        </DropdownMenu.Item>
                      )}
                      <DropdownMenu.Item
                        onSelect={() => { void handleDownloadClick(); }}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover @xs:hidden"
                      >
                        <Download size={14} strokeWidth={1.5} className="text-subtle" />
                        <span>Download</span>
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        onSelect={() => { void handleToggleUpvote(); }}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover"
                      >
                        <ThumbsUp size={14} strokeWidth={1.5} className={userRating ? 'fill-success text-success' : 'text-subtle'} />
                        <span>{userRating ? 'Remove upvote' : 'Upvote'}</span>
                      </DropdownMenu.Item>
                      {shareMenu}
                      <DropdownMenu.Item
                        onSelect={() => setIsFlagModalOpen(true)}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover"
                      >
                        <Flag size={14} strokeWidth={1.5} className="text-subtle" />
                        <span>Report issue</span>
                      </DropdownMenu.Item>
                      <DropdownMenu.Separator className="my-1 h-px bg-border @lg:hidden" />
                      {canZoom ? (
                        <DropdownMenu.Item
                          onSelect={() => setIsFullscreen(true)}
                          className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover @lg:hidden"
                        >
                          <Maximize size={14} strokeWidth={1.5} className="text-subtle" />
                          <span>Fullscreen</span>
                        </DropdownMenu.Item>
                      ) : (
                        <DropdownMenu.Item asChild>
                          <a
                            href={buildViewInNewTabHref(documentMeta?.file_url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={handleOpenFile}
                            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none hover:bg-surface-hover data-[highlighted]:bg-surface-hover @lg:hidden"
                          >
                            <Maximize size={14} strokeWidth={1.5} className="text-subtle" />
                            <span>Open file</span>
                          </a>
                        </DropdownMenu.Item>
                      )}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>

              {isPdf && isSearchOpen && (
                <div className="absolute z-20 flex items-center gap-0.5 bg-surface px-2 @max-lg:inset-0 @lg:top-full @lg:left-3 @lg:w-88 @lg:rounded-lg @lg:border @lg:border-border @lg:py-1.5 @lg:shadow-sm">
                  <Search size={14} strokeWidth={1.5} className="ml-1 shrink-0 text-subtle" aria-hidden="true" />
                  <input
                    ref={searchInputRef}
                    autoFocus
                    aria-label="Search document text"
                    value={pdfSearch.query}
                    onChange={(event) => pdfSearch.setQuery(event.target.value)}
                    placeholder="Find in document"
                    className="motion-focus h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none placeholder:text-subtle focus:border-primary"
                  />
                  {(pdfSearch.isSearching || pdfSearch.query) && (
                    <span aria-live="polite" className="w-9 shrink-0 text-center font-mono text-[10px] tabular-nums text-subtle">
                      {pdfSearch.isSearching ? '…' : `${pdfSearch.matches.length ? pdfSearch.activeIndex + 1 : 0}/${pdfSearch.matches.length}`}
                    </span>
                  )}
                  <button type="button" aria-label="Previous search result" disabled={!pdfSearch.matches.length} onClick={() => navigateSearch('prev')} className={TOOLBAR_BUTTON}>
                    <ChevronLeft size={14} strokeWidth={1.5} />
                  </button>
                  <button type="button" aria-label="Next search result" disabled={!pdfSearch.matches.length} onClick={() => navigateSearch('next')} className={TOOLBAR_BUTTON}>
                    <ChevronRight size={14} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    aria-label="Close document search"
                    onClick={() => { setIsSearchOpen(false); pdfSearch.setQuery(''); }}
                    className={`${TOOLBAR_BUTTON} @lg:hidden`}
                  >
                    <X size={15} strokeWidth={1.5} />
                  </button>
                </div>
              )}
            </header>
          )}

          {isFullscreen && (
            <header
              aria-label="Fullscreen reader controls"
              className={`absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 flex w-max max-w-[calc(100%-0.5rem)] -translate-x-1/2 items-center rounded-2xl border border-white/10 bg-zinc-900/95 p-1 text-white shadow-xl backdrop-blur-md transition-opacity has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100 has-[[data-state=open]]:opacity-100 sm:gap-1 sm:p-1.5 ${isHudVisible || isSearchOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
            >
              {isPdf && (
                <>
                  <ToolTip label="Previous page">
                    <button aria-label="Previous Page" onClick={() => changePage(-1)} disabled={currentPage <= 1} className={HUD_BUTTON}>
                      <ChevronLeft size={16} />
                    </button>
                  </ToolTip>
                  <form onSubmit={submitPageJump} className="flex items-center gap-1 text-xs tabular-nums">
                    <input aria-label="Jump to page" inputMode="numeric" value={pageJump}
                      onChange={event => setPageJump(event.target.value.replace(/[^0-9]/g, ''))}
                      onBlur={commitPageJump}
                      className="h-8 w-8 rounded-lg bg-white/10 text-center font-medium outline-none focus:bg-white/20 sm:w-10" />
                    <span className="whitespace-nowrap text-zinc-300">/ {numPages || '—'}</span>
                  </form>
                  <ToolTip label="Next page">
                    <button aria-label="Next Page" onClick={() => changePage(1)} disabled={currentPage >= numPages} className={HUD_BUTTON}>
                      <ChevronRight size={16} />
                    </button>
                  </ToolTip>
                  <span className="mx-1 h-5 w-px bg-white/15" />
                </>
              )}
              <div className="hidden sm:flex">
                <ToolTip label="Zoom out">
                  <button aria-label="Zoom Out" onClick={() => setScale(s => Math.max(s - 0.2, 0.5))} disabled={scale <= 0.5} className={HUD_BUTTON}><Minus size={16} /></button>
                </ToolTip>
              </div>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button aria-label="Zoom preset" className="flex h-8 items-center gap-0.5 rounded-lg px-1 text-xs font-medium tabular-nums hover:bg-white/10 data-[state=open]:bg-white/10 sm:px-2">
                    {Math.round(scale * 100)}% <ChevronDown size={12} />
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content side="top" sideOffset={12} className={HUD_MENU}>
                    <DropdownMenu.Item onSelect={() => setScale(1)} className={HUD_MENU_ITEM}>Fit to width</DropdownMenu.Item>
                    {[0.5, 0.75, 1.25, 1.5, 2, 2.5].map(preset => (
                      <DropdownMenu.Item key={preset} onSelect={() => setScale(preset)} className={HUD_MENU_ITEM}>
                        {Math.round(preset * 100)}%
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
              <div className="hidden sm:flex">
                <ToolTip label="Zoom in">
                  <button aria-label="Zoom In" onClick={() => setScale(s => Math.min(s + 0.2, 2.5))} disabled={scale >= 2.5} className={HUD_BUTTON}><Plus size={16} /></button>
                </ToolTip>
              </div>
              <span className="mx-1 h-5 w-px bg-white/15" />
              {isPdf && (
                <ToolTip label={isSearchOpen ? "Close search" : "Find in document"}>
                  <button aria-label={isSearchOpen ? "Close document search" : "Open document search"}
                    aria-expanded={isSearchOpen} className={`${HUD_BUTTON} aria-expanded:bg-white/15`}
                    onClick={() => {
                      if (isSearchOpen) pdfSearch.setQuery('');
                      setIsSearchOpen(!isSearchOpen);
                    }}>
                    <Search size={16} />
                  </button>
                </ToolTip>
              )}
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button aria-label="More reader actions" className={HUD_BUTTON}><MoreHorizontal size={18} /></button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" side="top" sideOffset={12} className={HUD_MENU}>
                    {isPdf && (
                      <DropdownMenu.Item className={HUD_MENU_ITEM} onSelect={() => setIsReadingDark(value => !value)}>
                        {isReadingDark ? <Sun size={16} /> : <Moon size={16} />}
                        {isReadingDark ? "Light page mode" : "Dark page mode"}
                      </DropdownMenu.Item>
                    )}
                    <DropdownMenu.Item className={HUD_MENU_ITEM} onSelect={() => void handleDownloadClick()}>
                      <Download size={16} /> Download
                    </DropdownMenu.Item>
                    {shareMenu}
                    <DropdownMenu.Item className={`${HUD_MENU_ITEM} max-sm:hidden`} onSelect={() => setIsShortcutsOpen(true)}>
                      <Keyboard size={16} /> Keyboard shortcuts
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
              <ToolTip label="Exit fullscreen">
                <button ref={fullscreenTriggerRef} aria-label="Exit fullscreen reader" onClick={exitFullscreen} className={HUD_BUTTON}>
                  <Minimize size={17} />
                </button>
              </ToolTip>
              {isPdf && isSearchOpen && (
                <div className="absolute bottom-full left-1/2 mb-2 flex w-[min(22rem,calc(100vw-1rem))] -translate-x-1/2 items-center gap-1 rounded-xl border border-white/10 bg-zinc-900 p-1 shadow-xl">
                  <input ref={searchInputRef} autoFocus aria-label="Search document text" value={pdfSearch.query}
                    onChange={event => pdfSearch.setQuery(event.target.value)} placeholder="Find in document"
                    className="h-9 min-w-0 flex-1 rounded-lg bg-white/10 px-2 text-sm text-white outline-none placeholder:text-zinc-400" />
                  <span aria-live="polite" className="text-xs tabular-nums text-zinc-300">
                    {pdfSearch.isSearching ? '…' : pdfSearch.query ? `${pdfSearch.matches.length ? pdfSearch.activeIndex + 1 : 0}/${pdfSearch.matches.length}` : ''}
                  </span>
                  <button aria-label="Previous search result" disabled={!pdfSearch.matches.length} onClick={() => navigateSearch('prev')} className={HUD_BUTTON}><ChevronLeft size={16} /></button>
                  <button aria-label="Next search result" disabled={!pdfSearch.matches.length} onClick={() => navigateSearch('next')} className={HUD_BUTTON}><ChevronRight size={16} /></button>
                </div>
              )}
            </header>
          )}

        </Tooltip.Provider>

        {isFullscreen && <nav aria-label="Document breadcrumb" className={`absolute left-4 top-4 z-10 hidden items-center gap-2 rounded-lg bg-black/30 px-3 py-2 text-xs font-semibold text-white/70 backdrop-blur-sm transition-opacity duration-300 md:flex ${isHudVisible ? 'opacity-100' : 'opacity-0'}`}><BookOpen size={14} aria-hidden="true" /><span>Documents</span><span aria-hidden="true">/</span><span className="truncate">{documentMeta.title}</span></nav>}

        {resumedAt !== null && (
          <div role="status" className="flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-border bg-primary/5 px-4 py-2">
            <span className="text-sm font-semibold text-foreground tabular-nums">
              Picked up where you left off — page {resumedAt}
            </span>
            <button
              onClick={() => { setResumedAt(null); goToPage(1); }}
              className="motion-hover motion-active rounded-lg px-2 py-1 text-sm font-bold text-primary hover:bg-primary/10"
            >
              Back to page 1
            </button>
            <button
              aria-label="Dismiss resume notice"
              onClick={() => setResumedAt(null)}
              className="motion-hover rounded-lg p-1 text-muted hover:bg-surface-hover hover:text-foreground"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div ref={containerRef} onWheel={handleWheel} className="custom-scrollbar flex min-w-0 flex-1 flex-col overflow-auto bg-surface-hover p-4">
            {isPdf && (
              <Document
                file={documentMeta.file_url}
                onLoadSuccess={onDocumentLoadSuccess}
                className="mx-auto w-fit shrink-0"
                loading={<Loader2 className="mx-auto mt-10 animate-spin text-primary" size={32} />}
                error={<p className="mt-10 text-center text-xs text-destructive">Failed to load PDF. The file could not be fetched from storage.</p>}
              >
                {basePageWidth > 0 && numPages > 0 && (
                  <div
                    style={{
                      height: `${rowVirtualizer.getTotalSize()}px`,
                      width: `${renderedPageWidth}px`,
                      position: 'relative',
                    }}
                  >
                    {virtualItems.map((virtualRow) => (
                      <div
                        key={virtualRow.index}
                        /* measureElement reads data-index and reports the row's real
                           height back, so scrollToIndex works on PDFs whose pages
                           aren't A4 and at zoom levels the estimate can't predict.
                           No fixed height here on purpose — that's what gets measured. */
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${virtualRow.start}px)`,
                          display: 'flex',
                          justifyContent: 'center',
                        }}
                      >
                        <div className={`relative mb-4 shadow-lg ring-1 ring-foreground/5 h-fit ${isReadingDark ? 'pdf-page-dark' : ''}`}>
                          <Page
                            pageNumber={virtualRow.index + 1}
                            scale={scale}
                            width={basePageWidth}
                            onRenderSuccess={() => setHasRenderedPage(true)}
                            renderTextLayer={true}
                            customTextRenderer={({ pageNumber, itemIndex, str }) => pdfSearch.getTextRenderer(pageNumber, itemIndex, str)}
                            renderAnnotationLayer={true}
                            loading={<SkeletonBlock className="h-[500px] w-full rounded-none" />}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Document>
            )}

            {fileKind === "image" && basePageWidth > 0 && (
              <div
                className="relative mx-auto mb-4 shrink-0 bg-white shadow-lg ring-1 ring-foreground/5"
                style={{
                  width: `${renderedPageWidth}px`,
                  height: `${Math.floor(renderedPageWidth / imageRatio)}px`,
                }}
              >
                {/* `fill` is the documented pattern for images of unknown dimensions;
                `unoptimized` keeps the original bytes so zooming stays legible
                and the server never re-encodes a scanned page on demand. */}
                <NextImage
                  src={documentMeta.file_url}
                  alt={documentMeta.title || "Uploaded image"}
                  fill
                  unoptimized
                  sizes="95vw"
                  style={{ objectFit: "contain" }}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setImageRatio(img.naturalWidth / img.naturalHeight);
                    }
                  }}
                />
              </div>
            )}

            {fileKind === "text" && (
              <div className="mx-auto w-full max-w-3xl">
                {textError ? (
                  <p className="mt-10 text-center text-xs text-destructive">
                    Failed to load this file. It could not be fetched from storage.
                  </p>
                ) : textContent === null ? (
                  <div className="flex justify-center"><Loader2 className="mt-10 animate-spin text-primary" size={32} /></div>
                ) : (
                  <pre className="custom-scrollbar overflow-x-auto rounded-2xl border border-border bg-surface p-5 font-mono text-sm leading-relaxed whitespace-pre-wrap text-foreground shadow-lg">
                    {textContent}
                  </pre>
                )}
              </div>
            )}

            {(fileKind === "office" || fileKind === "unknown") && (
              <div className="mx-auto my-auto flex w-full max-w-md flex-col items-center justify-center gap-4 rounded-2xl border border-border bg-surface p-8 text-center shadow-lg">
                {(() => {
                  const Icon = UNSUPPORTED_ICONS[getExtension(documentMeta.file_url)] ?? FileIcon;
                  return <Icon size={48} className="text-primary" aria-hidden="true" />;
                })()}
                <div>
                  <p className="text-base font-extrabold text-foreground">Preview isn&apos;t available for this file type</p>
                  <p className="mt-1 text-sm text-muted">
                    {fileLabel} files open in the app you use for them. Download a copy or open it in a new tab.
                  </p>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  <a
                    href={buildDownloadHref(documentMeta.file_url, documentMeta.title)}
                    onClick={handleDownloadClick}
                    className="motion-hover motion-active flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground hover:opacity-90"
                  >
                    <Download size={16} aria-hidden="true" /> Download
                  </a>
                  <a
                    href={buildViewInNewTabHref(documentMeta?.file_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="motion-hover motion-active flex items-center gap-2 rounded-xl bg-surface-hover px-4 py-2.5 text-sm font-bold text-foreground"
                  >
                    <Maximize size={16} aria-hidden="true" /> Open in new tab
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>

        {isFullscreen && isShortcutsOpen && (
          <div role="status" className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 p-4">
            <section aria-label="Keyboard shortcuts" className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl">
              <div className="mb-4 flex items-center justify-between"><h2 className="flex items-center gap-2 font-extrabold text-foreground"><Keyboard size={17} /> Keyboard shortcuts</h2><button aria-label="Close keyboard shortcuts" onClick={() => setIsShortcutsOpen(false)} className="rounded-lg p-1 text-muted hover:bg-surface-hover"><X size={17} /></button></div>
              <dl className="space-y-3 text-sm"><div className="flex justify-between gap-4"><dt className="text-muted">Show shortcuts</dt><dd className="font-bold text-foreground">?</dd></div><div className="flex justify-between gap-4"><dt className="text-muted">Exit / toggle fullscreen</dt><dd className="font-bold text-foreground">Esc / F</dd></div><div className="flex justify-between gap-4"><dt className="text-muted">Next / previous page</dt><dd className="font-bold text-foreground">↓ / ↑ or J / K</dd></div><div className="flex justify-between gap-4"><dt className="text-muted">Zoom</dt><dd className="font-bold text-foreground">+ / − or Ctrl + scroll</dd></div></dl>
            </section>
          </div>
        )}
      </div>

      <Dialog.Root open={isFlagModalOpen} onOpenChange={setIsFlagModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="motion-modal data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm" />
          <Dialog.Content className="animate-in fade-in zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 motion-modal fixed top-[50%] left-[50%] z-[100] w-[calc(100%-2rem)] max-w-2xl translate-[-50%] overflow-hidden rounded-2xl border border-border bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-border p-4">
              <Dialog.Title className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
                <Flag size={16} className="text-destructive" aria-hidden="true" /> Report Issue
              </Dialog.Title>
              <Dialog.Close asChild>
                <button aria-label="Close" className="motion-hover text-muted hover:text-foreground">
                  <X size={18} aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="sr-only">Report an issue with this document such as incorrect content, duplication, or low quality.</Dialog.Description>
            <form onSubmit={handleSubmitFlag} className="space-y-4 p-4">
              <div>
                <label htmlFor="flag-reason" className="mb-1 block text-xs font-bold tracking-[0.06em] text-muted uppercase">Issue Type</label>
                <select id="flag-reason" value={flagReason} onChange={(e) => setFlagReason(e.target.value as 'incorrect' | 'duplicate' | 'low_quality' | 'other')} className="motion-focus w-full rounded-xl border border-border bg-background px-3 py-2 text-base text-foreground outline-none focus:border-primary">
                  <option value="incorrect" className="bg-surface">Incorrect/Outdated Content</option>
                  <option value="duplicate" className="bg-surface">Duplicate Document</option>
                  <option value="low_quality" className="bg-surface">Poor Quality / Unreadable</option>
                  <option value="other" className="bg-surface">Other</option>
                </select>
              </div>

              <div>
                <label htmlFor="flag-description" className="mb-1 block text-xs font-bold tracking-[0.06em] text-muted uppercase">Additional Details (Optional)</label>
                <textarea id="flag-description" value={flagDescription} onChange={(e) => setFlagDescription(e.target.value)} className="motion-focus min-h-[80px] w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-base text-foreground outline-none focus:border-primary" />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Dialog.Close asChild>
                  <button type="button" className="motion-hover motion-active rounded-xl bg-surface-hover px-4 py-2 text-xs font-bold text-foreground">Cancel</button>
                </Dialog.Close>
                <button type="submit" disabled={isSubmittingQuality} className="motion-hover motion-active flex items-center gap-2 rounded-xl bg-destructive px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50">
                  {isSubmittingQuality ? <InlineSpinner label="Submitting report" size={14} /> : null} Submit Report
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div >
  );
}
