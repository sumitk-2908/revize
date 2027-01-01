"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Bot, X } from "lucide-react";
import AiTriagePanel from "./AiTriagePanel";

export default function AiContentPanel({ documentId, title }: { documentId: number; title: string }) {
    return (
        <Dialog.Root>
            <Dialog.Trigger asChild>
                <button type="button" className="motion-hover motion-active flex items-center justify-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/20" title={`Review triage and indexing for ${title}`}>
                    <Bot size={13} /> Triage &amp; Index
                </button>
            </Dialog.Trigger>
            <Dialog.Portal>
                <Dialog.Overlay className="motion-modal fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
                <Dialog.Content className="motion-modal fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100%-2rem)] max-w-4xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
                    <div className="flex items-start justify-between gap-4 border-b border-border p-5">
                        <div className="min-w-0">
                            <Dialog.Title className="flex items-center gap-2 text-lg font-bold text-foreground"><Bot size={18} className="text-primary" /> Triage &amp; Index</Dialog.Title>
                            <Dialog.Description className="mt-1 truncate text-xs text-muted">{title}</Dialog.Description>
                        </div>
                        <Dialog.Close asChild><button type="button" aria-label="Close" className="text-muted hover:text-foreground"><X size={19} /></button></Dialog.Close>
                    </div>
                    <div className="min-h-0 overflow-y-auto p-5">
                        <AiTriagePanel documentId={documentId} />
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
