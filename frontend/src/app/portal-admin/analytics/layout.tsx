import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Admin Analytics" };

export default function AnalyticsLayout({ children }: { children: ReactNode }) {
  return children;
}
