"use client";

import { useState } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { Home, User, Bookmark, Menu, X, Upload, Clock, LogOut, Inbox, ClipboardList, Moon, Sun, Bell, CheckCheck, BarChart2, MessagesSquare } from "lucide-react";
import { useSidebar } from "@/app/context/SidebarContext";
import { useAuth } from "@/app/context/AuthContext";
import { useTheme } from "@/app/context/ThemeContext";
import { useNotifications } from "@/app/context/NotificationsContext";

const tileClassName = "motion-hover motion-active flex items-center gap-2 rounded-2xl border border-border bg-surface-hover p-3 text-sm font-medium text-foreground transition-colors hover:bg-accent sm:gap-3 sm:p-4";

export const MobileNav = () => {
  const { pathname, showMobileMenu, setShowMobileMenu } = useSidebar();
  const { isAdmin, isStudent, openAuthPrompt, handleLogout } = useAuth();
  const { isDarkMode, toggleTheme, mounted } = useTheme();
  const { unreadCount, showNotifications, setShowNotifications, notifications, handleMarkAsRead } = useNotifications();
  const [isSignOutModalOpen, setIsSignOutModalOpen] = useState(false);
  const isSignedIn = isAdmin || isStudent;

  return (
    <>
      <Dialog.Root open={showMobileMenu} onOpenChange={setShowMobileMenu}>
        <nav
          aria-label="Mobile navigation"
          className="pb-safe fixed inset-x-0 bottom-0 z-40 flex h-[64px] items-center justify-around border-t border-border bg-surface px-2 lg:hidden"
        >
          <Link
            href="/"
            onClick={() => setShowMobileMenu(false)}
            aria-current={pathname === "/" ? "page" : undefined}
            className={`flex min-w-[64px] flex-col items-center justify-center gap-1 rounded-lg p-2 transition-colors ${pathname === "/" ? "bg-accent text-foreground" : "text-muted hover:bg-surface-hover"}`}
          >
            <Home size={20} strokeWidth={1.5} aria-hidden="true" /><span className="text-xs font-medium">Subjects</span>
          </Link>

          {isSignedIn ? (
            <Link
              href="/profile"
              onClick={() => setShowMobileMenu(false)}
              aria-current={pathname === "/profile" ? "page" : undefined}
              className={`flex min-w-[64px] flex-col items-center justify-center gap-1 rounded-lg p-2 transition-colors ${pathname === "/profile" ? "bg-accent text-foreground" : "text-muted hover:bg-surface-hover"}`}
            >
              <User size={20} strokeWidth={1.5} aria-hidden="true" /><span className="text-xs font-medium">Profile</span>
            </Link>
          ) : (
            <button type="button" onClick={() => openAuthPrompt("profile")} className="flex min-w-[64px] flex-col items-center justify-center gap-1 rounded-lg p-2 text-muted transition-colors hover:bg-surface-hover">
              <User size={20} strokeWidth={1.5} aria-hidden="true" /><span className="text-xs font-medium">Profile</span>
            </button>
          )}

          {isSignedIn ? (
            <Link
              href="/bookmarks"
              onClick={() => setShowMobileMenu(false)}
              aria-current={pathname === "/bookmarks" ? "page" : undefined}
              className={`flex min-w-[64px] flex-col items-center justify-center gap-1 rounded-lg p-2 transition-colors ${pathname === "/bookmarks" ? "bg-accent text-foreground" : "text-muted hover:bg-surface-hover"}`}
            >
              <Bookmark size={20} strokeWidth={1.5} className={pathname === "/bookmarks" ? "fill-ribbon text-ribbon" : ""} aria-hidden="true" /><span className="text-xs font-medium">Bookmarks</span>
            </Link>
          ) : (
            <button type="button" onClick={() => openAuthPrompt("sidebarBookmark")} className="flex min-w-[64px] flex-col items-center justify-center gap-1 rounded-lg p-2 text-muted transition-colors hover:bg-surface-hover">
              <Bookmark size={20} strokeWidth={1.5} aria-hidden="true" /><span className="text-xs font-medium">Bookmarks</span>
            </button>
          )}

          {/* "More" button — opens the bottom sheet */}
          <Dialog.Trigger
            type="button"
            aria-label="Open more options menu"
            className={`flex min-w-[64px] flex-col items-center justify-center gap-1 rounded-lg p-2 transition-colors ${showMobileMenu ? "bg-accent text-foreground" : "text-muted hover:bg-surface-hover"}`}
          >
            <Menu size={20} strokeWidth={1.5} aria-hidden="true" /><span className="text-xs font-medium">More</span>
          </Dialog.Trigger>
        </nav>

        <Dialog.Portal>
          <Dialog.Overlay className="motion-modal fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm lg:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            className="motion-sidebar-sheet fixed inset-x-0 bottom-0 z-[61] max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border-t border-border bg-surface p-6 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] shadow-2xl lg:hidden"
          >
            <div className="mb-6 flex items-center justify-between">
              <Dialog.Title className="text-xl font-medium text-foreground">More options</Dialog.Title>
              <Dialog.Close asChild>
                <button aria-label="Close menu" className="rounded-lg bg-surface-hover p-2 text-muted hover:text-foreground">
                  <X size={18} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>

            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3">
                {isAdmin && (
                  <Dialog.Close asChild>
                    <Link href="/subject/admin/inbox" className={`${tileClassName} col-span-2 justify-center`}>
                      <Inbox size={20} strokeWidth={1.5} aria-hidden="true" /> Approval inbox
                    </Link>
                  </Dialog.Close>
                )}
                <Dialog.Close asChild>
                  <Link href="/discussions" aria-current={pathname === "/discussions" ? "page" : undefined} className={tileClassName}>
                    <MessagesSquare size={20} strokeWidth={1.5} className="shrink-0" aria-hidden="true" /> Discussions
                  </Link>
                </Dialog.Close>
                <Dialog.Close asChild>
                  <Link href="/recent-uploads" className={tileClassName}>
                    <Upload size={20} strokeWidth={1.5} className="shrink-0" aria-hidden="true" /> Recent uploads
                  </Link>
                </Dialog.Close>
                <Dialog.Close asChild>
                  <Link href="/continue-studying" className={tileClassName}>
                    <Clock size={20} strokeWidth={1.5} className="shrink-0" aria-hidden="true" /> Continue studying
                  </Link>
                </Dialog.Close>
                <Dialog.Close asChild>
                  <Link href="/requests" className={tileClassName}>
                    <ClipboardList size={20} strokeWidth={1.5} aria-hidden="true" /> Requests
                  </Link>
                </Dialog.Close>
                <Dialog.Close asChild>
                  <Link href="/analytics" className={tileClassName}>
                    <BarChart2 size={20} strokeWidth={1.5} aria-hidden="true" /> Analytics
                  </Link>
                </Dialog.Close>
              </div>

              <div className="space-y-3 border-t border-border pt-5">
                <p className="text-xs font-medium text-subtle">Preferences</p>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className={`${tileClassName} w-full justify-between`}
                >
                  <span className="flex items-center gap-3">
                    {mounted && isDarkMode ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
                    {mounted && isDarkMode ? "Light mode" : "Dark mode"}
                  </span>
                  <span className="text-xs text-muted">Theme</span>
                </button>
                {isSignedIn && (
                  <button
                    type="button"
                    onClick={() => setShowNotifications(!showNotifications)}
                    aria-expanded={showNotifications}
                    className={`${tileClassName} w-full justify-between`}
                  >
                    <span className="flex items-center gap-3"><Bell size={20} aria-hidden="true" /> Notifications</span>
                    {unreadCount > 0 && <span className="rounded-full bg-ribbon px-2 py-0.5 font-mono text-xs text-ribbon-foreground tabular-nums">{unreadCount > 9 ? "9+" : unreadCount}</span>}
                  </button>
                )}
                {showNotifications && isSignedIn && (
                  <div role="dialog" aria-label="Notifications" className="max-h-64 space-y-1 overflow-y-auto rounded-2xl border border-border bg-surface p-2">
                    {notifications.length === 0 ? <p className="p-4 text-center text-xs text-muted">All caught up</p> : notifications.map((notif) => (
                      <button type="button" key={notif.id} onClick={() => handleMarkAsRead(notif.id, notif.is_read ?? false)} className={`flex w-full cursor-pointer flex-col gap-1 rounded-xl p-3 text-left transition-colors hover:bg-surface-hover ${!notif.is_read ? "bg-accent/50" : ""}`}>
                        <span className="flex items-start justify-between gap-2"><span className={`text-xs font-medium ${!notif.is_read ? "text-foreground" : "text-muted"}`}>{notif.title}</span>{!notif.is_read ? <span className="mt-1 size-2 shrink-0 rounded-full bg-ribbon" /> : <CheckCheck size={12} className="mt-0.5 shrink-0 text-success" />}</span>
                        <span className="text-xs leading-tight text-muted">{notif.message}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {isSignedIn && (
                <div className="border-t border-border pt-6">
                  <button
                    type="button"
                    onClick={() => { setIsSignOutModalOpen(true); setShowMobileMenu(false); }}
                    className="motion-hover motion-active flex w-full items-center justify-center gap-2 rounded-2xl border border-border bg-surface-hover py-3.5 text-sm font-medium text-destructive transition-colors hover:bg-accent"
                  >
                    <LogOut size={18} strokeWidth={1.5} aria-hidden="true" /> Sign out
                  </button>
                </div>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* ── Sign Out confirmation dialog ────────────────────── */}
      <Dialog.Root open={isSignOutModalOpen} onOpenChange={setIsSignOutModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="motion-modal fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm" />
          <Dialog.Content className="motion-modal fixed left-[50%] top-[50%] z-[101] w-full max-w-sm translate-x-[-50%] translate-y-[-50%] rounded-2xl border border-border bg-surface p-6 shadow-2xl">
            <Dialog.Title className="mb-2 text-xl font-medium text-foreground">Sign out</Dialog.Title>
            <Dialog.Description className="mb-6 text-sm font-medium text-muted">
              Are you sure you want to sign out? You will need to sign back in to access your bookmarks and history.
            </Dialog.Description>
            <div className="flex gap-3">
              <Dialog.Close asChild>
                <button className="flex-1 rounded-xl border border-border bg-surface-hover py-2.5 text-sm font-medium text-foreground transition-colors hover:opacity-80">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                onClick={() => {
                  handleLogout();
                  window.location.href = "/";
                }}
                className="flex-1 rounded-xl bg-destructive py-2.5 text-sm font-medium text-destructive-foreground transition-colors hover:opacity-90"
              >
                Confirm
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
};
