"use client";

import Link from "next/link";
import { ArrowRight, Files } from "lucide-react";
import {
  patternStyle,
  type CardLayoutKey,
  type ResolvedSubjectDesign,
} from "@/app/lib/subject-design";
import { normalizeSubjectTitle } from "@/app/lib/subject-config";

export interface SubjectCardProps {
  /** Subject display name. */
  name: string;
  /** Approved resource count, shown in the footer. */
  count: number;
  design: ResolvedSubjectDesign;
  /** Where the card links to. Omit to render a non-navigating card, as the admin preview does. */
  href?: string;
  tabIndex?: number;
  onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
  /** Callback ref to the card root, so the grid can move focus between cards. */
  ref?: (element: HTMLElement | null) => void;
}

/**
 * One subject tile in the subject grid, rendered from an admin-chosen design.
 *
 * Deliberately shared with the admin designer's preview: if the preview used its own markup
 * it would drift from what students actually see. Pass `href` for the real grid, omit it for
 * a preview.
 */
export default function SubjectCard({
  name,
  count,
  design,
  href,
  tabIndex,
  onKeyDown,
  ref,
}: SubjectCardProps) {
  const { theme, Icon, layout, pattern, badge, span } = design;
  const isWide = span === "wide";
  const solid = layout === "solid";
  const band = layout === "gradient";
  const compact = layout === "minimal";
  const ink = solid ? "text-white" : theme.icon;
  const shell: Record<CardLayoutKey, string> = {
    classic: "border border-border bg-surface",
    gradient: "border border-border bg-surface",
    spotlight: "border border-border bg-surface",
    minimal: "border border-border bg-surface",
    solid: `border border-transparent text-white ${theme.fill}`,
    outline: `border-2 ${theme.border} bg-surface`,
  };

  const body = (
    <>
      {band && (
        <div aria-hidden className={`absolute inset-x-0 top-0 h-18 bg-linear-to-br ${theme.gradient}`} />
      )}
      {layout === "spotlight" && (
        <Icon aria-hidden className={`absolute -top-5 -right-4 opacity-[0.09] ${ink}`} size={112} strokeWidth={1.25} />
      )}
      {pattern !== "none" && (
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-0 [mask-image:linear-gradient(225deg,black,transparent_55%)] ${band ? "text-white" : ink}`}
          style={patternStyle(pattern)}
        />
      )}

      <div className="relative flex flex-1 flex-col p-4 sm:p-5">
        <div className={`flex gap-3 ${compact ? "items-center" : isWide && !band ? "flex-col sm:flex-row sm:items-center" : "flex-col"}`}>
          <div className="flex shrink-0 items-center">
            <span className={`flex shrink-0 items-center justify-center rounded-lg ${compact ? "" : "size-10"} ${
              solid || band ? "bg-white/15 text-white" : compact ? ink : `${theme.iconBg} ${ink}`
            }`}>
              <Icon aria-hidden size={compact ? 21 : 24} strokeWidth={1.75} />
            </span>
            {layout === "classic" && (
              <span aria-hidden className={`absolute top-0 left-4 h-[3px] w-10 rounded-b-sm bg-current sm:left-5 ${ink}`} />
            )}
          </div>
          <h2 className={`min-w-0 font-semibold leading-snug tracking-[-0.015em] [overflow-wrap:anywhere] ${
            band ? "mt-5" : ""
          } ${isWide || layout === "spotlight" ? "text-2xl" : "text-xl"} ${solid ? "" : "text-foreground"}`}>
            {normalizeSubjectTitle(name)}
          </h2>
        </div>

        <div className="mt-auto pt-5">
          <div className={`flex flex-wrap items-center gap-2 border-t pt-3 ${solid ? "border-white/25" : "border-border"}`}>
            <span className={`inline-flex items-center gap-1.5 font-mono text-sm tabular-nums ${solid ? "" : "text-muted"}`}>
              <Files aria-hidden size={14} />
              {count > 0 ? `${count} ${count === 1 ? "file" : "files"}` : "No files yet"}
            </span>
            {badge && (
              <span className={`min-w-0 rounded px-2 py-0.5 text-sm font-medium [overflow-wrap:anywhere] ${
                solid ? "bg-black/20" : `${theme.iconBg} ${ink}`
              }`}>
                {badge}
              </span>
            )}
            <ArrowRight aria-hidden size={17} className={`ml-auto shrink-0 ${ink}`} />
          </div>
        </div>
      </div>
    </>
  );

  const className = `relative flex w-full min-w-0 flex-col overflow-hidden rounded-xl text-left ${shell[layout]} ${
    href ? "motion-hover motion-active hover:shadow-md hover:ring-1 hover:ring-border-strong" : ""
  }`;

  if (!href) {
    return (
      <div ref={ref} className={className}>
        {body}
      </div>
    );
  }

  return (
    <Link
      href={href}
      ref={ref}
      tabIndex={tabIndex}
      onKeyDown={onKeyDown}
      className={className}
    >
      {body}
    </Link>
  );
}
