"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { examples } from "@/generated/examples";
import { badFood } from "./bad-food";
import { hear, type Heard } from "./ears";
import { first } from "./first";
import { tellSky } from "./sky";
import { useMeowScript, type MeowEvent } from "./use-meowscript";
import { voice } from "./voice";

/** How long each thing a program prints stays up before the next, and how many it can be behind. The rest is only on the television. */
const BEAT = 850;
const BEHIND = 6;
/** Long enough for a cat to look up. */
const NOTICE = 260;
const LONGEST = 46;
const shorten = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST).replace(/\s+\S*$/, "")}…` : text);

/** The last program, so that it is still there on the next page. */
let kept = first.source;
/** And which one it was, if it was one of these. */
let tuned: string = first.id;

export const programs = { good: [first, ...examples], bad: badFood };
const every = [...programs.good, ...programs.bad];

/** Everything the playground does, whatever it is built into. */
export function usePlayground() {
  const [source, setSource] = useState(kept);
  const [picked, setPicked] = useState(tuned);
  /** How often it was changed for another one. */
  const [turns, setTurns] = useState(0);
  const [queued, setQueued] = useState(false);
  const waiting = useRef<string | null>(null);
  /** What the sign and the cat still have to get through, one thing at a time. */
  const show = useRef<{ timer: number; free: number; queue: (Heard | { until: number })[]; printed: number }>({ timer: 0, free: 0, queue: [], printed: 0 });

  const go = useCallback(function go() {
    const s = show.current;
    if (s.timer) return;
    const head = s.queue[0];
    if (!head) return;
    // A nap starts as soon as whatever was said before it has been said. It doesn't take a turn.
    const wait = "until" in head ? 0 : s.free - performance.now();
    if (wait > 0) {
      s.timer = window.setTimeout(() => {
        s.timer = 0;
        go();
      }, wait);
      return;
    }
    s.queue.shift();
    if ("until" in head) tellSky({ type: "nap", until: head.until });
    else {
      s.free = performance.now() + BEAT;
      tellSky({ type: "say", ...head, text: shorten(head.text) });
      if (head.loud) voice.meow();
      else voice.purr();
    }
    go();
  }, []);
  const hush = useCallback(() => {
    const s = show.current;
    window.clearTimeout(s.timer);
    s.timer = s.free = 0;
    s.queue = [];
    voice.quiet();
  }, []);
  useEffect(() => hush, [hush]);

  const onEvent = useCallback(
    (event: MeowEvent) => {
      switch (event.type) {
        case "lines": {
          const s = show.current;
          s.printed += event.lines.length;
          s.queue = [...s.queue, ...event.lines.slice(-BEHIND * 4).filter((line) => line.trim() !== "").map(hear)].slice(-BEHIND);
          go();
          break;
        }
        case "nap":
          show.current.queue.push({ until: performance.now() + event.millis });
          go();
          break;
        case "done":
          tellSky({ type: "done", quiet: show.current.printed === 0 });
          break;
        case "error":
          hush();
          tellSky({ type: "error", cry: /^[^!]{2,20}!/.exec(event.message)?.[0] ?? "Hiss!" });
          voice.hiss();
          break;
        case "stopped":
          hush();
          tellSky({ type: "stopped" });
          break;
      }
    },
    [go, hush],
  );

  const { status, lines, lastRunMillis, fatal, run, stop, clear } = useMeowScript(onEvent);
  const running = status === "running";
  const now = every.findIndex((p) => p.id === picked);

  const start = useCallback(
    (code: string) => {
      hush();
      show.current.printed = 0;
      show.current.free = performance.now() + NOTICE;
      if (!run(code)) {
        // Still loading. It goes as soon as it can.
        waiting.current = code;
        setQueued(true);
        return;
      }
      waiting.current = null;
      setQueued(false);
      tellSky({ type: "start" });
    },
    [run, hush],
  );
  useEffect(() => {
    if (status === "ready" && waiting.current !== null) start(waiting.current);
  }, [status, start]);

  const put = useCallback((code: string) => {
    kept = code.replace(/\n+$/, "");
    setSource(kept);
  }, []);
  const tune = useCallback((id: string) => setPicked((tuned = id)), []);
  /** The next one, or the one before. After the last comes the first. */
  const turn = (by: number) => pick(every[now < 0 ? 0 : (now + by + every.length) % every.length].id);
  const edit = (code: string) => {
    if (code !== source) {
      if (!running) hush();
      tellSky({ type: "edited" });
    }
    kept = code;
    setSource(code);
  };
  const pick = (id: string) => {
    const program = every.find((p) => p.id === id);
    if (!program) return;
    if (running) stop();
    hush();
    tune(id);
    setTurns((n) => n + 1);
    clear();
    tellSky({ type: "edited" });
    put(program.source);
  };

  useEffect(() => {
    if (!running) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && stop();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [running, stop]);

  const state =
    status === "failed"
      ? `The interpreter did not load: ${fatal}`
      : running
        ? "Running"
        : queued
          ? "Loading the interpreter"
          : lastRunMillis !== null
            ? `${lastRunMillis} ms`
            : "";

  /** Which of them it is, counted from 1. Something from the docs isn't any of them. */
  const channel = now + 1;
  const name = now < 0 ? "from the docs" : every[now].file + (source === every[now].source.replace(/\n+$/, "") ? "" : "*");

  return { source, edit, put, channel, name, turns, pick, turn, tune, start, stop, running, failed: status === "failed", done: lastRunMillis !== null && !running && !queued, state, lines };
}

export type Playground = ReturnType<typeof usePlayground>;
