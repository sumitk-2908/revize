"use client";
import { useState, useRef } from "react";
import Link from "next/link";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowBigUp,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  FileText,
  Send,
} from "lucide-react";
import { useAuth } from "@/app/context/AuthContext";
import { documentPath } from "@/components/layout/utils";
import { InlineProfileSetupModal } from "@/components/layout/modals/InlineProfileSetupModal";
import { dispatchToast } from "@/app/lib/toast";
import { supabase } from "@/app/lib/api/core";
import {
  getThread,
  replies,
  acceptedReply,
  pageSize,
} from "@/app/lib/api/discussions";
import type { Subject } from "@/app/lib/api/subjects";
import type { Thread, Reply, Action } from "@/app/lib/discussion-types";
import DiscussionMarkdown from "./DiscussionMarkdown";

type Props = { id: string; user?: string; course: Subject; back: () => void };
const button =
  "rounded-lg px-2 py-1.5 text-xs font-medium text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-50";
const input =
  "w-full resize-y rounded-lg border border-border-strong bg-background px-3 py-2 text-sm";

export default function ThreadDetail(props: Props) {
  const { id, user, course, back } = props;
  const detail = useQuery({
    queryKey: ["discussions", "thread", id, course.id, user],
    queryFn: () => getThread(id, course.id),
    refetchOnMount: "always",
  });
  return (
    <>
      <div className="border-b border-border p-2 @3xl:hidden">
        <button className="flex items-center gap-2 p-1 text-sm" onClick={back}>
          <ArrowLeft size={16} />
          Discussions
        </button>
      </div>
      {detail.data ? (
        <Conversation {...props} thread={detail.data} />
      ) : (
        <p role="status" className="p-5 text-sm text-muted">
          {detail.isPending ? "Loading thread…" : "This thread is unavailable."}
        </p>
      )}
    </>
  );
}

