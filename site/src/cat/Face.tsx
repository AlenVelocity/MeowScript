"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HighlightedCode } from "@/components/HighlightedCode";
import type { Example } from "@/generated/examples";
import { badFood } from "@/lib/bad-food";
import { onFeed } from "@/lib/feed";
import { initialState, tokenizeLine } from "@/lib/meowscript-language";
import { takeHandedCode } from "@/lib/try-it";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { type MeowEvent, useMeowScript } from "@/lib/use-meowscript";
import { boxIn } from "./box";
import { Brain, type Mood } from "./brain";
import { SprayBottle } from "./SprayBottle";
import { faceCoat, leftEarCoat, rightEarCoat } from "./coats";
import { Eye } from "./Eye";
import "./face.css";
import { Fur } from "./Fur";
import { FurText } from "./FurText";
import { PawSlap } from "./PawSlap";
import { Stage } from "./stage";
import { Tongue } from "./Tongue";
import { voice } from "./voice";

const Editor = dynamic(() => import("@/components/Editor").then((m) => m.Editor), { ssr: false });

const FIRST_PROGRAM = "fizzbuzz";
/** Long enough to see it chew, short enough not to be in the way. */
const CHEW_MILLIS = 520;
const BOTTLE_AFTER = 350;
const STUCK_AFTER = 1600;
const DELIRIOUS_AFTER = 4500;

const FACES: [string, Mood][] = [
  ["Meowch!", "ouch"],
  ["Meow-sterious!", "puzzled"],
  ["Furbidden!", "forbidding"],
  ["Paws off!", "pawsOff"],
  ["Lost kitten!", "lost"],
  ["Scratched!", "scratched"],
  ["Hiss!", "hiss"],
];

/** The opening, in percent of the mouth's box. The upper lip dips in the middle, under the nose. */
const MOUTH =
  "M1 17C1 5 9 0 22 0 36 0 46 3 50 15 54 3 64 0 78 0 91 0 99 5 99 17L100 66C100 91 92 100 76 100H24C8 100 0 91 0 66Z";

const CRUMB_COLORS: Record<string, string> = {
  keyword: "#ffa64d",
  string: "#ffa3b4",
  number: "#dcef6a",
  atom: "#dcef6a",
};

function crumbsOf(code: string): { text: string; color: string }[] {
  const state = initialState();
  const letters = code
    .split("\n")
    .slice(0, 40)
    .flatMap((line) => tokenizeLine(line, state))
    .flatMap((token) => [...token.text.trim()].map((text) => ({ text, color: CRUMB_COLORS[token.kind] ?? "#fff0e2" })))
    .filter((letter) => letter.text !== " ");
  const want = 34;
  const step = Math.max(1, letters.length / want);
  return Array.from({ length: Math.min(want, letters.length) }, (_, i) => letters[Math.floor(i * step)]);
}

type Phase = "idle" | "chewing" | "telling";

