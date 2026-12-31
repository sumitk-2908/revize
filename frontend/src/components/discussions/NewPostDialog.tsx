"use client";
import { getFileKind } from "@/app/lib/file-types";
import { useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  discussionHref,
  materials,
  useCourses,
  useModules,
} from "@/app/lib/api/discussions";
import { supabase } from "@/app/lib/api/core";
import { useAuth } from "@/app/context/AuthContext";
import { InlineProfileSetupModal } from "@/components/layout/modals/InlineProfileSetupModal";
import type { Thread } from "@/app/lib/discussion-types";
import SubjectCombobox from "@/components/ui/SubjectCombobox";
import dynamic from "next/dynamic";
const DiscussionMarkdown = dynamic(() => import("./DiscussionMarkdown"));

type Props = {
  course: string;
  moduleNumber?: number | null;
  file?: number | null;
  pageNumber?: number;
  question?: string;
  children: ReactNode;
  onCreated?: (slug: string, id: string) => void;
};
const field =
  "mt-1 w-full rounded-lg border border-border-strong bg-background p-2 text-sm font-normal";
export default function NewPostDialog(props: Props) {
  const [open, setOpen] = useState(false);
  const { isAdmin, isStudent, openAuthPrompt } = useAuth();
  if (!isAdmin && !isStudent)
    return (
      <button type="button" onClick={() => openAuthPrompt("comment")}>
        {props.children}
      </button>
    );
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger type="button">{props.children}</Dialog.Trigger>
      {open && <Composer {...props} close={() => setOpen(false)} />}
    </Dialog.Root>
  );
}

