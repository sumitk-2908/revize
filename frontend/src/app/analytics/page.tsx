"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Eye, FileUp, TrendingUp } from "lucide-react";
import { supabase } from "@/app/lib/api/core";
import { getTrendingDocuments } from "@/app/lib/api/analytics";
import { documentHref, type SearchDocument } from "@/components/layout/utils";
import { InlineSpinner } from "@/components/layout/SharedLayouts";
import ErrorBoundary from "@/components/ui/ErrorBoundary";

interface AnalyticsStats {
    views: number;
    downloads: number;
    uploads: number;
}

const defaultStats: AnalyticsStats = { views: 0, downloads: 0, uploads: 0 };

function PublicAnalyticsContent() {
    const [stats, setStats] = useState<AnalyticsStats>(defaultStats);
    const [trendingDocs, setTrendingDocs] = useState<SearchDocument[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let mounted = true;

        const loadAnalytics = async () => {
            const [{ data: analytics }, { count: uploads }, trending] = await Promise.all([
                supabase.from("document_analytics").select("view_count, download_count"),
                supabase.from("documents").select("id", { count: "exact", head: true }).eq("status", "approved"),
                getTrendingDocuments(),
            ]);

            if (!mounted) return;
            setStats({
                views: analytics?.reduce((total, item) => total + (item.view_count || 0), 0) || 0,
                downloads: analytics?.reduce((total, item) => total + (item.download_count || 0), 0) || 0,
                uploads: uploads || 0,
            });
            setTrendingDocs((trending || []).slice(0, 5) as SearchDocument[]);
            setLoading(false);
        };

        void loadAnalytics();
        return () => { mounted = false; };
    }, []);

    if (loading) {
        return (
            <div className="flex min-h-[50vh] items-center justify-center">
                <InlineSpinner label="Loading analytics..." size={24} />
            </div>
        );
    }

    const statItems = [
        { label: "Views", value: stats.views, icon: Eye },
        { label: "Downloads", value: stats.downloads, icon: Download },
        { label: "Approved uploads", value: stats.uploads, icon: FileUp },
    ];

    return (
        <div className="animate-fade-up mx-auto w-full max-w-6xl space-y-8 pb-12">
            <header className="border-b border-border pb-5">
                <h1 className="font-display text-4xl font-normal tracking-[-0.02em] text-foreground">Analytics</h1>
                <p className="mt-1 text-base text-muted">Platform-wide public resource usage and current study trends</p>
            </header>

            <section aria-labelledby="impact-heading">
                <h2 id="impact-heading" className="mb-4 text-sm font-medium text-muted">Public impact</h2>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
                    {statItems.map(({ label, value, icon: Icon }, index) => (
                        <article key={label} className={`rounded-xl border border-border bg-surface p-4 sm:p-5 ${index === 2 ? "col-span-2 sm:col-span-1" : ""}`}>
                            <div className="flex items-center justify-between text-subtle">
                                <span className="text-xs sm:text-sm">{label}</span>
                                <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                            </div>
                            <p className="mt-3 text-2xl font-medium tracking-[-0.02em] tabular-nums text-foreground sm:mt-4 sm:text-4xl">{value.toLocaleString()}</p>
                        </article>
                    ))}
                </div>
            </section>

            <section aria-labelledby="trending-heading" className="border-t border-border pt-6">
                <div className="mb-4 flex items-center gap-2">
                    <TrendingUp size={16} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />
                    <h2 id="trending-heading" className="text-sm font-medium text-muted">Trending now</h2>
                </div>
                {trendingDocs.length > 0 ? (
                    <div className="divide-y divide-border border-y border-border">
                        {trendingDocs.map((doc, index) => (
                            <Link key={doc.id} href={documentHref(doc)} className="group flex items-center gap-4 px-2 py-3.5 hover:bg-surface-hover">
                                <span className="w-6 text-right font-mono text-xs tabular-nums text-subtle">{String(index + 1).padStart(2, "0")}</span>
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-foreground group-hover:underline">{doc.title}</p>
                                    <p className="mt-0.5 truncate text-xs text-subtle">{doc.subject || "Academic resource"}</p>
                                </div>
                            </Link>
                        ))}
                    </div>
                ) : (
                    <p className="border-y border-border py-8 text-center text-sm text-muted">Trending resources will appear here.</p>
                )}
            </section>
        </div>
    );
}

export default function AnalyticsPage() {
    return (
        <ErrorBoundary title="Analytics could not load" message="The public analytics page ran into a problem.">
            <PublicAnalyticsContent />
        </ErrorBoundary>
    );
}