export function Face({ examples }: { examples: Example[] }) {
  const still = useReducedMotion();
  const first = examples.find((e) => e.id === FIRST_PROGRAM) ?? examples[0];
  const [program, setProgram] = useState({ code: first.source, selected: first.id });
  const [phase, setPhase] = useState<Phase>("idle");
  const [bottle, setBottle] = useState(false);
  const [slap, setSlap] = useState(0);
  const [editorReady, setEditorReady] = useState(false);

  const rootRef = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const mouthRef = useRef<HTMLDivElement>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement>(null);
  const brainRef = useRef<Brain | null>(null);
  const stageRef = useRef<Stage | null>(null);
  const measureEditor = useRef<(() => void) | null>(null);
  const baseMood = useRef<Mood>("calm");
  const moodTimer = useRef(0);
  const petting = useRef({ energy: 0, at: 0 });
  const chew = useRef({
    animation: null as Animation | null,
    done: true,
    heard: false,
    /** Timers: the first bite, the tongue coming out, chewing noises, and everything about waiting. */
    bite: 0,
    tell: 0,
    crunch: 0,
    timers: [] as number[],
  });

  // A listing handed over by a "Try it" button in the docs. Storage only exists in the browser, so
  // it is read after the first render rather than during it.
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      if (!live) return;
      const handed = takeHandedCode();
      if (handed !== null) setProgram({ code: handed, selected: "" });
    });
    return () => {
      live = false;
    };
  }, []);

  /** Shows a mood for a while, then goes back to how the cat felt before. */
  const glimpse = useCallback((mood: Mood, millis: number) => {
    brainRef.current?.feel(mood);
    window.clearTimeout(moodTimer.current);
    moodTimer.current = window.setTimeout(() => brainRef.current?.feel(baseMood.current), millis);
  }, []);

  const settle = useCallback((mood: Mood) => {
    baseMood.current = mood;
    window.clearTimeout(moodTimer.current);
    brainRef.current?.feel(mood);
  }, []);

  const openMouth = useCallback(() => {
    const state = chew.current;
    if (!state.done || !state.heard) return;
    window.clearInterval(state.crunch);
    const mouth = mouthRef.current;
    if (!mouth || !state.animation) {
      if (!state.tell) setPhase("telling");
      return;
    }
    const from = getComputedStyle(mouth).transform;
    state.animation.cancel();
    state.animation = null;
    mouth.animate([{ transform: from }, { transform: "none" }], {
      duration: 320,
      easing: "cubic-bezier(0.3, 1.5, 0.5, 1)",
    }).onfinish = () => measureEditor.current?.();
    // The tongue waits until the mouth is open enough to let it out.
    state.tell = window.setTimeout(() => {
      state.tell = 0;
      setPhase("telling");
    }, 150);
  }, []);

  const stopWaiting = useCallback(() => {
    chew.current.timers.forEach((t) => window.clearTimeout(t));
    chew.current.timers = [];
    setBottle(false);
  }, []);

  const shouts = useRef({ left: 0, last: 0 });

  const onEvent = useCallback(
    (event: MeowEvent) => {
      const state = chew.current;
      const wasTelling = state.done && state.heard;
      state.heard = true;
      switch (event.type) {
        case "lines": {
          const meows = event.lines.filter((line) => line.startsWith("Meow!")).length;
          const now = performance.now();
          if (meows > 0 && now - shouts.current.last > 90) {
            shouts.current.last = now;
            const burst = Math.min(meows, 5, shouts.current.left);
            shouts.current.left -= burst;
            const delay = state.done ? 0 : CHEW_MILLIS;
            for (let i = 0; i < burst; i++) {
              window.setTimeout(() => {
                stageRef.current?.shout("Meow!");
                voice.meow(0.9 + i * 0.06);
              }, delay + i * 150);
            }
          }
          if (wasTelling && !baseMoodIsUpset(baseMood.current)) settle("watching");
          break;
        }
        case "done":
          stopWaiting();
          settle("content");
          window.setTimeout(() => brainRef.current?.blink(), 500);
          break;
        case "error": {
          stopWaiting();
          const mood = FACES.find(([word]) => event.message.startsWith(word))?.[1] ?? "hiss";
          window.setTimeout(
            () => {
              settle(mood);
              if (mood === "hiss" || mood === "scratched") {
                stageRef.current?.rattle(520);
                voice.hiss();
              } else if (mood === "pawsOff") {
                stageRef.current?.rattle(320);
                setSlap((n) => n + 1);
              } else if (mood === "lost") {
                voice.meow(0.7);
              } else if (mood === "ouch") {
                voice.crunch();
              }
            },
            state.done ? 0 : CHEW_MILLIS,
          );
          break;
        }
        case "stopped":
          stopWaiting();
          state.done = true;
          settle("grudge");
          glimpse("wet", 850);
          break;
      }
      openMouth();
    },
    [glimpse, openMouth, settle, stopWaiting],
  );

  const meow = useMeowScript(onEvent);
  const { run: runProgram, stop: stopProgram, clear: clearOutput } = meow;

  const eat = useCallback((code: string) => {
    if (!runProgram(code)) return;
    stopWaiting();
    shouts.current = { left: 9, last: 0 };
    const state = chew.current;
    state.heard = false;
    state.done = still;
    brainRef.current?.holdStraight(false);
    window.clearTimeout(state.tell);
    state.tell = 0;
    setPhase("chewing");
    settle("chewing");
    voice.crunch();
    if (!still) {
      stageRef.current?.crumbs(crumbsOf(code));
      state.animation?.cancel();
      state.animation =
        mouthRef.current?.animate(
          [
            { transform: "scale(1, 1)", easing: "cubic-bezier(0.5, 0, 0.9, 0.4)" },
            { transform: "scale(0.94, 0.045)", offset: 0.34, easing: "ease-out" },
            { transform: "scale(0.98, 0.3)", offset: 0.62, easing: "ease-in" },
            { transform: "scale(0.94, 0.045)" },
          ],
          { duration: 480, fill: "forwards" },
        ) ?? null;
      // A longer meal: keep chewing with the mouth mostly shut.
      window.clearTimeout(state.bite);
      state.bite = window.setTimeout(() => {
        state.done = true;
        if (!state.heard) {
          state.animation?.cancel();
          state.animation =
            mouthRef.current?.animate(
              [
                { transform: "scale(0.94, 0.045)", easing: "ease-out" },
                { transform: "scale(0.985, 0.24)", offset: 0.45, easing: "ease-in" },
                { transform: "scale(0.94, 0.045)" },
              ],
              { duration: 420, iterations: Infinity },
            ) ?? null;
          state.crunch = window.setInterval(() => voice.crunch(), 420);
        }
        openMouth();
      }, CHEW_MILLIS);
    }
    state.timers.push(
      window.setTimeout(() => setBottle(true), BOTTLE_AFTER),
      window.setTimeout(() => {
        const napping = /\bnap\s*\(/.test(code);
        settle(napping ? "asleep" : state.heard ? "watching" : "stuck");
      }, STUCK_AFTER),
      window.setTimeout(() => {
        if (!/\bnap\s*\(/.test(code)) settle("delirious");
      }, DELIRIOUS_AFTER),
    );
  }, [openMouth, runProgram, settle, still, stopWaiting]);

  const run = useCallback(() => eat(program.code), [eat, program.code]);

  // A stripe further down the page was picked: back up to the mouth with it.
  useEffect(
    () =>
      onFeed((code) => {
        setProgram({ code, selected: "" });
        rootRef.current?.scrollIntoView({ block: "start" });
        window.setTimeout(() => eat(code), still ? 0 : 550);
      }),
    [eat, still],
  );

  const spray = useCallback(() => {
    const root = rootRef.current;
    const nozzle = root?.querySelector<HTMLElement>("[data-nozzle]");
    const nose = root?.querySelector<HTMLElement>('[data-coat="nose"]');
    if (root && nozzle && nose) {
      const origin = root.getBoundingClientRect();
      const from = nozzle.getBoundingClientRect();
      const to = nose.getBoundingClientRect();
      stageRef.current?.spray(
        from.left - origin.left,
        from.top - origin.top,
        to.left + to.width / 2 - origin.left,
        to.top - origin.top,
      );
      stageRef.current?.rattle(380);
    }
    voice.spray();
    stopProgram();
  }, [stopProgram]);

  const clear = useCallback(() => {
    window.clearTimeout(chew.current.tell);
    chew.current.tell = 0;
    clearOutput();
    setPhase("idle");
    settle("calm");
  }, [clearOutput, settle]);

  const pick = (id: string) => {
    const example = [...examples, ...badFood].find((e) => e.id === id);
    if (!example) return;
    setProgram({ code: example.source, selected: id });
    clear();
    glimpse("watching", 1400);
  };

  // The face itself.
  useEffect(() => {
    const root = rootRef.current;
    const head = headRef.current;
    const canvas = stageCanvasRef.current;
    if (!root || !head || !canvas) return;
    const brain = new Brain(root, still);
    const stage = new Stage(canvas, still);
    brainRef.current = brain;
    stageRef.current = stage;
    brain.feel(baseMood.current);
    brain.onStraight = () => measureEditor.current?.();
    stage.onPluck = (index) => {
      voice.pluck(index);
      brain.flick(index < 4 ? 0 : 1);
    };

    const layout = () => {
      const mouth = root.querySelector<HTMLElement>('[data-coat="mouth"]');
      if (!mouth) return;
      const box = boxIn(root, mouth);
      // Beside the mouth where there is room, above its corners on a phone.
      const roomy = box.left > 90;
      const inset = roomy ? -10 : box.width * 0.13;
      const rise = roomy ? -box.height * 0.06 : box.height * 0.19;
      const spread = roomy ? Math.min(430, box.left * 1.25 + 40) : 118;
      stage.layout({
        left: [box.left + inset, box.top - rise],
        right: [box.right - inset, box.top - rise],
        mouth: [box.cx, box.top + box.height * 0.2],
        spread,
      });
    };
    void document.fonts.ready.then(layout);
    const resize = new ResizeObserver(layout);
    resize.observe(root);

    let calmer = 0;
    const move = (event: PointerEvent) => {
      brain.lookAt(event.clientX, event.clientY);
      const box = root.getBoundingClientRect();
      if (event.clientY < box.bottom) stage.move(event.clientX - box.left, event.clientY - box.top);
      window.clearTimeout(calmer);
      calmer = window.setTimeout(() => {
        brain.lookAhead();
        if (baseMood.current === "calm") brain.feel("bored");
      }, 14000);
      if (brain.mood === "bored") brain.feel(baseMood.current);
    };
    const leave = () => stage.leave();
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      window.clearTimeout(calmer);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      resize.disconnect();
      brain.destroy();
      stage.destroy();
      brainRef.current = null;
      stageRef.current = null;
    };
  }, [still]);

  useEffect(() => {
    const state = chew.current;
    return () => {
      state.timers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(state.bite);
      window.clearTimeout(state.tell);
      window.clearInterval(state.crunch);
      window.clearTimeout(moodTimer.current);
      voice.purr(false);
    };
  }, []);

  const onPet = useCallback(
    (distance: number) => {
      const pet = petting.current;
      const now = performance.now();
      pet.energy = Math.max(0, pet.energy - (now - pet.at) * 0.4) + distance;
      pet.at = now;
      if (pet.energy < 420 || brainRef.current?.mood === "chewing") return;
      voice.purr(true);
      glimpse("petted", 900);
      window.clearTimeout(purrTimer.current);
      purrTimer.current = window.setTimeout(() => voice.purr(false), 900);
    },
    [glimpse],
  );
  const purrTimer = useRef(0);

  const onCaret = useCallback(
    (x: number, y: number) => {
      brainRef.current?.lookAt(x, y);
      if (brainRef.current?.mood === "chewing") return;
      // Someone is fixing it, so the last result is forgiven. A program still going is not.
      if (chew.current.timers.length === 0) baseMood.current = "calm";
      glimpse("watching", 1600);
    },
    [glimpse],
  );

  const onEdit = useCallback((code: string) => setProgram((p) => ({ ...p, code })), []);

  // Escape reaches for the bottle, wherever the focus is.
  const running = meow.status === "running";
  useEffect(() => {
    if (!running) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") spray();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [running, spray]);

  const canRun = meow.status === "ready";
  const editor = useMemo(
    () => (
      <Editor
        value={program.code}
        onChange={onEdit}
        onRun={run}
        onCaret={onCaret}
        onReady={(measure) => {
          measureEditor.current = measure;
          setEditorReady(true);
        }}
        ariaLabel="MeowScript program"
        describedBy="leave-editor"
      />
    ),
    [program.code, onEdit, run, onCaret],
  );

  return (
    <section ref={rootRef} id="playground" aria-label="Playground" className="face">
      <div className="ear ear-left" data-ear="left">
        <Fur coat={leftEarCoat} />
      </div>
      <div className="ear ear-right" data-ear="right">
        <Fur coat={rightEarCoat} />
      </div>
      <div ref={headRef} className="head" data-head>
        <Fur coat={faceCoat} pettable onPet={onPet} />
        <div className="crown" data-coat="crown" />
        <h1 className="wordmark">
          <FurText>MeowScript</FurText>
        </h1>
        <p className="pitch">The purrfect programming language. Put a program in the cat, boop the nose, read the tongue.</p>
        <div className="eye-spot eye-spot-left" data-coat="eye-left">
          <Eye side="left" />
        </div>
        <div className="eye-spot eye-spot-right" data-coat="eye-right">
          <Eye side="right" />
        </div>

        <div className="mouth-spot" data-coat="mouth" data-no-pet>
          <div ref={mouthRef} className="mouth">
            <svg className="mouth-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <clipPath id="mouth-opening" clipPathUnits="objectBoundingBox">
                  <path transform="scale(0.01)" d={MOUTH} />
                </clipPath>
              </defs>
              <path d={MOUTH} fill="#2a0a12" />
              <path d="M22 98C24 84 76 84 78 98Z" fill="#5a1626" opacity="0.7" />
            </svg>
            <div className="fangs" aria-hidden="true">
              <div className="fangs-clip">
                {["ul", "ur", "ll", "lr"].map((corner) => (
                  <svg key={corner} className={`fang fang-${corner}`} viewBox="0 0 50 100">
                    <path d="M3-6C2 38 11 73 25 97 39 73 48 38 47-6" />
                  </svg>
                ))}
              </div>
              <svg className="mouth-shape" viewBox="0 0 100 100" preserveAspectRatio="none">
                <path d={MOUTH} fill="none" stroke="#2b130c" strokeWidth="7" vectorEffect="non-scaling-stroke" />
              </svg>
            </div>
            <div className="mouth-bar">
              <div className="mouth-side">
                <select
                  aria-label="Example program"
                  value={program.selected}
                  onChange={(e) => pick(e.target.value)}
                  className="mouth-select"
                >
                  {program.selected === "" && <option value="">something new</option>}
                  <optgroup label="Cat food">
                    {examples.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.file}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Not cat food">
                    {badFood.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.file}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
              {/* What you can do with a program goes here. A Share button fits before Clear. */}
              <div className="mouth-side">
                <p id="leave-editor" className="mouth-hint">
                  Esc, then Tab, to get out
                </p>
                <button type="button" className="mouth-button" onClick={clear} disabled={phase !== "telling" || running}>
                  Clear
                </button>
              </div>
            </div>
            <div
              className="mouth-code"
              // A finger is already on the line it wants, so there is no time for a graceful move.
              onPointerEnter={(e) => brainRef.current?.holdStraight(true, e.pointerType === "touch")}
              onFocus={() => brainRef.current?.holdStraight(true)}
            >
              {!editorReady && (
                <pre className="mouth-preview" aria-hidden="true">
                  <HighlightedCode code={program.code} />
                </pre>
              )}
              {editor}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="nose"
          data-coat="nose"
          data-no-pet
          onClick={run}
          disabled={!canRun}
          aria-keyshortcuts="Control+Enter Meta+Enter"
        >
          <svg viewBox="0 0 162 100" aria-hidden="true">
            <path
              d="M81 97C60 97 9 58 6 32 4 12 30 4 81 4S158 12 156 32C153 58 102 97 81 97Z"
              fill="#f58ea2"
              stroke="#2b130c"
              strokeWidth="6"
            />
            <path d="M26 24C40 13 62 12 76 13" fill="none" stroke="#ffd9e0" strokeWidth="7" strokeLinecap="round" />
            <path d="M40 60C50 58 57 64 60 74M122 60C112 58 105 64 102 74" fill="none" stroke="#2b130c" strokeWidth="7" strokeLinecap="round" />
          </svg>
          <span>{meow.status === "loading" ? "Waking" : meow.status === "failed" ? "Broken" : running ? "Nom" : "Run"}</span>
        </button>

        <Tongue
          chewing={phase === "chewing"}
          out={phase === "telling" || meow.fatal !== null}
          lines={meow.lines}
          running={running}
          millis={meow.lastRunMillis}
          fatal={meow.fatal}
        />
      </div>
      <canvas ref={stageCanvasRef} className="stage" aria-hidden="true" />
      <SprayBottle ready={bottle && running} onSpray={spray} />
      <PawSlap times={slap} still={still} />
    </section>
  );
}

function baseMoodIsUpset(mood: Mood): boolean {
  return mood === "delirious" || mood === "stuck" || mood === "asleep";
}
