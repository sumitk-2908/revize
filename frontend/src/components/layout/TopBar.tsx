"use client";

import { forwardRef, useEffect, useRef, useState } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import Image from "next/image";
import Link from "next/link";
import {
  Search, Moon, Sun, PanelLeft, PanelLeftClose,
  Bell, CheckCheck, Plus
} from "lucide-react";
import { useSidebar } from "@/app/context/SidebarContext";
import { useTheme } from "@/app/context/ThemeContext";
import { useAuth } from "@/app/context/AuthContext";
import { useUpload } from "@/app/context/UploadContext";
import { useNotifications } from "@/app/context/NotificationsContext";
import ProfileDropdown from "@/components/profile/ProfileDropdown";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { DiscoveryTooltip } from "@/components/ui/DiscoveryTooltip";
import { supabase } from "@/app/lib/api/core";

const SearchTrigger = forwardRef<HTMLButtonElement, { onOpen: () => void; isMac: boolean; open: boolean }>(
  ({ onOpen, isMac, open, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-expanded={open}
      className="motion-hover motion-active flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface-hover px-3 text-left text-muted hover:bg-surface hover:text-foreground md:h-9 md:max-w-md lg:max-w-xl"
      {...props}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Search size={17} aria-hidden="true" />
        <span className="truncate text-sm font-medium">Search</span>
      </span>
      {!open && (
        <kbd className="hidden shrink-0 rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-xs font-normal text-subtle md:inline-flex">
          {isMac ? "⌘K" : "Ctrl K"}
        </kbd>
      )}
    </button>
  )
);
SearchTrigger.displayName = "SearchTrigger";

const headerMark = (
  <Image
    src="/mascot/revize-header-mark.svg"
    width={36}
    height={36}
    alt=""
    loading="eager"
    className="size-full object-contain transition-opacity duration-150 group-hover:opacity-15"
  />
);

const headerWordmark = (
  <span
    aria-hidden="true"
    className="inline-flex items-baseline text-3xl leading-none font-semibold tracking-tight whitespace-nowrap text-[var(--brand-wordmark)] md:text-[22px]"
  >
    Rev
    <svg
      width="10"
      height="26"
      viewBox="0 0 10 26"
      className="mx-px inline-block shrink-0 translate-y-0.75"
    >
      <path
        d="M1.4 1.6 Q1.4 0.8 2.2 0.8 H7.8 Q8.6 0.8 8.6 1.6 V24.2 L5 20.1 L1.4 24.2 Z"
        fill="var(--brand-ribbon)"
      />
      <circle cx="5" cy="4.6" r="1.3" fill="var(--brand-ribbon-cut)" />
      <line
        x1="2.8"
        y1="8.2"
        x2="7.2"
        y2="8.2"
        stroke="var(--brand-ribbon-cut)"
        strokeWidth="1"
        strokeOpacity="0.48"
        strokeLinecap="round"
      />
    </svg>
    ze
  </span>
);

export const TopBar = () => {
  const { sidebarCollapsed, setSidebarCollapsed } = useSidebar();
  const { isDarkMode, toggleTheme, mounted } = useTheme();
  const { isAdmin, isStudent, userProfile, uploadedBy, currentUserEmail, handleLogout, setShowProfileGate, openAuthPrompt } = useAuth();
  const { setShowUploadForm } = useUpload();
  const { unreadCount, setShowNotifications, showNotifications, notifications, setNotifications, handleMarkAsRead } = useNotifications();

  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isClearReadOpen, setIsClearReadOpen] = useState(false);
  const [isClearingRead, setIsClearingRead] = useState(false);
  const [clearReadFailed, setClearReadFailed] = useState(false);
  const notificationsButtonRef = useRef<HTMLButtonElement>(null);
  const clearReadButtonRef = useRef<HTMLButtonElement>(null);
  const [isMac] = useState(() => typeof navigator !== "undefined" && navigator.platform.toLowerCase().includes("mac"));

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isClearReadOpen) return;

      const isCmdK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      const targetNodeName = (event.target as HTMLElement)?.nodeName;
      const isSlash = event.key === "/" && targetNodeName !== "INPUT" && targetNodeName !== "TEXTAREA";

      if (isCmdK || isSlash) {
        event.preventDefault();
        setIsCommandOpen(true);
      }

      // Close notifications panel on Escape
      if (event.key === "Escape" && showNotifications) {
        setShowNotifications(false);
      }
    };

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [isClearReadOpen, showNotifications, setShowNotifications]);

  useEffect(() => {
    const openPalette = () => setIsCommandOpen(true);
    window.addEventListener("open-command-palette", openPalette);
    return () => window.removeEventListener("open-command-palette", openPalette);
  }, []);

  const clearReadNotifications = async () => {
    if (isClearingRead) return;

    setIsClearingRead(true);
    setClearReadFailed(false);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setClearReadFailed(true);
        return;
      }

      const { error } = await supabase
        .from("notifications")
        .delete()
        .eq("user_id", session.user.id)
        .eq("is_read", true);
      if (error) throw error;

      setNotifications(previous => previous.filter(notification => !notification.is_read));
      setIsClearReadOpen(false);
    } catch {
      setClearReadFailed(true);
    } finally {
      setIsClearingRead(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface">
      <div className="flex min-h-14 w-full items-center gap-2 py-2 pr-3 pl-0 md:min-h-[60px] md:gap-4 md:py-0 md:pr-6">

        <div className="flex shrink-0 items-center">
          <Link href="/" aria-label="Revize home" className="flex items-center rounded-lg lg:hidden">
            <span className="flex w-14 shrink-0 items-center justify-center">
              <span className="flex size-9 overflow-hidden rounded-lg border border-border">{headerMark}</span>
            </span>
            <span className="hidden w-28 sm:block md:w-30">{headerWordmark}</span>
          </Link>
          <button
            type="button"
            aria-label={sidebarCollapsed ? "Open sidebar" : "Close sidebar"}
            title={sidebarCollapsed ? "Open sidebar" : "Close sidebar"}
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="group hidden items-center rounded-lg text-left lg:flex"
          >
            <span className="flex w-14 shrink-0 items-center justify-center">
              <span className="relative flex size-9 items-center justify-center overflow-hidden rounded-lg border border-border">
                {headerMark}
                <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-surface-hover text-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  {sidebarCollapsed ? <PanelLeft size={18} strokeWidth={1.5} /> : <PanelLeftClose size={18} strokeWidth={1.5} />}
                </span>
              </span>
            </span>
            <span className="relative h-9 w-30 leading-none">
              <span className="absolute top-1/2 -translate-y-1/2 transition-opacity duration-150 group-hover:opacity-0">
                {headerWordmark}
              </span>
              <span className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-sm font-medium text-muted opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                {sidebarCollapsed ? "Open sidebar" : "Close sidebar"}
              </span>
            </span>
          </button>
        </div>

        <div className="flex min-w-0 flex-1 justify-center">
          <DiscoveryTooltip featureKey="command_palette" text="Quickly find subjects, modules, or documents" side="bottom">
            <SearchTrigger open={isCommandOpen} onOpen={() => setIsCommandOpen(true)} isMac={isMac} />
          </DiscoveryTooltip>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button aria-label="Toggle theme" onClick={toggleTheme} className="motion-hover motion-active hidden size-9 items-center justify-center rounded-lg border border-border text-muted hover:bg-surface-hover hover:text-foreground md:flex">
            {mounted ? (isDarkMode ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />) : <Moon size={16} strokeWidth={1.5} className="text-subtle" />}
          </button>

          {(isAdmin || isStudent) && (
            <AlertDialog.Root
              open={isClearReadOpen}
              onOpenChange={(open) => {
                if (isClearingRead) return;
                if (open) setClearReadFailed(false);
                setIsClearReadOpen(open);
              }}
            >
              <div className="relative hidden md:block">
                <button
                  ref={notificationsButtonRef}
                  type="button"
                  aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
                  aria-haspopup="dialog"
                  aria-expanded={showNotifications}
                  onClick={() => setShowNotifications(!showNotifications)}
                  className="motion-hover relative flex size-9 items-center justify-center rounded-lg border border-border text-muted hover:bg-surface-hover hover:text-foreground"
                >
                  <Bell size={16} strokeWidth={1.5} aria-hidden="true" />
                  {unreadCount > 0 && (
                    <span aria-hidden="true" className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-ribbon font-mono text-[10px] font-medium text-ribbon-foreground ring-2 ring-surface tabular-nums">
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>
                {showNotifications && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setShowNotifications(false)} />
                    <ErrorBoundary title="Notifications could not load" className="m-2" message="Notifications panel hit an unexpected problem.">
                      <div
                        role="dialog"
                        aria-label="Notifications"
                        aria-modal="false"
                        className="animate-in slide-in-from-top-2 motion-dropdown absolute top-11 -right-2 z-50 w-[320px] max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-surface shadow-[0_8px_24px_rgba(17,17,19,0.08)] sm:right-0 sm:w-80"
                      >
                        <div className="flex items-center justify-between border-b border-border px-4 py-3">
                          <p className="text-sm font-medium text-foreground">Notifications</p>
                          <div className="flex items-center gap-2">
                            {notifications.some((n) => n.is_read) && (
                              <AlertDialog.Trigger asChild>
                                <button
                                  ref={clearReadButtonRef}
                                  type="button"
                                  aria-label="Clear read notifications"
                                  className="text-xs font-medium text-destructive transition-opacity hover:opacity-80"
                                >Clear read</button>
                              </AlertDialog.Trigger>
                            )}
                            {unreadCount > 0 && <span className="font-mono text-xs text-ribbon-text tabular-nums">{unreadCount} new</span>}
                          </div>
                        </div>
                        <div className="max-h-80 space-y-1 overflow-y-auto p-2">
                          {notifications.length === 0 ? (
                            <p className="p-4 text-center text-sm text-muted">You are all caught up</p>
                          ) : (
                            notifications.map((notif) => (
                              <div key={notif.id} onClick={() => handleMarkAsRead(notif.id, notif.is_read ?? false)} className={`flex cursor-pointer flex-col gap-1 rounded-lg p-3 transition-colors hover:bg-surface-hover ${!notif.is_read ? "bg-accent" : ""}`}>
                                <div className="flex items-start justify-between gap-2">
                                  <p className={`text-sm ${!notif.is_read ? "font-medium text-foreground" : "text-muted"}`}>{notif.title}</p>
                                  {!notif.is_read ? <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-ribbon" /> : <CheckCheck size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-subtle" />}
                                </div>
                                <p className="text-xs leading-relaxed text-muted">{notif.message}</p>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </ErrorBoundary>
                  </>
                )}
              </div>
              <AlertDialog.Portal>
                <AlertDialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
                <AlertDialog.Content
                  className="motion-modal fixed top-1/2 left-1/2 z-50 grid w-11/12 max-w-md -translate-1/2 gap-4 rounded-2xl border border-border bg-surface p-6 shadow-lg"
                  onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    (clearReadButtonRef.current ?? notificationsButtonRef.current)?.focus();
                  }}
                >
                  <AlertDialog.Title className="text-lg font-medium text-foreground">Clear read notifications?</AlertDialog.Title>
                  <AlertDialog.Description className="text-sm text-muted">
                    This permanently removes all notifications you’ve read.
                  </AlertDialog.Description>
                  {clearReadFailed && <p role="alert" className="text-sm text-destructive">Could not clear read notifications. Try again.</p>}
                  <div className="flex flex-wrap justify-end gap-2">
                    <AlertDialog.Cancel asChild>
                      <button type="button" disabled={isClearingRead} className="motion-hover motion-active rounded-lg border border-border bg-surface-hover px-4 py-2 text-sm font-medium text-foreground disabled:opacity-50">
                        Cancel
                      </button>
                    </AlertDialog.Cancel>
                    <AlertDialog.Action asChild>
                      <button
                        type="button"
                        aria-disabled={isClearingRead}
                        onClick={(event) => {
                          event.preventDefault();
                          void clearReadNotifications();
                        }}
                        className="motion-hover motion-active rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:opacity-90 aria-disabled:opacity-50"
                      >
                        {isClearingRead ? "Clearing…" : "Clear read"}
                      </button>
                    </AlertDialog.Action>
                  </div>
                </AlertDialog.Content>
              </AlertDialog.Portal>
            </AlertDialog.Root>
          )}

          {(isAdmin || isStudent) ? (
            <div className="flex items-center gap-2.5">
              <DiscoveryTooltip featureKey="upload_button" text="Share your notes and help others" side="bottom" align="end">
                <button
                  aria-label="Upload a document"
                  onClick={() => {
                    if (isAdmin || userProfile.full_name) {
                      setShowUploadForm(true);
                    } else {
                      setShowProfileGate(true);
                    }
                  }}
                  className="motion-hover motion-active flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 sm:px-3.5"
                >
                  <Plus size={15} strokeWidth={1.75} aria-hidden="true" /> <span>Upload</span>
                </button>
              </DiscoveryTooltip>
              <div className="hidden sm:block">
                <ProfileDropdown userName={uploadedBy || (isAdmin ? "Admin" : "Student")} userEmail={currentUserEmail} isAdmin={isAdmin} onLogout={handleLogout} />
              </div>
            </div>
          ) : (
            <DiscoveryTooltip featureKey="upload_button" text="Share your notes and help others" side="bottom" align="end">
              <button
                aria-label="Upload a document"
                onClick={() => openAuthPrompt("upload")}
                className="motion-hover motion-active flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 sm:px-3.5"
              >
                <Plus size={15} strokeWidth={1.75} aria-hidden="true" /> <span>Upload</span>
              </button>
            </DiscoveryTooltip>
          )}
        </div>
        <CommandPalette open={isCommandOpen} onOpenChange={setIsCommandOpen} isMac={isMac} />
      </div>
    </header>
  );
};

