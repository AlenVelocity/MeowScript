"use client";

import { feed } from "@/lib/feed";

/** Hands a program to the playground and runs it. */
export function FeedButton({ code, className, children }: { code: string; className?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={className}
      onClick={(event) => feed(code, event.currentTarget)}
    >
      {children}
    </button>
  );
}
