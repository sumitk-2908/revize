import Link from "next/link";
import { getUserInitials } from "@/components/layout/utils";


interface ProfileSidebarCardProps {
  userName: string;
  role: string;
  isAdmin?: boolean;
}

export default function ProfileSidebarCard({ userName, role, isAdmin = false }: ProfileSidebarCardProps) {
  const initials = getUserInitials(userName, isAdmin || role === "Administrator");

  return (
    <div className="animate-fade-up mt-auto pt-4 pb-2">
      <Link 
        href="/profile"
        className="motion-hover motion-active flex items-center gap-3 rounded-xl border border-border bg-surface-hover p-2 hover:bg-surface"
      >
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
          {initials}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{userName}</p>
          <p className="truncate text-xs text-subtle">{role}</p>
        </div>

      </Link>
    </div>
  );
}