import { supabase } from "./core";
import type { Thread } from "../discussion-types";
import { useQuery } from "@tanstack/react-query";
import { getModulesBySubject, getSubjects } from "./subjects";

export function useCourses(enabled = true) {
  return useQuery({
    queryKey: ["community-courses"],
    queryFn: getSubjects,
    enabled,
  });
}
export function useModules(id?: number) {
  return useQuery({
    queryKey: ["community-modules", id],
    queryFn: () => getModulesBySubject(id!),
    enabled: !!id,
  });
}

export async function materials(subject: string) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase
      .from("documents")
      .select("id,title,module_id,page_count,category,file_url")
      .eq("subject", subject)
      .eq("status", "approved")
      .order("title")
      .order("id")
      .range(offset, offset + 499);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}

export const pageSize = 25;
export type Filters = {
  subjectId: number;
  moduleNumber: number | null;
  file: number | null;
  status: string;
  user?: string;
};
export async function threads(
  filters: Filters,
  after?: Pick<Thread, "id" | "is_pinned" | "last_activity_at">,
) {
  let q = supabase
    .from("discussion_thread_list")
    .select(
      "id,subject_id,module_number,document_id,document_title,post_type,title,accepted_reply_id,is_pinned,last_activity_at,reply_count,vote_count",
    )
    .eq("subject_id", filters.subjectId);
  if (filters.moduleNumber) q = q.eq("module_number", filters.moduleNumber);
  if (filters.file) q = q.eq("document_id", filters.file);
  if (filters.status === "unanswered")
    q = q.eq("post_type", "question").eq("reply_count", 0);
  if (filters.status === "solved") q = q.not("accepted_reply_id", "is", null);
  if (filters.status === "mine" && filters.user)
    q = q.eq("author_id", filters.user);
  if (after) {
    const { last_activity_at: time, id, is_pinned: pin } = after;
    const older =
      "last_activity_at.lt." +
      time +
      ",and(last_activity_at.eq." +
      time +
      ",id.lt." +
      id +
      ")";
    q = pin
      ? q.or("is_pinned.eq.false,and(is_pinned.eq.true,or(" + older + "))")
      : q.eq("is_pinned", false).or(older);
  }
  const { data, error } = await q
    .order("is_pinned", { ascending: false })
    .order("last_activity_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(pageSize);
  if (error) throw error;
  return data;
}

export async function getThread(id: string, subjectId: number) {
  const { data, error } = await supabase
    .from("discussion_thread_list")
    .select("*")
    .eq("id", id)
    .eq("subject_id", subjectId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function replies(thread: Thread, offset: number) {
  let q = supabase
    .from("discussion_reply_list")
    .select("*")
    .eq("thread_id", thread.id);
  if (thread.accepted_reply_id) q = q.neq("id", thread.accepted_reply_id);
  const { data, error } = await q
    .order("created_at")
    .order("id")
    .range(offset, offset + pageSize - 1);
  if (error) throw error;
  return data;
}
export async function acceptedReply(id: string) {
  const { data, error } = await supabase
    .from("discussion_reply_list")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data;
}
export function discussionHref(
  slug: string,
  values: Record<string, string | number | null | undefined>,
) {
  const params = new URLSearchParams({ tab: "discussions" });
  for (const [key, value] of Object.entries(values))
    if (value != null) params.set(key, String(value));
  return "/subject/" + encodeURIComponent(slug) + "?" + params;
}
