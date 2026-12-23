"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Fall } from "@/fall/fall";
import { askEarly, at, plateFile } from "@/lib/early";
import { connectSky } from "@/lib/sky";
import { useReducedMotion } from "@/lib/use-reduced-motion";

// Use the same URLs for the loading screen and the first WebGL frame.
const dawn = {
  "--dawn": `url("${at(plateFile("dawn", false))}")`,
  "--dawn-small": `url("${at(plateFile("dawn", true))}")`,
} as CSSProperties;

/** Whether this is likely a device that would rather draw less. */
const isSmall = () => window.matchMedia("(pointer: coarse)").matches || Math.min(window.innerWidth, window.innerHeight) < 560;

/** Keeps whatever the keyboard has got to between the top of the page and the playground. Things in the sky say themselves where they are. */
function bringIntoView(el: EventTarget | null, fall: Fall | null) {
  if (!(el instanceof HTMLElement) || !el.closest("main") || !el.matches(":focus-visible")) return;
  requestAnimationFrame(() => {
    const best = fall?.best(el);
    if (best != null) return window.scrollTo({ top: best });
    const dock = document.querySelector<HTMLElement>(".dock:not([hidden])");
    if (dock?.contains(el)) return;
    const top = 72, bottom = window.innerHeight - (dock?.offsetHeight ?? 0) - 16, at = el.getBoundingClientRect();
    if (at.top < top || at.bottom > bottom) window.scrollTo({ top: window.scrollY + (at.top + at.bottom - top - bottom) / 2 });
  });
}

/** The sky behind every page, with the cat in it. Everything on it is decoration except the cat, which is a button. */
export function Sky() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const fall = useRef<Fall | null>(null);
  const [state, setState] = useState<"waiting" | "on" | "off">("waiting");
  const still = useReducedMotion();
  const path = usePathname();

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let live = true;
    const off: (() => void)[] = [];
    const begin = async () => {
      try {
        const small = isSmall();
        askEarly(document.querySelector<HTMLElement>("[data-act]")?.dataset.act ?? "trip", small);
        const { createWorld } = await import("@/fall/world");
        if (!live) return;
        const made = await createWorld(el, { still: window.matchMedia("(prefers-reduced-motion: reduce)").matches, small });
        if (!live) return made.dispose();
        fall.current = made;
        off.push(connectSky(made));
        const at = { x: 0, y: 0, r: 0 };
        made.onFrame = () => {
          const button = handle.current;
          if (!button) return;
          button.style.visibility = made.hidden ? "hidden" : "";
          made.outline(at);
          button.style.transform = `translate(${(at.x - at.r).toFixed(1)}px, ${(at.y - at.r).toFixed(1)}px)`;
          button.style.width = button.style.height = `${(at.r * 2).toFixed(1)}px`;
        };
        made.draw();
        setState("on");
        // Heard about below, but it can go wrong before anybody gets there.
        made.rest.catch(() => {});
        // What stood in for it stays until it can be seen.
        await new Promise((done) => setTimeout(done, 460));
        if (!live) return;
        document.documentElement.dataset.sky = "on";
        await made.rest;
      } catch (error) {
        console.warn("The sky could not be drawn here.", error);
        if (!live) return;
        setState("off");
        off.splice(0).forEach((f) => f());
        fall.current?.dispose();
        fall.current = null;
        document.documentElement.dataset.sky = "off";
      }
    };
    void begin();

    const measure = () => fall.current?.measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    window.addEventListener("resize", measure);
    const onScroll = () => fall.current?.draw();
    window.addEventListener("scroll", onScroll, { passive: true });
    const onPointer = (event: PointerEvent) => {
      const f = fall.current;
      if (!f || event.pointerType !== "mouse") return;
      f.pointer.x = event.clientX;
      f.pointer.y = event.clientY;
      f.pointer.seen = true;
    };
    window.addEventListener("pointermove", onPointer, { passive: true });
    const onFocus = (event: FocusEvent) => bringIntoView(event.target, fall.current);
    window.addEventListener("focusin", onFocus);
    const onVisibility = () => (document.hidden ? fall.current?.pause() : fall.current?.resume());
    document.addEventListener("visibilitychange", onVisibility);
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("focusin", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      off.forEach((f) => f());
      fall.current?.dispose();
      fall.current = null;
    };
  }, []);

  // A new page has its own places for things.
  useEffect(() => {
    const frame = requestAnimationFrame(() => fall.current?.arrive());
    return () => cancelAnimationFrame(frame);
  }, [path]);

  useEffect(() => {
    if (fall.current && fall.current.still !== still) fall.current.setStill(still);
  }, [still]);

  return (
    <>
      <div className="sky" data-state={state} style={dawn} aria-hidden>
        <canvas ref={canvas} />
      </div>
      <div className="sky-foot" aria-hidden />
      <button
        ref={handle}
        type="button"
        className="cat-handle"
        hidden={state !== "on"}
        aria-label="Pet the cat"
        aria-describedby="cat-help"
        aria-keyshortcuts="Shift+Enter"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          fall.current?.grab(event.nativeEvent);
        }}
        onPointerMove={(event) => fall.current?.drag(event.nativeEvent)}
        onPointerUp={(event) => fall.current?.release(event.nativeEvent)}
        onPointerCancel={(event) => fall.current?.cancelGrab(event.pointerId)}
        onLostPointerCapture={(event) => fall.current?.cancelGrab(event.pointerId)}
        onClick={(event) => {
          // Keyboard and assistive activation have no pointer release.
          if (event.detail === 0) fall.current?.pet();
        }}
        onKeyDown={(event) => {
          if (!event.shiftKey || event.key !== "Enter") return;
          event.preventDefault();
          if (!event.repeat) fall.current?.shove();
        }}
      />
      <span hidden id="cat-help">
        Hold and stroke to keep petting. Drag away or press Shift and Enter to throw.
      </span>
    </>
  );
}
