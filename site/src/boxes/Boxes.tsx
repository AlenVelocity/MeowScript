"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { boxIn } from "@/cat/box";
import { Brain } from "@/cat/brain";
import { Features } from "@/cat/Features";
import { Fur } from "@/cat/Fur";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { type BuildId, guessBuild } from "./machine";
import { pawsCoat, SITTER, SITTER_HEAD, sitterCoat } from "./sitter-coat";

export interface Build {
  id: BuildId;
  os: string;
  chip: string;
  file: string;
  href: string;
}

const SINK_MILLIS = 150;

function Carton() {
  return (
    <svg className="carton-back" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <g stroke="#2b130c" strokeWidth="5" strokeLinejoin="round">
        <path vectorEffect="non-scaling-stroke" d="M9 46L15 5H85L91 46Z" fill="#cf9556" />
        <path vectorEffect="non-scaling-stroke" d="M2 103L9 46H91L98 103Z" fill="#7b4c22" />
      </g>
    </svg>
  );
}

/** Folded out to the sides, in front of the cat. */
function Flaps() {
  return (
    <svg className="carton-flaps" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <g stroke="#2b130c" strokeWidth="5" strokeLinejoin="round" fill="#b97e43">
        <path vectorEffect="non-scaling-stroke" d="M2 100L9 44 1 18-7 70Z" />
        <path vectorEffect="non-scaling-stroke" d="M98 100L91 44 99 18 107 70Z" />
      </g>
    </svg>
  );
}

/** One box a build. The cat sits in the one that fits this machine, until another looks better. */
export function Boxes({ builds }: { builds: Build[] }) {
  const still = useReducedMotion();
  const roomRef = useRef<HTMLDivElement>(null);
  const catRef = useRef<HTMLDivElement>(null);
  const brainRef = useRef<Brain | null>(null);
  const seat = useRef<{ in: BuildId | null; next: BuildId | null; timer: number }>({ in: null, next: null, timer: 0 });
  const [fits, setFits] = useState<BuildId | null>(null);
  const [sent, setSent] = useState<Build | null>(null);

  const place = useCallback((id: BuildId) => {
    const room = roomRef.current;
    const cat = catRef.current;
    const front = room?.querySelector<HTMLElement>(`[data-box="${id}"] .carton-front`);
    if (!room || !cat || !front) return;
    const box = boxIn(room, front);
    cat.style.left = `${box.cx}px`;
    cat.style.top = `${box.top}px`;
  }, []);

  const sit = useCallback(
    (id: BuildId) => {
      const cat = catRef.current;
      const s = seat.current;
      if (!cat || s.next === id) return;
      s.next = id;
      if (s.timer) return;
      cat.dataset.up = "false";
      s.timer = window.setTimeout(
        () => {
          s.timer = 0;
          if (s.next === null) return;
          s.in = s.next;
          place(s.in);
          cat.dataset.up = "true";
          brainRef.current?.feel("content");
        },
        s.in === null || still ? 0 : SINK_MILLIS,
      );
    },
    [place, still],
  );

  useEffect(() => {
    const room = roomRef.current;
    if (!room) return;
    const brain = new Brain(room, still);
    brainRef.current = brain;
    brain.feel("content");
    let live = true;
    void guessBuild().then((id) => {
      if (!live) return;
      setFits(id);
      sit(id ?? "mac-arm");
    });
    const s = seat.current;
    const move = (event: PointerEvent) => brain.lookAt(event.clientX, event.clientY);
    window.addEventListener("pointermove", move, { passive: true });
    const resize = new ResizeObserver(() => s.in && place(s.in));
    resize.observe(room);
    return () => {
      live = false;
      window.clearTimeout(s.timer);
      s.timer = 0;
      s.next = null;
      window.removeEventListener("pointermove", move);
      resize.disconnect();
      brain.destroy();
    };
  }, [place, sit, still]);

  const send = (build: Build) => {
    setSent(build);
    // It goes with the box.
    if (catRef.current) catRef.current.dataset.up = "false";
    seat.current.next = null;
  };

  return (
    <>
      <div ref={roomRef} className="boxes">
        {builds.map((build) => (
          <div key={build.id} data-box={build.id} className="carton">
            <Carton />
            <a
              href={build.href}
              className="carton-front"
              onPointerEnter={() => sit(build.id)}
              onFocus={() => sit(build.id)}
              onClick={() => send(build)}
            >
              <Flaps />
              <span className="tape" aria-hidden="true" />
              <span className="shipping-label">
                <strong>{build.os}</strong>
                <span>{build.chip}</span>
                <code>{build.file}</code>
              </span>
              {fits === build.id && <span className="fits">Fits this machine</span>}
            </a>
          </div>
        ))}
        <div data-box="phone" className="carton carton-small">
          <Carton />
          <Link href="/#playground" className="carton-front" onPointerEnter={() => sit("phone")} onFocus={() => sit("phone")}>
            <Flaps />
            <span className="shipping-label">
              <strong>Phone</strong>
              <span>Nothing in this size. The playground fits.</span>
            </span>
          </Link>
        </div>
        <div ref={catRef} className="sitter" data-up="false" aria-hidden="true">
          <div className="sitter-window">
            <div className="sitter-cat" data-head-spot>
              <Fur coat={sitterCoat} />
              <Features head={SITTER_HEAD} width={SITTER.width} height={SITTER.height} />
            </div>
          </div>
          <div className="sitter-paws">
            <Fur coat={pawsCoat} />
          </div>
        </div>
      </div>
      <p role="status" className="sent">
        {sent && `${sent.file} is on its way. The cat is in the box. How to unpack it is below.`}
      </p>
    </>
  );
}
