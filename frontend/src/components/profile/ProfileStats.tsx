export default function ProfileStats({
  stats,
}: {
  stats: {
    subjects: number;
    bookmarks: number;
    uploads: number;
    downloads?: number;
  };
}) {
  const displayStats = [
    { label: "Subjects", value: stats.subjects.toString() },
    { label: "Bookmarks", value: stats.bookmarks.toString() },
    { label: "Contributions", value: stats.uploads.toString() },
    {
      label: "Downloads",
      value: stats.downloads !== undefined ? stats.downloads.toString() : "0",
    },
  ];

  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {displayStats.map((stat) => (
        <div
          key={stat.label}
          className="rounded-xl border border-border bg-surface p-4"
        >
          <div className="text-3xl font-medium tracking-[-0.02em] text-foreground tabular-nums">
            {stat.value}
          </div>
          <div className="mt-1 text-xs text-subtle">
            {stat.label}
          </div>
        </div>
      ))}
    </div>
  );
}
