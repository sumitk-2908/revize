export type DiscussionEntry = {
  id: string;
  author_id: string;
  author_name: string | null;
  body: string;
  created_at: string;
  vote_count: number;
  has_voted: boolean;
};
export type Thread = DiscussionEntry & {
  subject_id: number;
  module_number: number | null;
  document_id: number | null;
  document_title: string | null;
  document_slug: string | null;
  document_category: string | null;
  page_number: number | null;
  post_type: "question" | "discussion";
  title: string;
  accepted_reply_id: string | null;
  is_pinned: boolean;
  last_activity_at: string;
  reply_count: number;
  can_moderate: boolean;
};
export type Reply = DiscussionEntry & { thread_id: string };
export type ThreadInput = {
  p_subject_id: number;
  p_module_number: number | null;
  p_document_id: number | null;
  p_page_number: number | null;
  p_post_type: Thread["post_type"];
  p_title: string;
  p_body: string;
};
type Target = { p_thread_id: string | null; p_reply_id: string | null };
export type Action = "edit" | "delete" | "pin" | "unpin" | "report";

export type DiscussionFunctions = {
  create_discussion_thread: { Args: ThreadInput; Returns: string };
  create_discussion_reply: {
    Args: { p_thread_id: string; p_body: string };
    Returns: string;
  };
  set_discussion_answer: {
    Args: { p_thread_id: string; p_reply_id: string | null };
    Returns: undefined;
  };
  toggle_discussion_vote: { Args: Target; Returns: boolean };
  manage_discussion: {
    Args: Target & { p_action: Action; p_body: string; p_title: string };
    Returns: undefined;
  };
};
