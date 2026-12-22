"use client";

import { useEffect, useRef } from "react";
import { Brain } from "@/cat/brain";
import { Features } from "@/cat/Features";
import { Fur } from "@/cat/Fur";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { patientCoat } from "./patient-coat";
import { along, BACK, FORELEG, HEAD, heading, HIND_LEG, type Point, TAIL, VIEW } from "./skeleton";
import { Skull } from "./Skull";

const n = (value: number) => value.toFixed(1);

function Bone({ from, to, width = 13 }: { from: Point; to: Point; width?: number }) {
  return (
    <g className="limb-bone">
      <line x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} strokeWidth={width} />
      <circle cx={from[0]} cy={from[1]} r={width * 0.85} />
      <circle cx={to[0]} cy={to[1]} r={width * 0.85} />
    </g>
  );
}

function Toes({ at }: { at: Point }) {
  return (
    <g className="limb-bone">
      {[-12, -4, 4, 12].map((d) => (
        <line key={d} x1={at[0]} y1={at[1] - 2 + d * 0.3} x2={at[0] - 30 + Math.abs(d) * 0.6} y2={at[1] + d * 0.72} strokeWidth="5" />
      ))}
    </g>
  );
}

function Vertebrae({ curve, count, size }: { curve: typeof BACK; count: number; size: (t: number) => number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const t = (i + 0.5) / count;
        const [x, y] = along(curve, t);
        const k = size(t);
        return (
          <path
            key={i}
            className="bone"
            transform={`translate(${n(x)} ${n(y)}) rotate(${n(heading(curve, t))}) scale(${k.toFixed(2)})`}
            d="M-10-8C-4-5 4-5 10-8V8C4 5-4 5-10 8ZM-4-7L-9-26-1-26 5-7Z"
          />
        );
      })}
    </>
  );
}

/** Everything found in the stomach. */
function Meal() {
  return (
    <g className="metal">
      {/* A semicolon. */}
      <circle cx="624" cy="222" r="11" />
      <path d="M636 250a12 12 0 1 0-13 12c0 7-4 12-10 16l6 7c11-7 17-19 17-35Z" />
      {/* A key. */}
      <path d="M560 262a17 17 0 1 0 15 25l44 14 4 11 9-2-2-9 8-2-1-8-57-18a17 17 0 0 0-20-11Zm-4 11a7 7 0 1 1-.1 0Z" fillRule="evenodd" />
      {/* A mouse pointer, from the belly on the home page. */}
      <path d="M664 214v44l11-10 8 18 8-4-8-17h15Z" />
      {/* A fish. */}
      <path d="M676 300c12-17 34-17 48 0l14-11v26l-14-11c-14 15-36 15-48-4Z" />
      <path className="bone-line" d="M690 300h34M700 293v14M708 292v16M716 294v12" />
    </g>
  );
}

/**
 * The cat on the X-ray table. A plate slides over it, following the pointer, and shows what is
 * inside. The plate and what it shows move by opposite transforms, so nothing is redrawn.
 */
