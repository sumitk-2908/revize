"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  ArrowBigUp,
  CheckCircle2,
  MessageSquare,
  MessagesSquare,
  Pin,
  Plus,
  X,
} from "lucide-react";
import { useAuth } from "@/app/context/AuthContext";
import { supabase } from "@/app/lib/api/core";
import {
  pageSize,
  threads,
  useCourses,
  useModules,
} from "@/app/lib/api/discussions";
import type { Subject } from "@/app/lib/api/subjects";
import SubjectCombobox from "@/components/ui/SubjectCombobox";
import NewPostDialog from "./NewPostDialog";
import ThreadDetail from "./ThreadDetail";

const preference = "revize.community.subject";
const subscribe = () => () => {};
function readPreference() {
  try {
    return localStorage.getItem(preference) ?? "";
  } catch {
    return "";
  }
}
function positive(raw: string | null) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
const statuses = ["all", "unanswered", "solved", "mine"];

export default function DiscussionWorkspace({
  subject,
}: {
  subject?: Subject;
}) {
  const params = useSearchParams();
  const path = usePathname();
  const courses = useCourses(!subject);
  const remembered = useSyncExternalStore(subscribe, readPreference, () => "");
  const requested = params.get("subject") || remembered;
  const course =
    subject ??
    courses.data?.find((c) => c.slug === requested) ??
    courses.data?.[0];
  const { openAuthPrompt } = useAuth();
  const [user, setUser] = useState<string>();
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_, session) =>
      setUser(session?.user.id),
    );
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (course && !subject) {
      try {
        localStorage.setItem(preference, course.slug);
      } catch {
        /* private browsing */
      }
    }
  }, [course, subject]);
  const modules = useModules(course?.id);
  const moduleNumber = positive(params.get("module"));
  const file = positive(params.get("file"));
  const active = params.get("thread");
  const status = statuses.find((s) => s === params.get("status")) ?? "all";
  const filters = {
    subjectId: course?.id ?? 0,
    moduleNumber,
    file,
    status,
    user,
  };
  const list = useInfiniteQuery({
    queryKey: ["discussions", "list", filters],
    enabled: !!course && (status !== "mine" || !!user),
    refetchOnMount: "always",
    initialPageParam: undefined as Parameters<typeof threads>[1],
    queryFn: ({ pageParam }) => threads(filters, pageParam),
    getNextPageParam: (rows) =>
      rows.length === pageSize ? rows.at(-1) : undefined,
  });
  const rows = list.data?.pages.flat() ?? [];
  function navigate(
    updates: Record<string, string | number | null>,
    push = false,
  ) {
    const next = new URLSearchParams(params);
    if (!subject && course) next.set("subject", course.slug);
    next.delete("thread");
    for (const [key, value] of Object.entries(updates))
      if (value == null) next.delete(key);
      else next.set(key, String(value));
    const url = path + "?" + next;
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }
  const reset = { module: null, file: null, page: null, status: null };
  if (!course)
    return (
      <p role="status">
        {courses.isError
          ? "Courses could not be loaded."
          : courses.isPending
            ? "Loading courses…"
            : "No courses available yet."}
      </p>
    );
  const selected = active || rows[0]?.id;
  return (
    <section aria-label="Course discussions" className="@container space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {!subject && (
          <div className="min-w-36 flex-1 sm:max-w-64">
            <label htmlFor="filter-course" className="sr-only">
              Course
            </label>
            <SubjectCombobox
              id="filter-course"
              subjects={courses.data ?? []}
              value={course.name}
              onChange={(name) =>
                navigate({
                  ...reset,
                  subject:
                    courses.data?.find((c) => c.name === name)?.slug ?? null,
                })
              }
            />
          </div>
        )}
        <div className="order-last flex w-full gap-1 overflow-x-auto text-xs @3xl:order-none @3xl:w-auto">
          {statuses.map((s) => (
            <button
              key={s}
              className="rounded-full px-3 py-2 font-medium text-muted capitalize hover:bg-surface-hover aria-pressed:bg-accent aria-pressed:text-foreground"
              aria-pressed={s === status}
              onClick={() =>
                s === "mine" && !user
                  ? openAuthPrompt("comment")
                  : navigate({ status: s === "all" ? null : s })
              }
            >
              {s}
            </button>
          ))}
        </div>
        {!course.is_non_module && (
          <select
            aria-label="Module"
            className="order-last h-9 max-w-44 rounded-lg border border-border bg-surface px-2 text-xs @3xl:order-none"
            value={moduleNumber ?? ""}
            onChange={(e) =>
              navigate({
                module: e.target.value || null,
                file: null,
                page: null,
              })
            }
          >
            <option value="">All modules</option>
            {modules.data?.map((m) => (
              <option key={m.id} value={m.module_number}>
                Module {m.module_number} {m.name}
              </option>
            ))}
          </select>
        )}
        <div className="ml-auto">
          <NewPostDialog
            course={course.name}
            moduleNumber={moduleNumber}
            file={file}
            pageNumber={positive(params.get("page")) ?? undefined}
            onCreated={(slug, id) => {
              if (subject && slug !== subject.slug)
                window.location.assign(
                  "/subject/" +
                    encodeURIComponent(slug) +
                    "?tab=discussions&thread=" +
                    id,
                );
              else
                navigate(
                  {
                    ...reset,
                    ...(!subject ? { subject: slug } : {}),
                    thread: id,
                  },
                  true,
                );
            }}
          >
            <span className="flex items-center gap-1 whitespace-nowrap rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              <Plus size={16} />
              New Post
            </span>
          </NewPostDialog>
        </div>
      </div>
      {file && (
        <button
          className="inline-flex max-w-full items-center gap-2 rounded-full bg-accent px-3 py-1 text-xs"
          onClick={() => navigate({ file: null, page: null })}
        >
          <span className="truncate">
            {rows[0]?.document_title ?? "Linked file"}
          </span>
          <X size={14} aria-label="Clear file filter" />
        </button>
      )}
      <div
        className={
          "flex min-h-80 overflow-hidden rounded-2xl border border-border bg-surface " +
          (subject
            ? "h-[calc(100dvh-24rem)]"
            : "h-[calc(100dvh-19rem)] lg:h-[calc(100dvh-15rem)]")
        }
      >
        <nav
          key={JSON.stringify(filters)}
          aria-label="Threads"
          className={
            "w-full overflow-y-auto overscroll-contain @3xl:block @3xl:w-[352px] @3xl:shrink-0 @3xl:border-r @3xl:border-border " +
            (active ? "hidden" : "block")
          }
        >
          {status === "mine" && !user ? (
            <button
              className="p-5 text-sm"
              onClick={() => openAuthPrompt("comment")}
            >
              Sign in to see your posts
            </button>
          ) : list.isError ? (
            <button onClick={() => list.refetch()} className="p-5 text-sm">
              Could not load discussions. Retry
            </button>
          ) : list.isPending ? (
            <p className="p-5 text-sm text-muted">Loading discussions…</p>
          ) : !rows.length ? (
            <div className="space-y-2 p-6 text-sm text-muted">
              <MessagesSquare size={22} />
              <p>No posts here yet.</p>
              <p>Start a conversation with New Post or change your filters.</p>
            </div>
          ) : (
            rows.map((t) => (
              <button
                key={t.id}
                aria-current={t.id === selected ? "true" : undefined}
                className="block w-full space-y-1.5 border-b border-border px-4 py-3.5 text-left text-xs text-muted hover:bg-surface-hover aria-current:bg-accent aria-current:shadow-[inset_3px_0_var(--primary)]"
                onClick={() => navigate({ thread: t.id }, !active)}
              >
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <span className="rounded-md border border-border-strong bg-surface px-1.5 py-0.5">
                    {t.post_type === "question" ? "Q" : "D"}
                  </span>
                  <span className="truncate text-sm">{t.title}</span>
                  {t.is_pinned && <Pin size={13} />}
                </span>
                <span className="flex items-center gap-1.5">
                  {t.accepted_reply_id ? (
                    <span className="flex items-center gap-1 text-success">
                      <CheckCircle2 size={13} />
                      Solved
                    </span>
                  ) : !t.reply_count && t.post_type === "question" ? (
                    "Unanswered"
                  ) : null}
                  <MessageSquare size={13} />
                  {t.reply_count} {t.reply_count === 1 ? "reply" : "replies"}
                  <ArrowBigUp size={15} />
                  {t.vote_count}
                </span>
                <span className="block w-fit max-w-full truncate rounded-md border border-border bg-background px-2 py-0.5">
                  {t.module_number
                    ? "Module " +
                      t.module_number +
                      (t.document_title ? " · " : "")
                    : ""}
                  {t.document_title || (!t.module_number ? "General" : "")}
                </span>
              </button>
            ))
          )}
          {list.hasNextPage && (
            <button
              disabled={list.isFetchingNextPage}
              onClick={() => list.fetchNextPage()}
              className="w-full p-3 text-sm"
            >
              Load more
            </button>
          )}
        </nav>
        <div
          className={
            "min-w-0 flex-1 flex-col @3xl:flex " + (active ? "flex" : "hidden")
          }
        >
          {selected ? (
            <ThreadDetail
              key={selected + user}
              id={selected}
              course={course}
              user={user}
              back={() => navigate({})}
            />
          ) : (
            <div className="m-auto p-6 text-sm text-muted">
              Select a thread to read the conversation.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
