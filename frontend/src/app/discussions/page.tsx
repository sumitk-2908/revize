import { Suspense } from "react";
import DiscussionWorkspace from "@/components/discussions/DiscussionWorkspace";

export const metadata = { title: "Discussions" };
export default function DiscussionsPage() {
  return (
    <div className="mx-auto max-w-[90rem] space-y-4">
      <h1 className="font-display text-3xl tracking-tight sm:text-4xl">
        Discussions
      </h1>
      <Suspense fallback={<p>Loading discussions…</p>}>
        <DiscussionWorkspace />
      </Suspense>
    </div>
  );
}
