"use client";

import Link from "next/link";
import { Home, Inbox, Clock, Bookmark, Upload, ClipboardList, BarChart2 } from "lucide-react";
import { useSidebar } from "@/app/context/SidebarContext";
import { useAuth } from "@/app/context/AuthContext";
import ProfileSidebarCard from "@/components/profile/ProfileSidebarCard";

export const SidebarNavigation = () => {
  const { sidebarCollapsed, pathname, pendingCount } = useSidebar();
  const { isAdmin, isStudent, openAuthPrompt } = useAuth();

  const rowBase = "motion-hover motion-active flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium";
  const activeClass = "bg-accent text-foreground";
  const idleClass = "text-muted hover:bg-surface-hover hover:text-foreground";

  return (
    <div className="flex-1 space-y-6">
      <div>
        {!sidebarCollapsed && <p className="px-2.5 pb-2 text-xs font-medium text-subtle">Browse</p>}
        <div className="space-y-1">
          <Link
            href="/"
            title={sidebarCollapsed ? "Subjects" : undefined}
            className={`${rowBase} ${pathname === "/" ? activeClass : idleClass}`}
          >
            <Home size={16} strokeWidth={1.5} aria-hidden="true" className={pathname === "/" ? "text-foreground" : "text-subtle"} />
            {!sidebarCollapsed && <span className="truncate">Subjects</span>}
          </Link>

          {isAdmin && (
            <Link
              href="/subject/admin/inbox"
              title={sidebarCollapsed ? "Approval inbox" : undefined}
              className={`${rowBase} ${pathname === "/subject/admin/inbox" ? activeClass : idleClass}`}
            >
              <Inbox size={16} strokeWidth={1.5} aria-hidden="true" className={pathname === "/subject/admin/inbox" ? "text-foreground" : "text-subtle"} />
              {!sidebarCollapsed && <span className="flex-1 truncate">Approval inbox</span>}
              {!sidebarCollapsed && pendingCount > 0 && (
                <span className="font-mono text-xs text-ribbon-text tabular-nums">{pendingCount}</span>
              )}
            </Link>
          )}
        </div>
      </div>

      <div>
        {!sidebarCollapsed && <p className="px-2.5 pb-2 text-xs font-medium text-subtle">Library</p>}
        <div className="space-y-1">
          {(isAdmin || isStudent) ? (
            <Link
              href="/continue-studying"
              title={sidebarCollapsed ? "Continue studying" : undefined}
              className={`${rowBase} ${pathname === "/continue-studying" ? activeClass : idleClass}`}
            >
              <Clock size={16} strokeWidth={1.5} aria-hidden="true" className={pathname === "/continue-studying" ? "text-foreground" : "text-subtle"} />
              {!sidebarCollapsed && <span className="truncate">Continue studying</span>}
            </Link>
          ) : (
            <button
              type="button"
              title={sidebarCollapsed ? "Continue studying" : undefined}
              onClick={() => openAuthPrompt("continueStudying")}
              className={`${rowBase} ${idleClass}`}
            >
              <Clock size={16} strokeWidth={1.5} aria-hidden="true" className="text-subtle" />
              {!sidebarCollapsed && <span className="truncate">Continue studying</span>}
            </button>
          )}

          {(isAdmin || isStudent) ? (
            <Link
              href="/bookmarks"
              title={sidebarCollapsed ? "Bookmarks" : undefined}
              className={`${rowBase} ${pathname === "/bookmarks" ? activeClass : idleClass}`}
            >
              <Bookmark
                size={16}
                strokeWidth={1.5}
                aria-hidden="true"
                className={pathname === "/bookmarks" ? "fill-ribbon text-ribbon" : "text-subtle"}
              />
              {!sidebarCollapsed && <span className="truncate">Bookmarks</span>}
            </Link>
          ) : (
            <button
              type="button"
              title={sidebarCollapsed ? "Bookmarks" : undefined}
              onClick={() => openAuthPrompt("sidebarBookmark")}
              className={`${rowBase} ${idleClass}`}
            >
              <Bookmark size={16} strokeWidth={1.5} aria-hidden="true" className="text-subtle" />
              {!sidebarCollapsed && <span className="truncate">Bookmarks</span>}
            </button>
          )}

          <Link
            href="/recent-uploads"
            title={sidebarCollapsed ? "Recent uploads" : undefined}
            className={`${rowBase} ${pathname === "/recent-uploads" ? activeClass : idleClass}`}
          >
            <Upload size={16} strokeWidth={1.5} aria-hidden="true" className={pathname === "/recent-uploads" ? "text-foreground" : "text-subtle"} />
            {!sidebarCollapsed && <span className="truncate">Recent uploads</span>}
          </Link>

          {/* Public board: signed-out students can read demand, so this stays a plain link. */}
          <Link
            href="/requests"
            title={sidebarCollapsed ? "Requests" : undefined}
            className={`${rowBase} ${pathname === "/requests" ? activeClass : idleClass}`}
          >
            <ClipboardList size={16} strokeWidth={1.5} aria-hidden="true" className={pathname === "/requests" ? "text-foreground" : "text-subtle"} />
            {!sidebarCollapsed && <span className="truncate">Requests</span>}
          </Link>
        </div>
      </div>

      <div className="border-t border-border pt-4">
        <Link
          href="/analytics"
          title={sidebarCollapsed ? "Analytics" : undefined}
          className={`${rowBase} ${pathname === "/analytics" ? activeClass : idleClass}`}
        >
          <BarChart2 size={16} strokeWidth={1.5} aria-hidden="true" className={pathname === "/analytics" ? "text-foreground" : "text-subtle"} />
          {!sidebarCollapsed && <span className="truncate">Analytics</span>}
        </Link>
      </div>
    </div>
  );
};

export const SidebarFooter = () => {
  const { sidebarCollapsed } = useSidebar();
  const { isAdmin, isStudent, userProfile, uploadedBy } = useAuth();

  if (sidebarCollapsed) return null;

  let roleDisplay = "Student account";
  if (isAdmin) {
    roleDisplay = "Administrator";
  } else if (userProfile) {
    if (userProfile.academic_year && userProfile.preferred_branch) {
      roleDisplay = `${userProfile.academic_year} · ${userProfile.preferred_branch}`;
    } else if (userProfile.preferred_branch) {
      roleDisplay = userProfile.preferred_branch;
    } else if (userProfile.academic_year) {
      roleDisplay = userProfile.academic_year;
    }
  }

  return (
    <div className="mt-auto flex flex-col pt-4">
      {(isAdmin || isStudent) && (
        <ProfileSidebarCard userName={uploadedBy || (isAdmin ? "Admin" : "Student")} role={roleDisplay} isAdmin={isAdmin} />
      )}
      <div className="mt-3 space-y-0.5 border-t border-border px-2.5 pt-3 font-mono text-xs text-subtle">
        <p>Revize v1.6</p>
        <p>© {new Date().getFullYear()}</p>
      </div>
    </div>
  );
};

export const Sidebar = () => {
  const { sidebarCollapsed } = useSidebar();

  return (
    <aside aria-label="Main Desktop Navigation" className={`motion-sidebar sticky top-[60px] hidden h-[calc(100vh-60px)] shrink-0 flex-col overflow-hidden border-r border-border bg-background lg:flex ${sidebarCollapsed ? "w-16" : "w-[240px]"}`}>
      <div className={`sidebar-scroll flex min-h-0 flex-1 flex-col overflow-y-auto py-5 ${sidebarCollapsed ? "px-2" : "px-4"}`}>
        <SidebarNavigation />
        <SidebarFooter />
      </div>
    </aside>
  );
};
