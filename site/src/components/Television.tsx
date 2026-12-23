"use client";

import { VT323 } from "next/font/google";
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { voice } from "@/lib/voice";
import { backToRest } from "@/lib/rest";
import { usePlayground, type Playground } from "@/lib/use-playground";
import { Code, Log, RunKey, State } from "./Playground";
import { Programs } from "./Programs";

/** What a television writes with. */
const tube = VT323({ subsets: ["latin"], weight: "400", variable: "--font-tube", display: "swap", preload: false, adjustFontFallback: false });

/** The playground, on a television that somebody left on the roof. What it prints also goes on the sign across the street. */
export function Television() {
  const play = usePlayground(), { running } = play;
  useEffect(() => {
    if (running) backToRest();
  }, [running]);
  useEffect(() => {
    if (play.turns) voice.dial();
  }, [play.turns]);
  return (
    <section aria-label="Playground" className={`tv ${tube.variable}`} data-tv data-channel={play.channel} data-running={play.running}>
      <div className="tv-glass">
        <div className="tv-picture" data-tune={play.turns ? (play.turns % 2 ? "a" : "b") : undefined}>
          <div className="tv-top">
            <Programs play={play} />
            {/* Room for Share, once there is something to share with. */}
            <State play={play} />
          </div>
          <div className="tv-code">
            <Code play={play} />
          </div>
          <Log play={play} />
        </div>
      </div>
      <span className="tv-maker" aria-hidden>
        Catode
      </span>
      <Dial play={play} />
      <span className="tv-word" aria-hidden>
        Programs
      </span>
      <RunKey play={play} className="tv-run" />
    </section>
  );
}

/** How far it has to be turned for the next one. */
const NOTCH = 36;

/** The dial is on the television. This is what a hand goes on: press it for the next program, or turn it. */
function Dial({ play }: { play: Playground }) {
  const held = useRef<{ id: number; angle: number; moved: boolean } | null>(null);
  const angle = (event: PointerEvent<HTMLElement>) => {
    const r = event.currentTarget.getBoundingClientRect();
    return (Math.atan2(event.clientY - r.top - r.height / 2, event.clientX - r.left - r.width / 2) * 180) / Math.PI;
  };
  const onKey = (event: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    play.turn(by);
  };
  return (
    <button
      type="button"
      className="tv-dial"
      data-key="dial"
      aria-label="Next program"
      onKeyDown={onKey}
      onPointerDown={(event) => {
        held.current = { id: event.pointerId, angle: angle(event), moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const h = held.current;
        if (!h || h.id !== event.pointerId) return;
        const off = ((angle(event) - h.angle + 540) % 360) - 180, notches = Math.trunc(off / (NOTCH * 0.7));
        if (!notches) return;
        h.moved = true;
        h.angle += notches * NOTCH;
        play.turn(notches);
      }}
      onPointerCancel={() => (held.current = null)}
      onClick={() => {
        if (!held.current?.moved) play.turn(1);
        held.current = null;
      }}
    />
  );
}
