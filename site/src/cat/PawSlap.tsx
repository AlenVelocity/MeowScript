"use client";

import { useEffect, useRef } from "react";
import { slapCoat } from "./coats";
import { Fur } from "./Fur";
import { voice } from "./voice";

/** Lands on the code when a program gets a "Paws off!". Each new value of `times` is another slap. */
export function PawSlap({ times, still }: { times: number; still: boolean }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const paw = ref.current;
    if (!paw || times === 0) return;
    voice.slap();
    const shown = { visibility: "visible" };
    const slap = still
      ? paw.animate([shown, shown], 900)
      : paw.animate(
          [
            { ...shown, transform: "translateY(105%) scale(0.96)", easing: "cubic-bezier(0.5, 0, 0.9, 0.5)" },
            { ...shown, transform: "scale(1.05, 0.95)", offset: 0.11, easing: "ease-out" },
            { ...shown, transform: "none", offset: 0.18, easing: "linear" },
            { ...shown, transform: "none", offset: 0.6, easing: "ease-in" },
            { ...shown, transform: "translateY(5%)", offset: 0.78, easing: "ease-in" },
            { ...shown, transform: "translateY(105%)" },
          ],
          1250,
        );
    return () => slap.cancel();
  }, [times, still]);

  return (
    <div ref={ref} className="slap" aria-hidden="true">
      <Fur coat={slapCoat} />
      <svg viewBox="0 0 320 320" fill="#f58ea2" stroke="#2b130c" strokeWidth="7">
        <ellipse cx="50" cy="116" rx="26" ry="33" transform="rotate(-22 50 116)" />
        <ellipse cx="121" cy="60" rx="28" ry="36" transform="rotate(-7 121 60)" />
        <ellipse cx="199" cy="60" rx="28" ry="36" transform="rotate(7 199 60)" />
        <ellipse cx="270" cy="116" rx="26" ry="33" transform="rotate(22 270 116)" />
        <path d="M160 128C194 128 208 156 230 178 254 202 246 240 212 242 192 243 178 234 160 234S128 243 108 242C74 240 66 202 90 178 112 156 126 128 160 128Z" />
        <path d="M126 164C134 150 146 143 160 143" fill="none" stroke="#ffd9e0" strokeLinecap="round" />
      </svg>
    </div>
  );
}
