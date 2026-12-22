"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { Engine, theSheet } from "./engine";

/** Without a sheet the words are ordinary text, and have to be told to fit. */
function writePlainly(): () => void {
  document.documentElement.dataset.sheet = "off";
  const fit = () => {
    for (const word of document.querySelectorAll<HTMLElement>(".inked > span")) {
      word.style.fontSize = "";
      const room = word.parentElement!.clientWidth;
      if (word.offsetWidth > room) word.style.fontSize = `${room / word.offsetWidth}em`;
    }
  };
  const watcher = new ResizeObserver(fit);
  watcher.observe(document.body);
  return () => watcher.disconnect();
}

/**
 * The sheet itself, once for the whole site, so the cat is still there after following a link.
 * Without WebGL2 the page keeps the flat lines from globals.css and ordinary lettering.
 */
export function Sheet() {
  const still = useReducedMotion();
  const holder = useRef<HTMLDivElement>(null);
  const path = usePathname();

  useEffect(() => {
    const canvas = document.createElement("canvas");
    let engine: Engine | null = null;
    let gone = false;
    let stopFitting: (() => void) | null = null;
    const giveUp = () => {
      engine = null;
      stopFitting = writePlainly();
    };
    holder.current?.append(canvas);
    // Lettering is drawn from the page's own font, so it has to have arrived.
    void document.fonts.ready.then(() => {
      if (gone) return;
      engine = Engine.start(canvas, still, giveUp);
      if (!engine) giveUp();
    });
    return () => {
      gone = true;
      engine?.dispose();
      stopFitting?.();
      delete document.documentElement.dataset.sheet;
      canvas.remove();
    };
  }, [still]);

  useEffect(() => {
    theSheet()?.arrive();
  }, [path]);

  return <div ref={holder} className="sheet" aria-hidden="true" />;
}
