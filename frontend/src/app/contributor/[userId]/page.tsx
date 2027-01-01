import { getPublicContributorDocs } from "@/app/lib/api/profile";
import DocumentInteractiveGrid from "@/components/subject/DocumentInteractiveGrid";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import { Metadata } from "next";
import { User } from "lucide-react";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ userId: string }>;
}): Promise<Metadata> {
  const { userId } = await params;
  return {
    title: `Contributor Profile`,
    description: `View resources uploaded by this contributor.`,
  };
}

export default async function ContributorPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const docs = await getPublicContributorDocs(userId);
  
  const totalUploads = docs.length;
  let totalViews = 0;
  let totalDownloads = 0;
  let contributorName = "Anonymous Contributor";
  
  if (totalUploads > 0) {
    contributorName = docs[0].uploader_name || "Anonymous Contributor";
    for (const doc of docs) {
      if (doc.document_analytics) {
        totalViews += (doc.document_analytics.view_count || 0);
        totalDownloads += (doc.document_analytics.download_count || 0);
      }
    }
  }

  return (
    <div className="animate-fade-up container mx-auto px-4 py-8 max-w-6xl space-y-8">
      {/* Header Profile Section */}
      <div className="flex flex-col items-center justify-center gap-4 border-b border-border pb-8 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full border border-border bg-surface-hover text-foreground sm:h-24 sm:w-24">
          <User size={40} strokeWidth={1.5} aria-hidden="true" />
        </div>
        <div>
          <h1 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground sm:text-4xl">{contributorName}</h1>
          <p className="mt-1.5 text-sm font-medium text-muted">Community contributor</p>
        </div>
        
        {/* Stats Row */}
        <div className="mt-4 grid w-full max-w-md grid-cols-3 gap-2.5 sm:gap-4">
          <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-surface px-3 py-3 sm:px-6">
            <span className="text-2xl font-medium text-foreground tabular-nums">{totalUploads}</span>
            <span className="mt-0.5 text-xs font-medium text-muted">Uploads</span>
          </div>
          <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-surface px-3 py-3 sm:px-6">
            <span className="text-2xl font-medium text-foreground tabular-nums">{totalViews}</span>
            <span className="mt-0.5 text-xs font-medium text-muted">Views</span>
          </div>
          <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-surface px-3 py-3 sm:px-6">
            <span className="text-2xl font-medium text-foreground tabular-nums">{totalDownloads}</span>
            <span className="mt-0.5 text-xs font-medium text-muted">Downloads</span>
          </div>
        </div>
      </div>

      <div>
        <h2 className="mb-6 text-lg font-medium text-foreground">Contributions</h2>
        <ErrorBoundary
          title="Documents could not load"
          message="There was an error loading the contributor's documents."
        >
          {docs.length > 0 ? (
            <DocumentInteractiveGrid initialDocuments={docs} subjectSlug="" />
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-16 text-center text-muted">
              <p>This contributor hasn&rsquo;t uploaded any public resources yet.</p>
            </div>
          )}
        </ErrorBoundary>
      </div>
    </div>
  );
}
