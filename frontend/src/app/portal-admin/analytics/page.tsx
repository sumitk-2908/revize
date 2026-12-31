"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/app/lib/api/core";
import { FileText, Download, ShieldAlert, CheckCircle, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { z } from "zod";
import { InlineSpinner } from "@/components/layout/SharedLayouts";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import AiUsagePanel from "./AiUsagePanel";

const analyticsStats = z.object({
  totalDocs: z.number(),
  approvedDocs: z.number(),
  pendingDocs: z.number(),
  rejectedDocs: z.number(),
  totalDownloads: z.number(),
  totalViews: z.number(),
  totalFlags: z.number(),
});

function AdminAnalyticsContent() {
  const [stats, setStats] = useState<z.infer<typeof analyticsStats> | null>();

  useEffect(() => {
    const controller = new AbortController();
    async function fetchAnalytics() {
      try {
        const { data, error } = await supabase.rpc("get_admin_analytics_stats").abortSignal(controller.signal);
        const parsed = analyticsStats.safeParse(data);
        if (!controller.signal.aborted) {
          setStats(!error && parsed.success ? parsed.data : null);
        }
      } catch {
        if (!controller.signal.aborted) setStats(null);
      }
    }
    void fetchAnalytics();
    return () => controller.abort();
  }, []);

  return (
    <div className="animate-fade-up mx-auto w-full max-w-6xl space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/subject/admin/inbox" className="motion-hover inline-flex items-center gap-2 text-xs font-medium text-muted hover:text-foreground">
          <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /> Back to inbox
        </Link>
        <Link href="/subject/admin/subjects" className="motion-hover inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground hover:bg-surface-hover">
          Manage content
        </Link>
      </div>

      <header className="border-b border-border pb-5">
        <h1 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground sm:text-4xl">Analytics dashboard</h1>
        <p className="mt-1 text-sm text-muted sm:text-base">Platform-wide metrics and content health.</p>
      </header>

      {stats ? <ContentMetrics stats={stats} /> : (
        <div className="rounded-2xl border border-border bg-surface p-6">
          {stats === undefined
            ? <InlineSpinner label="Loading content analytics..." size={24} />
            : <p role="status" className="font-semibold">Content analytics are unavailable.</p>}
        </div>
      )}
      <AiUsagePanel />
    </div>
  );
}

function ContentMetrics({ stats }: { stats: z.infer<typeof analyticsStats> }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex items-center gap-2 text-muted">
            <FileText size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="text-xs font-medium sm:text-sm">Total documents</span>
          </div>
          <p className="mt-3 text-2xl font-medium tracking-[-0.02em] text-foreground tabular-nums sm:text-3xl">{stats.totalDocs}</p>
        </div>
        
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex items-center gap-2 text-success">
            <CheckCircle size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="text-xs font-medium sm:text-sm">Approved</span>
          </div>
          <p className="mt-3 text-2xl font-medium tracking-[-0.02em] text-foreground tabular-nums sm:text-3xl">{stats.approvedDocs}</p>
        </div>
        
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex items-center gap-2 text-warning">
            <ShieldAlert size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="text-xs font-medium sm:text-sm">Pending review</span>
          </div>
          <p className="mt-3 text-2xl font-medium tracking-[-0.02em] text-foreground tabular-nums sm:text-3xl">{stats.pendingDocs}</p>
        </div>
        
        <div className="rounded-xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex items-center gap-2 text-foreground">
            <Download size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="text-xs font-medium sm:text-sm">Total downloads</span>
          </div>
          <p className="mt-3 text-2xl font-medium tracking-[-0.02em] text-foreground tabular-nums sm:text-3xl">{stats.totalDownloads}</p>
        </div>
      </div>
      
      <div className="mt-6 grid gap-3 sm:grid-cols-2 sm:gap-4">
         <div className="rounded-xl border border-border bg-surface p-5">
           <h3 className="text-sm font-medium text-foreground">Content engagement</h3>
           <div className="mt-4 space-y-3">
             <div className="flex items-center justify-between border-b border-border pb-2">
               <span className="text-sm text-muted">Total views</span>
               <span className="font-medium text-foreground tabular-nums">{stats.totalViews}</span>
             </div>
           </div>
         </div>
         
         <div className="rounded-xl border border-destructive/20 bg-surface p-5">
           <h3 className="text-sm font-medium text-foreground">Moderation health</h3>
           <div className="mt-4 space-y-3">
             <div className="flex items-center justify-between border-b border-border pb-2">
               <span className="text-sm text-muted">Total flags</span>
               <span className="font-medium text-destructive tabular-nums">{stats.totalFlags}</span>
             </div>
             <div className="flex items-center justify-between border-b border-border pb-2">
               <span className="text-sm text-muted">Rejected documents</span>
               <span className="font-medium text-foreground tabular-nums">{stats.rejectedDocs}</span>
             </div>
           </div>
         </div>
      </div>
    </>
  );
}

export default function AdminAnalyticsRoute() {
  return (
    <ErrorBoundary
      title="Analytics could not load"
      message="The analytics dashboard ran into a problem."
    >
      <AdminAnalyticsContent />
    </ErrorBoundary>
  );
}