function Conversation({
  thread: t,
  user,
  course,
  back,
}: Props & { thread: Thread }) {
  const cache = useQueryClient();
  const { openAuthPrompt, userProfile } = useAuth();
  // Keep unsent replies in this browser session's in-memory query cache only.
  const draftKey = ["discussion-draft", user, t.id];
  const [draft, setText] = useState(
    () => cache.getQueryData<string>(draftKey) ?? "",
  );
  function setDraft(text: string) {
    setText(text);
    cache.setQueryData(draftKey, text);
  }
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{
    id: string;
    action: Action;
    body: string;
    title: string;
  } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [sent, setSent] = useState(false);
  const answer = useQuery({
    queryKey: ["discussions", "accepted", t.accepted_reply_id, user],
    queryFn: () => acceptedReply(t.accepted_reply_id!),
    enabled: !!t.accepted_reply_id,
    refetchOnMount: "always",
  });
  const comments = useInfiniteQuery({
    queryKey: ["discussions", "replies", t.id, t.accepted_reply_id, user],
    queryFn: ({ pageParam }) => replies(t, pageParam),
    initialPageParam: 0,
    getNextPageParam: (rows, all) =>
      rows.length === pageSize ? pageSize * all.length : undefined,
    refetchOnMount: "always",
  });
  const run = async (
    request: () => PromiseLike<{ error: unknown }>,
    done?: () => void,
  ) => {
    if (!user) {
      openAuthPrompt("comment");
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await request();
      if (error) throw error;
      await cache.invalidateQueries({ queryKey: ["discussions"] });
      done?.();
    } catch {
      dispatchToast(
        "Could not save",
        "Check your permissions and connection, then try again.",
        "error",
      );
    } finally {
      setBusy(false);
    }
  };
  function send() {
    if (!user) {
      openAuthPrompt("comment");
      return;
    }
    if (!userProfile.full_name?.trim()) {
      setSetup(true);
      return;
    }
    if (!draft.trim()) return;
    void run(
      () =>
        supabase.rpc("create_discussion_reply", {
          p_thread_id: t.id,
          p_body: draft.trim(),
        }),
      () => {
        setDraft("");
        setSent(true);
        requestAnimationFrame(() =>
          scroll.current?.scrollTo({ top: scroll.current.scrollHeight }),
        );
      },
    );
  }
  function actions(item: Thread | Reply) {
    const root = "title" in item;
    const target = {
      p_thread_id: root ? t.id : null,
      p_reply_id: root ? null : item.id,
    };
    const own = user === item.author_id;
    const accepted = t.accepted_reply_id === item.id;
    const editing = edit?.id === item.id;
    function manage(action: Action) {
      if (action === "edit" || action === "delete" || action === "report") {
        setEdit({
          action,
          id: item.id,
          body: action === "edit" ? item.body : "",
          title: root ? t.title : "",
        });
        return;
      }
      void run(() =>
        supabase.rpc("manage_discussion", {
          ...target,
          p_action: action,
          p_body: "",
          p_title: "",
        }),
      );
    }
    return (
      <>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <button
            disabled={busy}
            aria-label={item.has_voted ? "Remove upvote" : "Upvote"}
            aria-pressed={item.has_voted}
            className={
              button +
              " inline-flex items-center gap-1 border border-border tabular-nums aria-pressed:bg-accent aria-pressed:text-ribbon-text"
            }
            onClick={() =>
              run(() => supabase.rpc("toggle_discussion_vote", target))
            }
          >
            <ArrowBigUp size={16} />
            {item.vote_count}
          </button>
          {!root &&
            t.post_type === "question" &&
            (user === t.author_id || t.can_moderate) && (
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  run(() =>
                    supabase.rpc("set_discussion_answer", {
                      p_thread_id: t.id,
                      p_reply_id: accepted ? null : item.id,
                    }),
                  )
                }
              >
                {accepted ? "Unaccept" : "Accept answer"}
              </button>
            )}
          {root && t.can_moderate && (
            <button
              className={button}
              onClick={() => manage(t.is_pinned ? "unpin" : "pin")}
            >
              {t.is_pinned ? "Unpin" : "Pin"}
            </button>
          )}
          {own && (
            <button className={button} onClick={() => manage("edit")}>
              Edit
            </button>
          )}
          {(own || t.can_moderate) && (
            <button className={button} onClick={() => manage("delete")}>
              Delete
            </button>
          )}
          {user && !own && (
            <button className={button} onClick={() => manage("report")}>
              Report
            </button>
          )}
        </div>
        {editing && (
          <form
            className="mt-2 space-y-2 rounded-lg bg-background p-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  supabase.rpc("manage_discussion", {
                    ...target,
                    p_action: edit.action,
                    p_body: edit.body.trim(),
                    p_title: edit.title.trim(),
                  }),
                () => {
                  setEdit(null);
                  if (edit.action === "delete" && root) back();
                  if (edit.action === "report")
                    dispatchToast(
                      "Report received",
                      "Thank you for flagging this post.",
                      "success",
                    );
                },
              );
            }}
          >
            {edit.action === "delete" ? (
              <p>Delete this {root ? "thread and its replies" : "reply"}?</p>
            ) : (
              <>
                {root && edit.action === "edit" && (
                  <input
                    className={input}
                    aria-label="Edit title"
                    required
                    maxLength={160}
                    value={edit.title}
                    onChange={(e) =>
                      setEdit({ ...edit, title: e.target.value })
                    }
                  />
                )}
                <textarea
                  className={input}
                  rows={4}
                  aria-label={
                    edit.action === "report" ? "Report reason" : "Edit body"
                  }
                  placeholder={
                    edit.action === "report"
                      ? "Why are you reporting this?"
                      : ""
                  }
                  required
                  maxLength={
                    edit.action === "report" ? 1000 : root ? 10000 : 5000
                  }
                  value={edit.body}
                  onChange={(e) => setEdit({ ...edit, body: e.target.value })}
                />
              </>
            )}
            <button
              className={button}
              type="button"
              onClick={() => setEdit(null)}
            >
              Cancel
            </button>
            <button className={button} disabled={busy}>
              {edit.action === "delete"
                ? "Confirm deletion"
                : edit.action === "report"
                  ? "Submit report"
                  : "Save changes"}
            </button>
          </form>
        )}
      </>
    );
  }
  const author = (item: Thread | Reply) => (
    <p className="mb-3 text-xs text-muted">
      {item.author_name || "Student"} ·{" "}
      <time dateTime={item.created_at}>
        {new Date(item.created_at).toLocaleDateString(undefined, {
          day: "numeric",
          month: "short",
          year: "numeric",
        })}
      </time>
    </p>
  );
  const reply = (r: Reply, accepted = false) => (
    <article
      key={r.id}
      className={
        accepted
          ? "my-4 rounded-xl border border-success/30 bg-success/5 p-4"
          : "border-t border-border py-4"
      }
    >
      {accepted && (
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-success">
          <CheckCircle2 size={16} />
          Accepted Answer
        </h3>
      )}
      {author(r)}
      <DiscussionMarkdown body={r.body} />
      {actions(r)}
    </article>
  );
  return (
    <>
      <div
        ref={scroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6"
      >
        <article>
          <h2 className="mb-2 text-lg font-semibold wrap-anywhere">
            {t.title}
          </h2>
          {author(t)}
          {t.document_id && t.document_title ? (
            <Link
              className="mb-4 flex items-center gap-2 rounded-xl border border-border bg-background p-3 text-xs hover:bg-surface-hover"
              href={
                documentPath(course.slug, {
                  id: t.document_id,
                  title: t.document_title,
                  category: t.document_category,
                  module_id: t.module_number,
                  slug: t.document_slug,
                }) + (t.page_number ? "#page=" + t.page_number : "")
              }
            >
              <FileText size={16} className="shrink-0" />
              <span className="truncate">{t.document_title}</span>
              {t.page_number && (
                <span className="whitespace-nowrap">
                  · Page {t.page_number}
                </span>
              )}
              <span className="ml-auto hidden whitespace-nowrap sm:inline">
                Open in Viewer
              </span>
              <ArrowUpRight className="shrink-0" size={14} />
            </Link>
          ) : t.document_id ? (
            <p className="mb-3 text-xs text-muted">Material unavailable</p>
          ) : null}
          <DiscussionMarkdown body={t.body} />
          {actions(t)}
        </article>
        {answer.data && reply(answer.data, true)}
        {(answer.isError || comments.isError) && (
          <button
            className={button}
            onClick={() =>
              cache.invalidateQueries({ queryKey: ["discussions"] })
            }
          >
            Could not load replies. Retry
          </button>
        )}
        <h3 className="my-3 text-xs font-medium text-muted">
          {t.reply_count} {t.reply_count === 1 ? "reply" : "replies"}
        </h3>
        {comments.data?.pages.flat().map((r) => reply(r))}
        {comments.hasNextPage && (
          <button
            disabled={comments.isFetchingNextPage}
            className={button}
            onClick={() => comments.fetchNextPage()}
          >
            More replies
          </button>
        )}
      </div>
      <form
        className="flex shrink-0 items-end gap-2 border-t border-border bg-surface p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          aria-label="Reply"
          className={input + " max-h-36"}
          rows={2}
          disabled={busy}
          placeholder={user ? "Write a reply…" : "Sign in to reply"}
          readOnly={!user}
          value={draft}
          maxLength={5000}
          onChange={(e) => {
            setDraft(e.target.value);
            setSent(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button
          disabled={busy || (!!user && !draft.trim())}
          aria-label={user ? "Send reply" : "Sign in to reply"}
          className="rounded-lg bg-primary p-3 text-xs whitespace-nowrap text-primary-foreground disabled:opacity-50"
        >
          {user ? <Send size={16} /> : "Sign in"}
        </button>
        {sent && (
          <span role="status" className="sr-only">
            Reply posted
          </span>
        )}
      </form>
      {setup && (
        <InlineProfileSetupModal
          isOpen
          onOpenChange={setSetup}
          onSuccess={() => setSetup(false)}
        />
      )}
    </>
  );
}
