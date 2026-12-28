"use client";

import * as Tabs from "@radix-ui/react-tabs";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * The shell all three study artifacts share: one segmented tab bar over one
 * content well.
 *
 * Built on Radix Tabs rather than hand-rolled buttons for the roles and the
 * arrow-key/Home/End handling that comes with `Tabs.List`. Every panel is
 * `forceMount`ed, so switching tabs does not unmount the others and a
 * half-finished quiz, a flipped card, and an expanded key point all survive the
 * trip. Radix marks the inactive ones `hidden`, which keeps them out of the
 * accessibility tree and out of `getByRole` queries.
 *
 * The panel heading lives with the caller rather than here — the shell renders
 * before it is revealed, so a heading inside it would put a second copy of the
 * same element and id in the document.
 */

export type StudyTabDef = {
    value: string;
    label: string;
    icon: LucideIcon;
    /** Terse count shown beside the label, e.g. the number of cards. */
    meta?: string;
    content: ReactNode;
};

export default function StudyPanelShell({
    tabs,
    value,
    onValueChange,
}: {
    tabs: StudyTabDef[];
    value: string;
    onValueChange: (next: string) => void;
}) {
    const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.value === value));

    return (
        <Tabs.Root value={value} onValueChange={onValueChange} className="w-full min-w-0">
            {/*
              No `gap` between triggers: the indicator is positioned by
              `translateX(index * 100%)` of its own width, which is only exact
              while the columns tile the track edge to edge.
            */}
            <div className="overflow-x-auto">
                <Tabs.List
                    loop
                    aria-label="Study tools"
                    className="relative grid min-w-max rounded-lg border border-border bg-surface-hover p-1"
                    style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(5rem, 1fr))` }}
                >
                    <span
                        aria-hidden="true"
                        className="motion-sidebar pointer-events-none absolute inset-y-1 left-1 rounded-md border border-border bg-surface shadow-[0_1px_2px_rgba(17,17,19,0.04)] dark:shadow-none"
                        style={{
                            width: `calc((100% - 0.5rem) / ${tabs.length})`,
                            transform: `translateX(${activeIndex * 100}%)`,
                        }}
                    />
                    {tabs.map((tab) => {
                        const Icon = tab.icon;
                        return (
                            <Tabs.Trigger
                                key={tab.value}
                                value={tab.value}
                                className="motion-hover relative z-10 flex flex-col items-center justify-center gap-1 rounded-md px-2.5 py-2 text-sm font-medium text-muted data-[state=active]:text-foreground sm:flex-row sm:gap-2"
                            >
                                <Icon size={14} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
                                <span className="truncate">{tab.label}</span>
                                {tab.meta && (
                                    <span className="font-mono text-xs text-subtle tabular-nums">{tab.meta}</span>
                                )}
                            </Tabs.Trigger>
                        );
                    })}
                </Tabs.List>
            </div>

            {tabs.map((tab) => (
                /*
                  `forceMount` keeps the panel mounted, but it also makes Radix
                  compute `hidden: !(forceMount || isSelected)` — always false — so
                  every panel would render at once. The explicit `hidden` is what
                  actually hides the inactive ones: props spread after Radix's own,
                  so this wins. `data-state` is still Radix's, which is what the
                  entrance animation keys off.
                */
                <Tabs.Content
                    key={tab.value}
                    value={tab.value}
                    forceMount
                    hidden={tab.value !== value}
                    className="study-panel mt-5 focus-visible:outline-none"
                >
                    {tab.content}
                </Tabs.Content>
            ))}
        </Tabs.Root>
    );
}

