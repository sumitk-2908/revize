"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";

const recentSchema = z.object({
  href: z.string().regex(/^\/subject\/[^/?#\\]+(?:\/[^/?#\\]+){0,2}$/),
  label: z.string().min(1),
  kind: z.enum(["Document", "Note", "Module", "Subject"]),
  openedAt: z.number().nonnegative(),
});

type Recent = z.infer<typeof recentSchema>;
export type SearchDestination = Omit<Recent, "openedAt">;
const limit = 5;

function readHistory(key: string): Recent[] {
  try {
    return recentSchema.array().parse(JSON.parse(localStorage.getItem(key) ?? "[]")).slice(0, limit);
  } catch {
    return [];
  }
}

export function openedAgo(timestamp: number, now: number) {
  const elapsed = Math.max(0, now - timestamp);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (elapsed < minute) return "just now";
  if (elapsed < hour) return `${Math.floor(elapsed / minute)}m ago`;
  if (elapsed < day) return `${Math.floor(elapsed / hour)}h ago`;
  if (elapsed < 2 * day) return "yesterday";
  return `${Math.floor(elapsed / day)}d ago`;
}

export function useSearchHistory(accountId: string | undefined, open: boolean) {
  const key = `revize:search-destinations:${accountId ?? "guest"}`;
  const [stored, setStored] = useState(() => ({ key, entries: readHistory(key) }));
  const [now, setNow] = useState(Date.now);

  // Switch lists before rendering a different account's palette.
  if (stored.key !== key) setStored({ key, entries: readHistory(key) });

  useEffect(() => {
    if (!open) return;
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const save = useCallback((entries: Recent[]) => {
    setStored({ key, entries });
    try {
      if (entries.length) localStorage.setItem(key, JSON.stringify(entries));
      else localStorage.removeItem(key);
    } catch {
      // Keep history available in memory when storage is disabled.
    }
  }, [key]);

  const addToHistory = useCallback((destination: SearchDestination) => {
    const entry = { ...destination, openedAt: Date.now() };
    save([entry, ...stored.entries.filter(item => item.href !== entry.href)].slice(0, limit));
  }, [save, stored.entries]);

  return {
    history: stored.entries,
    now,
    addToHistory,
    removeFromHistory: (href: string) => save(stored.entries.filter(item => item.href !== href)),
    clearHistory: () => save([]),
  };
}
