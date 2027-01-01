"use client";

import Link from "next/link";
import { Home, Inbox, Clock, Bookmark, Upload, ClipboardList, BarChart2, MessagesSquare, type LucideIcon } from "lucide-react";
import { useSidebar } from "@/app/context/SidebarContext";
import { useAuth } from "@/app/context/AuthContext";
import ProfileSidebarCard from "@/components/profile/ProfileSidebarCard";

function SidebarIcon({ icon: Icon, className = "text-subtle" }: { icon: LucideIcon; className?: string }) {
  return (
    <span className="flex w-14 shrink-0 items-center justify-center">
      <Icon size={16} strokeWidth={1.5} aria-hidden="true" className={className} />
    </span>
  );
}

export const SidebarNavigation = () => {
  const { sidebarCollapsed, pathname, pendingCount } = useSidebar();
  const { isAdmin, isStudent, openAuthPrompt } = useAuth();

  const rowBase = "motion-hover motion-active flex h-9 w-full items-center rounded-lg text-sm font-medium";
  const activeClass = "bg-accent text-foreground";
  const idleClass = "text-muted hover:bg-surface-hover hover:text-foreground";

  return (
    <div className="flex-1 space-y-6">
      <div>
        {!sidebarCollapsed && <p className="px-5 pb-2 text-xs font-medium text-subtle">Browse</p>}
        <div className="space-y-1">
          <Link
            href="/"
            title={sidebarCollapsed ? "Subjects" : undefined}
            aria-current={pathname === "/" ? "page" : undefined}
            className={`${rowBase} ${pathname === "/" ? activeClass : idleClass}`}
          >
            <SidebarIcon icon={Home} className={pathname === "/" ? "text-foreground" : undefined} />
            {!sidebarCollapsed && <span className="truncate">Subjects</span>}
          </Link>

          <Link
            href="/discussions"
            title={sidebarCollapsed ? "Discussions" : undefined}
            aria-current={pathname === "/discussions" ? "page" : undefined}
            className={`${rowBase} ${pathname === "/discussions" ? activeClass : idleClass}`}
          >
            <SidebarIcon icon={MessagesSquare} className={pathname === "/discussions" ? "text-foreground" : undefined} />
            {!sidebarCollapsed && <span className="truncate">Discussions</span>}
          </Link>

          {isAdmin && (
            <Link
              href="/subject/admin/inbox"
              title={sidebarCollapsed ? "Approval inbox" : undefined}
              className={`${rowBase} ${pathname === "/subject/admin/inbox" ? activeClass : idleClass}`}
            >
              <SidebarIcon icon={Inbox} className={pathname === "/subject/admin/inbox" ? "text-foreground" : undefined} />
              {!sidebarCollapsed && <span className="flex-1 truncate">Approval inbox</span>}
              {!sidebarCollapsed && pendingCount > 0 && (
                <span className="ml-2 pr-2 font-mono text-xs text-ribbon-text tabular-nums">{pendingCount}</span>
              )}
            </Link>
          )}
        </div>
      </div>

      <div>
        {!sidebarCollapsed && <p className="px-5 pb-2 text-xs font-medium text-subtle">Library</p>}
        <div className="space-y-1">
          {(isAdmin || isStudent) ? (
            <Link
              href="/continue-studying"
              title={sidebarCollapsed ? "Continue studying" : undefined}
              className={`${rowBase} ${pathname === "/continue-studying" ? activeClass : idleClass}`}
            >
              <SidebarIcon icon={Clock} className={pathname === "/continue-studying" ? "text-foreground" : undefined} />
              {!sidebarCollapsed && <span className="truncate">Continue studying</span>}
            </Link>
          ) : (
            <button
              type="button"
              title={sidebarCollapsed ? "Continue studying" : undefined}
              onClick={() => openAuthPrompt("continueStudying")}
              className={`${rowBase} ${idleClass}`}
            >
              <SidebarIcon icon={Clock} />
              {!sidebarCollapsed && <span className="truncate">Continue studying</span>}
            </button>
          )}

          {(isAdmin || isStudent) ? (
            <Link
              href="/bookmarks"
              title={sidebarCollapsed ? "Bookmarks" : undefined}
              className={`${rowBase} ${pathname === "/bookmarks" ? activeClass : idleClass}`}
            >
              <SidebarIcon icon={Bookmark} className={pathname === "/bookmarks" ? "fill-ribbon text-ribbon" : undefined} />
              {!sidebarCollapsed && <span className="truncate">Bookmarks</span>}
            </Link>
          ) : (
            <button
              type="button"
              title={sidebarCollapsed ? "Bookmarks" : undefined}
              onClick={() => openAuthPrompt("sidebarBookmark")}
              className={`${rowBase} ${idleClass}`}
            >
              <SidebarIcon icon={Bookmark} />
              {!sidebarCollapsed && <span className="truncate">Bookmarks</span>}
            </button>
          )}

          <Link
            href="/recent-uploads"
            title={sidebarCollapsed ? "Recent uploads" : undefined}
            className={`${rowBase} ${pathname === "/recent-uploads" ? activeClass : idleClass}`}
          >
            <SidebarIcon icon={Upload} className={pathname === "/recent-uploads" ? "text-foreground" : undefined} />
            {!sidebarCollapsed && <span className="truncate">Recent uploads</span>}
          </Link>

          {/* Public board: signed-out students can read demand, so this stays a plain link. */}
          <Link
            href="/requests"
            title={sidebarCollapsed ? "Requests" : undefined}
            className={`${rowBase} ${pathname === "/requests" ? activeClass : idleClass}`}
          >
            <SidebarIcon icon={ClipboardList} className={pathname === "/requests" ? "text-foreground" : undefined} />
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
          <SidebarIcon icon={BarChart2} className={pathname === "/analytics" ? "text-foreground" : undefined} />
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
    <div className="mt-auto flex flex-col pt-4 pl-4">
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
    <aside aria-label="Main Desktop Navigation" className={`motion-sidebar sticky top-[60px] hidden h-[calc(100vh-60px)] shrink-0 flex-col overflow-hidden bg-background after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-border lg:flex ${sidebarCollapsed ? "w-14" : "w-[240px]"}`}>
      <div className={`flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto py-5 ${sidebarCollapsed ? "scrollbar-none" : "sidebar-scroll pr-4"}`}>
        <SidebarNavigation />
        <SidebarFooter />
      </div>
    </aside>
  );
};
