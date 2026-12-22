"use client";

import { useEffect, useState } from "react";

/** A command to paste into a terminal. */
export function CommandLine({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // No clipboard access. The command is right there to select.
    }
  };

  return (
    <div className="command">
      {label && <p>{label}</p>}
      <div className="command-box">
        <pre>
          <code>{code}</code>
        </pre>
        <button type="button" onClick={copy}>
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
    </div>
  );
}
