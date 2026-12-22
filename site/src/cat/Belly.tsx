"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { armCoat, bellyCoat } from "./coats";
import { Fur } from "./Fur";
import { FurText } from "./FurText";
import { voice } from "./voice";

const KEY = "meowscript.caught";
/** How much stroking it puts up with, in pixels of pointer travel. */
const PATIENCE = 620;
const GRIP_MILLIS = 1700;

function remember(times: number): void {
  try {
    window.localStorage.setItem(KEY, String(times));
  } catch {
    // It will forgive you, then.
  }
}

function recall(): number {
  try {
    return Number(window.localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

function verdict(times: number): string {
  if (times === 0) return "It rolled over and showed you its belly. That means it trusts you.";
  if (times === 1) return "It was a trap.";
  if (times === 2) return "It was the same trap.";
  if (times === 3) return "You saw what happened the last three times.";
  return `Caught ${times} times. The cat could do this all day.`;
}

const LIMBS = ["front-left", "front-right", "hind-left", "hind-right"] as const;

export function Belly() {
  const still = useReducedMotion();
  const rootRef = useRef<HTMLElement>(null);
  const trapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const energy = useRef({ value: 0, at: 0 });
  const timer = useRef(0);
  const [caught, setCaught] = useState(false);
  const [times, setTimes] = useState(0);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => live && setTimes(recall()));
    return () => {
      live = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  const spring = useCallback(
    (x: number, y: number) => {
      const trap = trapRef.current;
      const root = rootRef.current;
      if (!trap || !root || timer.current) return;
      const margin = Math.min(150, root.clientWidth * 0.3);
      trap.style.left = `${Math.min(root.clientWidth - margin, Math.max(margin, x))}px`;
      trap.style.top = `${Math.min(root.clientHeight - 150, Math.max(170, y))}px`;
      setCaught(true);
      voice.purr(false);
      voice.hiss();
      setTimes((n) => {
        remember(n + 1);
        return n + 1;
      });
      timer.current = window.setTimeout(
        () => {
          timer.current = 0;
          energy.current.value = 0;
          setCaught(false);
        },
        still ? GRIP_MILLIS * 1.5 : GRIP_MILLIS,
      );
    },
    [still],
  );

  const onPet = useCallback(
    (distance: number, x: number, y: number) => {
      const now = performance.now();
      const e = energy.current;
      e.value = Math.max(0, e.value - (now - e.at) * 0.35) + Math.min(distance, 90);
      e.at = now;
      voice.purr(e.value > 120);
      if (e.value > PATIENCE) spring(x, y);
    },
    [spring],
  );

  const poke = () => {
    const button = buttonRef.current;
    const root = rootRef.current;
    if (!button || !root) return;
    const box = button.getBoundingClientRect();
    const origin = root.getBoundingClientRect();
    spring(box.left + box.width / 2 - origin.left, box.top + box.height / 2 - origin.top);
  };

  return (
    <section ref={rootRef} aria-labelledby="belly-title" className="belly" data-caught={caught}>
      <Fur coat={bellyCoat} pettable onPet={onPet} />
      <div className="belly-text">
        <h2 id="belly-title" className="fur-heading">
          <FurText>The belly</FurText>
        </h2>
        <p role="status">{verdict(times)}</p>
        <button ref={buttonRef} type="button" className="chunky" onClick={poke} data-no-pet>
          {times === 0 ? "Touch the belly" : "Touch it again"}
        </button>
      </div>
      <div ref={trapRef} className="trap" aria-hidden="true">
        {LIMBS.map((limb) => (
          <div key={limb} className={`limb limb-${limb}`}>
            <div className="limb-fur">
              <Fur coat={armCoat} />
              <svg viewBox="0 0 160 60" className="limb-claws">
                {[29, 63, 98, 132].map((x) => (
                  // Left open at the root, where the fur covers it.
                  <path key={x} d={`M${x - 8} 4C${x - 9} 24 ${x - 4} 42 ${x + 4} 54 ${x + 9} 38 ${x + 10} 20 ${x + 8} 4`} />
                ))}
              </svg>
            </div>
          </div>
        ))}
        <svg className="victim" viewBox="0 0 30 42">
          <path d="M3 3V33L11 26 17 39 23 36 17 24H27Z" fill="#fff" stroke="#2b130c" strokeWidth="3" strokeLinejoin="round" />
        </svg>
      </div>
    </section>
  );
}
