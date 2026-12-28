"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/app/lib/api/core";
import { BarChart2, FileText, Download, ShieldAlert, CheckCircle, ArrowLeft } from "lucide-react";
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
    <main className="animate-fade-up mx-auto w-full max-w-6xl space-y-6 pb-12">
      <div className="flex items-center justify-between">
        <Link href="/subject/admin/inbox" className="motion-hover inline-flex items-center gap-2 text-xs font-semibold text-muted hover:text-primary">
          <ArrowLeft size={14} /> Back to Inbox
        </Link>
        <Link href="/subject/admin/subjects" className="motion-hover inline-flex items-center gap-2 rounded-xl bg-primary/10 px-4 py-2 text-xs font-bold text-primary hover:bg-primary/20">
          Manage Content
        </Link>
      </div>

      <section className="premium-transition flex items-center gap-4 rounded-3xl border border-primary/20 bg-primary/5 p-6">
        <div className="premium-transition flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <BarChart2 size={24} />
        </div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Analytics Dashboard</h1>
          <p className="mt-0.5 text-xs font-semibold tracking-wider text-primary">
            Platform-wide metrics and content health.
          </p>
        </div>
      </section>

      {stats ? <ContentMetrics stats={stats} /> : (
        <div className="rounded-2xl border border-border bg-surface p-6">
          {stats === undefined
            ? <InlineSpinner label="Loading content analytics..." size={24} />
            : <p role="status" className="font-semibold">Content analytics are unavailable.</p>}
        </div>
      )}
      <AiUsagePanel />
    </main>
  );
}

function ContentMetrics({ stats }: { stats: z.infer<typeof analyticsStats> }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
          <div className="flex items-center gap-3 text-muted">
            <FileText size={20} />
            <span className="text-sm font-bold">Total Documents</span>
          </div>
          <p className="mt-4 text-3xl font-extrabold text-foreground">{stats.totalDocs}</p>
        </div>
        
        <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
          <div className="flex items-center gap-3 text-success">
            <CheckCircle size={20} />
            <span className="text-sm font-bold">Approved</span>
          </div>
          <p className="mt-4 text-3xl font-extrabold text-foreground">{stats.approvedDocs}</p>
        </div>
        
        <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
          <div className="flex items-center gap-3 text-warning">
            <ShieldAlert size={20} />
            <span className="text-sm font-bold">Pending Review</span>
          </div>
          <p className="mt-4 text-3xl font-extrabold text-foreground">{stats.pendingDocs}</p>
        </div>
        
        <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
          <div className="flex items-center gap-3 text-primary">
            <Download size={20} />
            <span className="text-sm font-bold">Total Downloads</span>
          </div>
          <p className="mt-4 text-3xl font-extrabold text-foreground">{stats.totalDownloads}</p>
        </div>
      </div>
      
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
         <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
           <h3 className="text-lg font-bold text-foreground">Content Engagement</h3>
           <div className="mt-4 space-y-4">
             <div className="flex items-center justify-between border-b border-border pb-2">
               <span className="text-sm text-muted">Total Views</span>
               <span className="font-bold text-foreground">{stats.totalViews}</span>
             </div>
             <div className="flex items-center justify-between border-b border-border pb-2">
               <span className="text-sm text-muted">Total Downloads</span>
               <span className="font-bold text-foreground">{stats.totalDownloads}</span>
             </div>
           </div>
         </div>
         
         <div className="rounded-2xl border border-destructive/20 bg-surface p-6 shadow-sm">
           <h3 className="text-lg font-bold text-foreground">Moderation Health</h3>
           <div className="mt-4 space-y-4">
             <div className="flex items-center justify-between border-b border-border pb-2">
               <span className="text-sm text-muted">Total Flags</span>
               <span className="font-bold text-destructive">{stats.totalFlags}</span>
             </div>
             <div className="flex items-center justify-between border-b border-border pb-2">
               <span className="text-sm text-muted">Rejected Documents</span>
               <span className="font-bold text-foreground">{stats.rejectedDocs}</span>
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
