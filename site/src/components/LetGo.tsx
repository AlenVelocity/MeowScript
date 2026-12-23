"use client";

import { useEffect, useRef } from "react";

/** Seconds for each screen of the way down. */
const PACE = 1.5;

/** Falls all the way down by itself. Anything you do yourself stops it. */
export function LetGo() {
  const frame = useRef(0);
  useEffect(() => {
    const stop = () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
    const kinds = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const kind of kinds) window.addEventListener(kind, stop, { passive: true });
    return () => {
      stop();
      for (const kind of kinds) window.removeEventListener(kind, stop);
    };
  }, []);

  const go = () => {
    const from = window.scrollY, end = () => document.documentElement.scrollHeight - window.innerHeight;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return window.scrollTo({ top: end(), behavior: "instant" });
    const long = Math.max(1, ((end() - from) / window.innerHeight) * PACE * 1000), began = performance.now();
    const step = (now: number) => {
      const f = Math.min(1, (now - began) / long);
      // Slow to start with, like anything that is dropped, and slow again for the landing.
      const e = f < 0.12 ? (f * f) / (2 * 0.12 * 0.86) : f < 0.84 ? (f - 0.06) / 0.86 : 1 - ((1 - f) * (1 - f)) / (2 * 0.16 * 0.86);
      window.scrollTo({ top: from + (end() - from) * e, behavior: "instant" });
      frame.current = f < 1 ? requestAnimationFrame(step) : 0;
    };
    frame.current = requestAnimationFrame(step);
  };

  return (
    <button type="button" className="ask let-go" data-ask onClick={go}>
      Let go
    </button>
  );
}
