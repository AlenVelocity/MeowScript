"use client";

import { useEffect, useRef, useState } from "react";
import { Brain, type Mood } from "@/cat/brain";
import { Features } from "@/cat/Features";
import { Fur } from "@/cat/Fur";
import { voice } from "@/cat/voice";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { LOAF, LOAF_HEAD, loafCoat } from "./loaf-coat";

/** What it does each time you push. The last one moves it. */
const NUDGES: { mood: Mood; says: string; shift: string }[] = [
  { mood: "bored", says: "There is a cat on it.", shift: "none" },
  { mood: "watching", says: "It looked at you.", shift: "translate(2%, 0) rotate(1.5deg)" },
  { mood: "forbidding", says: "It moved about a centimetre. That was the wrong way.", shift: "translate(-5%, 1%) rotate(-2deg)" },
  { mood: "asleep", says: "It went to sleep. It is heavier now.", shift: "translate(-4%, 3%) scale(1.03, 0.97)" },
  { mood: "grudge", says: "Fine. There was nothing under it.", shift: "translate(130vw, 0) rotate(8deg)" },
];

export function SatOn() {
  const still = useReducedMotion();
  const pageRef = useRef<HTMLDivElement>(null);
  const brainRef = useRef<Brain | null>(null);
  const [nudges, setNudges] = useState(0);
  const gone = nudges === NUDGES.length - 1;
  const { mood, says, shift } = NUDGES[nudges];

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const brain = new Brain(page, still);
    brainRef.current = brain;
    const look = (event: PointerEvent) => brain.lookAt(event.clientX, event.clientY);
    window.addEventListener("pointermove", look, { passive: true });
    return () => {
      window.removeEventListener("pointermove", look);
      brain.destroy();
    };
  }, [still]);

  useEffect(() => brainRef.current?.feel(mood), [mood, still]);

  const nudge = () => {
    voice.meow(0.62 + nudges * 0.08);
    setNudges((n) => Math.min(NUDGES.length - 1, n + 1));
  };

  return (
    <div className="sat-on">
      <div ref={pageRef} className="missing-page">
        <div className="missing-print" aria-hidden="true">
          <b>
            <span>4</span>
            <span>0</span>
            <span>4</span>
          </b>
          <span>The rest of this page is blank. It was blank before the cat, too.</span>
        </div>
        <div className="loaf" data-gone={gone} style={{ transform: shift }} onClick={gone ? undefined : nudge} aria-hidden="true">
          <Fur coat={loafCoat} />
          <Features head={LOAF_HEAD} width={LOAF.width} height={LOAF.height} />
        </div>
      </div>
      <div className="nudge">
        <button type="button" className="chunky" onClick={gone ? () => setNudges(0) : nudge}>
          {gone ? "Put the cat back" : "Nudge the cat"}
        </button>
        <p role="status">{says}</p>
      </div>
    </div>
  );
}
