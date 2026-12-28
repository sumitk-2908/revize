"use client";

import { useEffect, useState } from "react";
import { Award, X } from "lucide-react";

interface ToastProps {
  title: string;
  description: string;
  duration?: number;
  onClose: () => void;
}

export default function AchievementToast({
  title,
  description,
  duration = 5000,
  onClose,
}: ToastProps) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const enter = setTimeout(() => setIsVisible(true), 40);

    const timer = setTimeout(() => {
      setIsVisible(false);
      setTimeout(onClose, 260);
    }, duration);

    return () => {
      clearTimeout(enter);
      clearTimeout(timer);
    };
  }, [duration, onClose]);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`premium-transition fixed right-6 bottom-6 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-border bg-surface p-4 shadow-[0_8px_24px_rgba(17,17,19,0.08)] dark:shadow-none ${
        isVisible
          ? "translate-y-0 opacity-100"
          : "pointer-events-none translate-y-3 opacity-0"
      }`}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-foreground">
        <Award size={16} strokeWidth={1.5} aria-hidden="true" />
      </div>

      <div className="min-w-0 flex-1">
        <h4 className="text-sm font-medium text-foreground">
          Badge earned
        </h4>
        <p className="mt-0.5 text-xs font-medium text-ribbon-text">
          {title}
        </p>
        <p className="mt-1 text-xs text-muted">
          {description}
        </p>
      </div>

      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => setIsVisible(false)}
        className="motion-hover shrink-0 rounded-md p-0.5 text-subtle hover:text-foreground"
      >
        <X size={15} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}
