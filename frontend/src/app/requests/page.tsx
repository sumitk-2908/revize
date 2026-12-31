"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Plus } from "lucide-react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { supabase } from "@/app/lib/api/core";
import { useAuth } from "@/app/context/AuthContext";
import { useSubjects } from "@/app/hooks/useSubjects";
import {
  useDeleteResourceRequestMutation,
  useMyRequestUpvotes,
  useResourceRequestStatusMutation,
  useResourceRequests,
  useToggleRequestUpvoteMutation,
} from "@/app/hooks/useResourceRequests";
import type { RequestSort, RequestStatusFilter, ResourceRequest } from "@/app/lib/api/requests";
import { requestAuthPrompt } from "@/app/lib/auth-prompts";
import { requestUploadPromptFor } from "@/app/lib/student-prompts";
import { EmptyState, SkeletonBlock } from "@/components/layout/SharedLayouts";
import { InlineProfileSetupModal } from "@/components/layout/modals/InlineProfileSetupModal";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import NewRequestDialog from "@/components/requests/NewRequestDialog";
import RequestCard from "@/components/requests/RequestCard";
import RequestFilters from "@/components/requests/RequestFilters";

function RequestsBoard() {
  const { isAdmin, isStudent, userProfile } = useAuth();
  const isSignedIn = isAdmin || isStudent;

  const [userId, setUserId] = useState<string>("");
  const [status, setStatus] = useState<RequestStatusFilter>("open");
  const [subject, setSubject] = useState("");
  const [sort, setSort] = useState<RequestSort>("wanted");
  const [showNewRequest, setShowNewRequest] = useState(false);
  const [showProfileSetup, setShowProfileSetup] = useState(false);
  const [requestToDelete, setRequestToDelete] = useState<ResourceRequest | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: sess }) => setUserId(sess?.session?.user?.id || ""));

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user?.id || "");
    });

    return () => subscription.unsubscribe();
  }, []);

  const { data: subjects = [] } = useSubjects();
  const { data: requests = [], isLoading } = useResourceRequests({ status, subject: subject || undefined, sort });
  const { data: myUpvotes = [] } = useMyRequestUpvotes(userId || undefined);

  const toggleUpvote = useToggleRequestUpvoteMutation();
  const setRequestStatus = useResourceRequestStatusMutation();
  const deleteRequest = useDeleteResourceRequestMutation();

  const upvotedIds = useMemo(() => new Set(myUpvotes), [myUpvotes]);

  const openRequestForm = () => {
    if (!isSignedIn) {
      requestAuthPrompt("resourceRequest");
      return;
    }
    // Same gate the TopBar contribute button uses: a request carries the
    // requester's name, so the profile needs one first.
    if (!isAdmin && !userProfile?.full_name) {
      setShowProfileSetup(true);
      return;
    }
    setShowNewRequest(true);
  };

  const handleToggleUpvote = (request: ResourceRequest) => {
    if (!userId) {
      requestAuthPrompt("resourceRequest");
      return;
    }
    toggleUpvote.mutate({ requestId: request.id, userId, isAdding: !upvotedIds.has(request.id) });
  };

  /** Opens the shared upload modal pre-filled, carrying the request id so the
   *  approval trigger can link the finished document back here. */
  const handleFulfil = (request: ResourceRequest) => {
    requestUploadPromptFor({
      subject: request.subject,
      moduleId: request.module_id,
      category: request.category,
      title: request.title,
      fulfilsRequestId: request.id,
      requestTitle: request.title,
    });
  };

  const handleDelete = (request: ResourceRequest) => {
    setRequestToDelete(request);
  };

  return (
    <div className="animate-fade-up mx-auto w-full max-w-4xl space-y-6">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-4xl font-normal tracking-[-0.02em] text-foreground">Resource requests</h1>
          <p className="mt-1 text-base text-muted">Missing notes, papers, and tutorials requested by students</p>
        </div>
        <button
          type="button"
          onClick={openRequestForm}
          className="motion-hover motion-active flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          <Plus size={15} strokeWidth={1.75} aria-hidden="true" /> Request resource
        </button>
      </header>

      <RequestFilters
        subjects={subjects}
        status={status}
        subject={subject}
        sort={sort}
        onStatusChange={setStatus}
        onSubjectChange={setSubject}
        onSortChange={setSort}
      />

      {isLoading ? (
        <div className="space-y-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonBlock key={index} className="h-36 w-full rounded-2xl" />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={status === "fulfilled" ? "Nothing fulfilled yet" : "No open requests"}
          message={
            status === "fulfilled"
              ? "Once an upload answers a request, it shows up here with a link to the resource."
              : "Ask for the notes, PYQs, or tutorials you cannot find. Contributors use this board to decide what to upload next."
          }
        />
      ) : (
        <div className="space-y-4">
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              isUpvoted={upvotedIds.has(request.id)}
              isOwner={Boolean(userId) && request.user_id === userId}
              isAdmin={isAdmin}
              onToggleUpvote={handleToggleUpvote}
              onFulfil={handleFulfil}
              onSetStatus={(target, nextStatus) =>
                setRequestStatus.mutate({ requestId: target.id, status: nextStatus })
              }
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      <NewRequestDialog
        open={showNewRequest}
        onOpenChange={setShowNewRequest}
        onProfileNameRequired={() => setShowProfileSetup(true)}
      />

      <InlineProfileSetupModal
        isOpen={showProfileSetup}
        onOpenChange={setShowProfileSetup}
        onSuccess={() => setShowNewRequest(true)}
      />

      <AlertDialog.Root open={requestToDelete !== null} onOpenChange={(open) => { if (!open) setRequestToDelete(null); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
          <AlertDialog.Content className="motion-modal fixed top-[50%] left-[50%] z-50 grid w-[calc(100%-2rem)] max-w-md translate-[-50%] gap-4 rounded-2xl border border-border bg-surface p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-medium text-foreground">Delete request</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted">
              Delete the request &ldquo;{requestToDelete?.title}&rdquo;? This cannot be undone.
            </AlertDialog.Description>
            <div className="mt-2 flex justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <button className="motion-hover motion-active rounded-lg border border-border bg-surface-hover px-4 py-2 text-sm font-medium text-foreground">Cancel</button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button
                  onClick={() => {
                    if (requestToDelete) deleteRequest.mutate(requestToDelete.id);
                    setRequestToDelete(null);
                  }}
                  className="motion-hover motion-active rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:opacity-90"
                >
                  Delete request
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}

export default function RequestsPage() {
  return (
    <ErrorBoundary
      title="Requests could not load"
      message="The requests board ran into a problem. The rest of the portal stays available."
    >
      <RequestsBoard />
    </ErrorBoundary>
  );
}
