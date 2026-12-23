"use client";

import { feed } from "@/lib/feed";

/** Hands a program to the dock and runs it. */
export function FeedButton({ code, className, children }: { code: string; className?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={className}
      onClick={(event) => {
        const asks = event.currentTarget.closest("[data-asks]");
        feed(code, asks?.matches("[data-box]") ? asks : asks?.querySelector("[data-letters]"));
      }}
    >
      {children}
    </button>
  );
}