function Composer({
  course,
  moduleNumber,
  file,
  pageNumber,
  question,
  close,
  onCreated,
}: Props & { close: () => void }) {
  const router = useRouter();
  const cache = useQueryClient();
  const { userProfile } = useAuth();
  const [setup, setSetup] = useState(false);
  const [name, setName] = useState(course);
  const courses = useCourses();
  const selected = courses.data?.find(
    (c) => c.name.toLowerCase() === name.toLowerCase(),
  );
  const modules = useModules(selected?.id);
  const docs = useQuery({
    queryKey: ["materials", selected?.id],
    queryFn: () => materials(selected!.name),
    enabled: !!selected,
  });
  const [mod, setMod] = useState(moduleNumber ?? null);
  const [attachment, setAttachment] = useState(file ?? null);
  const [page, setPage] = useState(pageNumber?.toString() ?? "");
  const [kind, setKind] = useState<Thread["post_type"]>("question");
  const [title, setTitle] = useState(
    question?.replace(/\s+/g, " ").slice(0, 160) ?? "",
  );
  const [body, setBody] = useState(question ?? "");
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const doc = docs.data?.find((d) => d.id === attachment);
  const pdf = doc && getFileKind(doc.file_url) === "pdf";
  function resetMaterial(value: number | null) {
    setMod(value);
    setAttachment(null);
    setPage("");
  }
  async function submit() {
    if (!selected || busy) return;
    if (!userProfile.full_name?.trim()) {
      setSetup(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.rpc("create_discussion_thread", {
        p_subject_id: selected.id,
        p_module_number: doc ? doc.module_id : mod,
        p_document_id: attachment,
        p_page_number: pdf && page ? Number(page) : null,
        p_post_type: kind,
        p_title: title.trim(),
        p_body: body.trim(),
      });
      if (error || !data) throw error;
      void cache.invalidateQueries({ queryKey: ["discussions"] });
      close();
      if (onCreated) onCreated(selected.slug, data);
      else router.push(discussionHref(selected.slug, { thread: data }));
    } catch {
      setError(
        "Could not publish. Check the course, linked material and page, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[80] bg-foreground/25 backdrop-blur-sm" />
      <Dialog.Content
        className="motion-modal fixed top-1/2 left-1/2 z-[81] max-h-[92dvh] w-[min(38rem,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-border bg-surface p-5 text-foreground shadow-xl"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <div className="flex items-center justify-between">
          <Dialog.Title className="font-display text-2xl">
            New post
          </Dialog.Title>
          <Dialog.Close
            aria-label="Close composer"
            className="rounded-lg p-2 hover:bg-surface-hover"
          >
            <X size={17} />
          </Dialog.Close>
        </div>
        <Dialog.Description className="mb-4 text-xs text-muted">
          Everyone can read this post. Review your question before publishing.
        </Dialog.Description>
        <form
          className="space-y-4 text-sm font-medium"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex gap-1">
            {(["question", "discussion"] as const).map((type) => (
              <button
                key={type}
                type="button"
                className="rounded-lg px-3 py-2 capitalize hover:bg-surface-hover aria-pressed:bg-accent"
                aria-pressed={kind === type}
                onClick={() => setKind(type)}
              >
                {type}
              </button>
            ))}
          </div>
          <label className="block">
            Title
            <input
              className={field}
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What would you like to ask?"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="post-course" className="mb-1 block">
                Course
              </label>
              <SubjectCombobox
                id="post-course"
                subjects={courses.data ?? []}
                value={selected?.name ?? name}
                onChange={(course) => {
                  setName(course);
                  resetMaterial(null);
                }}
              />
            </div>
            {!selected?.is_non_module && (
              <label>
                Module
                <select
                  className={field}
                  value={mod ?? ""}
                  onChange={(e) =>
                    resetMaterial(Number(e.target.value) || null)
                  }
                >
                  <option value="">General</option>
                  {modules.data?.map((m) => (
                    <option key={m.id} value={m.module_number}>
                      Module {m.module_number} {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="flex gap-3">
            <label className="min-w-0 flex-1">
              Linked file (optional)
              <select
                className={field}
                value={attachment ?? ""}
                onChange={(e) => {
                  const id = Number(e.target.value) || null;
                  setAttachment(id);
                  setPage("");
                  if (id)
                    setMod(
                      docs.data?.find((d) => d.id === id)?.module_id ?? null,
                    );
                }}
              >
                <option value="">No attachment</option>
                {docs.data
                  ?.filter((d) => !mod || d.module_id === mod)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
              </select>
            </label>
            {pdf && (
              <label className="w-24">
                Page
                <input
                  type="number"
                  min="1"
                  max={doc.page_count ?? undefined}
                  className={field}
                  value={page}
                  onChange={(e) => setPage(e.target.value)}
                />
              </label>
            )}
          </div>
          <div>
            <div className="flex justify-between">
              <label htmlFor="post-body">Body</label>
              <button type="button" onClick={() => setPreview(!preview)}>
                {preview ? "Write" : "Preview"}
              </button>
            </div>
            {preview ? (
              <div className={field}>
                <DiscussionMarkdown body={body} />
              </div>
            ) : (
              <textarea
                id="post-body"
                className={field}
                rows={6}
                required
                maxLength={10000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Describe your question. Markdown, code and math are supported."
              />
            )}
          </div>
          {error ||
          courses.error ||
          docs.error ||
          modules.error ||
          (attachment && docs.isSuccess && !doc) ? (
            <p role="alert" className="text-destructive">
              {error ||
                "Some course materials are unavailable. Check your selection."}
            </p>
          ) : null}
          <div className="flex justify-end gap-3">
            <Dialog.Close type="button" disabled={busy}>
              Cancel
            </Dialog.Close>
            <button
              type="submit"
              className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
              disabled={
                busy ||
                !selected ||
                (!!attachment && !doc) ||
                !title.trim() ||
                !body.trim() ||
                body.length > 10000
              }
            >
              {busy ? "Publishing…" : "Create post"}
            </button>
          </div>
        </form>
        {setup && (
          <InlineProfileSetupModal
            isOpen
            onOpenChange={setSetup}
            onSuccess={() => setSetup(false)}
          />
        )}
      </Dialog.Content>
    </Dialog.Portal>
  );
}