export function Patient() {
  const still = useReducedMotion();
  const tableRef = useRef<HTMLDivElement>(null);
  const catRef = useRef<HTMLDivElement>(null);
  const plateRef = useRef<HTMLDivElement>(null);
  const insideRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const table = tableRef.current;
    const cat = catRef.current;
    const plate = plateRef.current;
    const inside = insideRef.current;
    if (!table || !cat || !plate || !inside) return;
    const brain = new Brain(cat, still);
    brain.feel("grudge");

    // Over the stomach; on a phone, as much of it as fits next to the head.
    let center = window.innerWidth < 760 ? 0.47 : 0.54;
    let frame = 0;
    const put = () => {
      frame = 0;
      const left = center * cat.clientWidth - plate.clientWidth / 2;
      plate.style.transform = `translateX(${left}px)`;
      inside.style.transform = `translateX(${-left}px)`;
    };
    const move = (event: PointerEvent) => {
      sweeps.forEach((sweep) => sweep.cancel());
      const box = cat.getBoundingClientRect();
      const half = plate.clientWidth / 2 / box.width;
      center = Math.min(1 - half * 0.4, Math.max(half * 0.7, (event.clientX - box.left) / box.width));
      brain.lookAt(event.clientX, event.clientY);
      brain.feel(center < 0.34 ? "ouch" : "watching");
      if (frame === 0) frame = requestAnimationFrame(put);
    };
    const leave = () => brain.feel("grudge");
    put();

    // One pass on arrival, so it is clear what the plate does.
    const sweeps: Animation[] = [];
    if (!still) {
      const to = center * cat.clientWidth - plate.clientWidth / 2;
      const from = cat.clientWidth * 0.98;
      const timing = { duration: 1300, easing: "cubic-bezier(0.5, 0, 0.2, 1)" };
      sweeps.push(
        plate.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], timing),
        inside.animate([{ transform: `translateX(${-from}px)` }, { transform: `translateX(${-to}px)` }], timing),
      );
    }

    const resize = new ResizeObserver(put);
    resize.observe(cat);
    table.addEventListener("pointermove", move);
    table.addEventListener("pointerdown", move);
    table.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      sweeps.forEach((sweep) => sweep.cancel());
      resize.disconnect();
      table.removeEventListener("pointermove", move);
      table.removeEventListener("pointerdown", move);
      table.removeEventListener("pointerleave", leave);
      brain.destroy();
    };
  }, [still]);

  return (
    <div ref={tableRef} className="exam-table" aria-hidden="true">
      <div ref={catRef} className="patient">
        <Fur coat={patientCoat} />
        <Features head={HEAD} width={VIEW.width} height={VIEW.height} />
        <div ref={plateRef} className="plate">
          <div ref={insideRef} className="plate-inside">
            <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}>
              <path
                className="flesh"
                d="M262 212C280 120 420 62 580 62 780 62 930 110 938 236 942 300 924 350 880 352H340C280 340 252 270 262 212Z"
              />
              <ellipse className="flesh" cx={HEAD.x} cy={HEAD.y} rx={HEAD.r * 1.08} ry={HEAD.r * 0.92} />
              <path className="flesh" d={`M${HEAD.x - 22} 84L${HEAD.x - 74} 18 ${HEAD.x - 90} 126ZM${HEAD.x + 22} 84L${HEAD.x + 74} 18 ${HEAD.x + 90} 126Z`} />
              <ellipse className="stomach" cx="650" cy="262" rx="118" ry="64" />
              <Meal />
              {/* Ribs. */}
              <g className="rib">
                {Array.from({ length: 11 }, (_, i) => {
                  const [x, y] = along(BACK, 0.2 + i * 0.038);
                  const drop = 150 - Math.abs(i - 4) * 7;
                  return <path key={i} d={`M${n(x)} ${n(y + 6)}c${n(30)} ${n(drop * 0.3)} ${n(22)} ${n(drop * 0.8)} ${n(-26)} ${n(drop)}`} />;
                })}
              </g>
              <Vertebrae curve={BACK} count={25} size={(t) => 1 + Math.sin(t * Math.PI) * 0.16} />
              <Vertebrae curve={TAIL[0]} count={11} size={(t) => 0.86 - t * 0.2} />
              <Vertebrae curve={TAIL[1]} count={14} size={(t) => 0.64 - t * 0.34} />
              {/* The shoulder blade and the hip. */}
              <path className="bone" d="M396 118C420 126 424 160 398 184 380 168 376 134 396 118Z" />
              <path className="bone" d="M786 140C816 128 858 160 852 196 846 222 812 220 808 198 804 180 776 164 786 140Z" />
              <Bone from={FORELEG[0]} to={FORELEG[1]} />
              <Bone from={FORELEG[1]} to={FORELEG[2]} width={11} />
              <Bone from={[322, 322]} to={[232, 334]} width={11} />
              <Toes at={[222, 334]} />
              <Bone from={HIND_LEG[0]} to={HIND_LEG[1]} width={14} />
              <Bone from={HIND_LEG[1]} to={HIND_LEG[2]} width={11} />
              <Bone from={[816, 334]} to={[732, 337]} width={10} />
              <Toes at={[722, 337]} />
              <g transform={`translate(${HEAD.x - 74} ${HEAD.y - 76}) scale(0.74)`}>
                <Skull />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
