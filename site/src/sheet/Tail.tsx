"use client";

import { useEffect, useRef } from "react";
import { onTail } from "./engine";

/** The only part of the cat anyone gets to see. `tail` means return, so that is what it does. */
export function Tail() {
  const path = useRef<SVGPathElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let placed = -1e4;
    return onTail((d, x) => {
      path.current?.setAttribute("d", d);
      // It swings. The words only move if it hangs somewhere else altogether.
      if (!button.current || x === null || Math.abs(x - placed) < 60) return;
      placed = x;
      button.current.style.left = `clamp(50px, ${Math.round(x)}px, 100% - 280px)`;
    });
  }, []);
  const toTop = () => {
    document.getElementById("main")?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  };
  return (
    <>
      <svg className="tail" aria-hidden="true">
        <path ref={path} fill="currentColor" />
      </svg>
      <button ref={button} type="button" className="tail-button" onClick={toTop}>
        <code>tail;</code>
        <span>Return to the top</span>
      </button>
    </>
  );
}
