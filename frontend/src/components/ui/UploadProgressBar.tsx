"use client";

import Link from "next/link";
import { UploadCloud, CheckCircle, AlertCircle, ServerCog, ExternalLink } from "lucide-react";
import { UploadState } from "@/app/lib/api/documents";

interface UploadProgressBarProps {
  state: UploadState;
  progress: number;
  fileName?: string;
  errorMessage?: string;
  existingDocumentHref?: string;
}

export default function UploadProgressBar({
  state,
  progress,
  fileName,
  errorMessage,
  existingDocumentHref,
}: UploadProgressBarProps) {
  if (state === "idle") return null;

  return (
    <div aria-live="polite" className="mt-4 overflow-hidden rounded-xl border border-border bg-background p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          {/* Dynamic Icon based on state */}
          <div
            className={`flex size-10 items-center justify-center rounded-xl text-white transition-colors
            ${state === "uploading"
                ? "bg-blue-500"
                : state === "processing"
                  ? "bg-amber-500"
                  : state === "success"
                    ? "bg-emerald-500"
                    : "bg-red-500"
              }`}
          >
            {state === "uploading" && (
              <UploadCloud size={20} strokeWidth={1.5} />
            )}
            {state === "processing" && (
              <ServerCog size={20} className="animate-spin" />
            )}
            {state === "success" && <CheckCircle size={20} />}
            {state === "error" && <AlertCircle size={20} />}
          </div>

          <div>
            <h4 className="text-sm font-medium text-foreground">
              {state === "uploading" && "Uploading document"}
              {state === "processing" &&
                "Extracting metadata and processing"}
              {state === "success" && "Upload complete"}
              {state === "error" && "Upload failed"}
            </h4>

            <p className="text-xs text-muted">
              {state === "error"
                ? errorMessage
                : fileName || "Large files may take a moment to process."}
            </p>
            {state === "error" && existingDocumentHref && (
              <Link
                href={existingDocumentHref}
                className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
              >
                View existing document <ExternalLink size={12} />
              </Link>
            )}
          </div>
        </div>

        {/* Progress Percentage */}
        {(state === "uploading" || state === "processing") && (
          <span className="font-mono text-sm font-medium text-foreground tabular-nums">
            {progress}%
          </span>
        )}
      </div>

      {/* Progress Bar Track */}
      <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
        <div
          className={`h-full rounded-full transition-[width,background-color] duration-200 ease-out
            ${state === "error"
              ? "bg-red-500"
              : state === "success"
                ? "bg-emerald-500"
                : state === "processing"
                  ? "bg-amber-500"
                  : "bg-blue-500"
            }`}
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}
