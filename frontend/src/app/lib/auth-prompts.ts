"use client";

import { supabase } from "@/app/lib/api/core";

export type AuthPromptFeature =
  | "bookmark"
  | "sidebarBookmark"
  | "continueStudying"
  | "upload"
  | "contributionHistory"
  | "activityGraph"
  | "studyStreak"
  | "profile"
  | "comment"
  | "resourceRequest"
  | "studySets"
  | "documentChat"
  | "documentTutor"
  | "hybridSearch"
  | "download";

export type AuthPromptCopy = {
  title: string;
  description: string;
};

export const AUTH_PROMPT_COPY: Record<AuthPromptFeature, AuthPromptCopy> = {
  bookmark: {
    title: "Save this bookmark",
    description: "Sign in to sync your bookmarks and continue studying across all your devices.",
  },
  sidebarBookmark: {
    title: "Bookmark important resources",
    description: "Sign in to sync your bookmarks and continue studying across all your devices.",
  },
  continueStudying: {
    title: "Continue studying",
    description: "Sign in to pick up where you left off and get study suggestions based on your recent materials.",
  },
  upload: {
    title: "Contribute a resource",
    description: "Sign in to upload PDFs, track approvals, and build your contribution history.",
  },
  contributionHistory: {
    title: "View contribution history",
    description: "Sign in to see your uploaded resources, approval status, and download impact.",
  },
  activityGraph: {
    title: "View your activity graph",
    description: "Sign in to build a private activity graph from your bookmarks, uploads, and study sessions.",
  },
  studyStreak: {
    title: "Track your study streak",
    description: "Sign in to keep your study streak updated every time you return to your materials.",
  },
  profile: {
    title: "Open your profile",
    description: "Sign in to see your bookmarks, study streak, contribution history, and activity in one place.",
  },
  comment: {
    title: "Join the discussion",
    description: "Sign in to ask questions, help others, and add your insights to these notes.",
  },
  resourceRequest: {
    title: "Request a resource",
    description: "Sign in to ask for the notes you need and upvote what other students are missing.",
  },
  studySets: {
    title: "Generate flashcards and quizzes",
    description: "Sign in to generate flashcards and a practice quiz from this document.",
  },
  documentChat: {
    title: "Ask about this document",
    description: "Sign in to ask questions about this document and access your private chat history.",
  },
  documentTutor: {
    title: "Open Tutor Lab",
    description: "Sign in to request explanations, practice questions and feedback based on this document.",
  },
  hybridSearch: {
    title: "Try semantic search",
    description: "Sign in to search notes by meaning and jump straight to matching pages.",
  },
  download: {
    title: "Download this document",
    description: "Sign in to download a copy of this resource. You can keep viewing and streaming it without an account.",
  },
};

export const ensureDownloadAuth = async () => {
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user) return true;
  requestAuthPrompt("download");
  return false;
};

export const requestAuthPrompt = (feature: AuthPromptFeature) => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<AuthPromptFeature>("portal_auth_prompt", { detail: feature }));
};
