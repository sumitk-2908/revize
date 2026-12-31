"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, MessageCircle } from "lucide-react";
import { supabase } from "@/app/lib/api/core";
import { discussionHref } from "@/app/lib/api/discussions";
import type { DocumentRecord } from "@/app/lib/document-types";
import { subjectSlug } from "@/components/layout/utils";
import NewPostDialog from "./NewPostDialog";

export default function DocumentDiscussionButton({
  documentMeta: doc,
  pageNumber,
  question,
}: {
  documentMeta: DocumentRecord;
  pageNumber?: number;
  question?: string;
}) {
  const params = useParams<{ subjectSlug?: string }>();
  const slug = params?.subjectSlug ?? subjectSlug(doc.subject);
  const count = useQuery({
    queryKey: ["discussions", "count", doc.id],
    enabled: question === undefined,
    retry: false,
    refetchOnMount: "always",
    queryFn: async () => {
      const { count, error } = await supabase
        .from("discussion_thread_list")
        .select("id", { head: true, count: "exact" })
        .eq("document_id", doc.id);
      if (error) throw error;
      return count;
    },
  });
  const style =
    "inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium whitespace-nowrap hover:bg-surface-hover";
  if (question === undefined && count.data !== 0)
    return (
      <Link
        className={style}
        href={discussionHref(slug, {
          module: doc.module_id,
          file: doc.id,
          page: pageNumber,
        })}
      >
        <MessageCircle size={15} /> Discuss
        {count.data != null ? " (" + count.data + ")" : ""}
      </Link>
    );
  return (
    <NewPostDialog
      course={doc.subject}
      moduleNumber={doc.module_id}
      file={doc.id}
      pageNumber={pageNumber}
      question={question}
    >
      {question !== undefined ? (
        <span className="inline-flex items-center gap-1 text-left text-xs text-muted hover:text-foreground">
          Still stuck? Ask the {doc.subject} community{" "}
          <ArrowRight className="shrink-0" size={14} />
        </span>
      ) : (
        <span className={style}>
          <MessageCircle size={15} /> Ask Community
        </span>
      )}
    </NewPostDialog>
  );
}
