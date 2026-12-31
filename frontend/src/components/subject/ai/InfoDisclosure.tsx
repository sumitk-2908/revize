"use client";

import { useEffect, useId, useRef, useState } from "react";
import { HelpCircle } from "lucide-react";

interface InfoDisclosureProps {
    label: string;
    content: string;
    align?: "left" | "right";
    side?: "top" | "bottom";
    className?: string;
}

/**
 * Compact click-to-toggle `?` help disclosure for inline disclaimers and formatting tips.
 * Position against the containing relative row so the panel fits even when
 * the trigger sits at the end of a truncated label.
 */
export function InfoDisclosure({
    label,
    content,
    align = "left",
    side = "top",
    className = "",
}: InfoDisclosureProps) {
    const [open, setOpen] = useState(false);
    const panelId = useId();
    const containerRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        if (!open) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setOpen(false);
            }
        };

        const handlePointerDown = (event: PointerEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setOpen(false);
            }
        };

        document.addEventListener("keydown", handleKeyDown);
        document.addEventListener("pointerdown", handlePointerDown);
        return () => {
            document.removeEventListener("keydown", handleKeyDown);
            document.removeEventListener("pointerdown", handlePointerDown);
        };
    }, [open]);

    return (
        <span ref={containerRef} className={`inline-flex shrink-0 items-center ${className}`}>
            <button
                type="button"
                aria-label={label}
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOpen((current) => !current)}
                className={`motion-hover inline-flex size-5 items-center justify-center rounded-full text-subtle outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface ${open ? "bg-surface-hover text-foreground" : ""}`}
            >
                <HelpCircle size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
            {open && (
                <span
                    id={panelId}
                    role="dialog"
                    aria-label={label}
                    className={`motion-dropdown absolute z-30 w-64 max-w-full rounded-xl border border-border bg-surface p-3 text-xs leading-relaxed font-normal text-muted shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none ${side === "bottom" ? "top-full mt-2" : "bottom-full mb-2"} ${align === "right" ? "right-0" : "left-0"}`}
                >
                    {content}
                </span>
            )}
        </span>
    );
}
