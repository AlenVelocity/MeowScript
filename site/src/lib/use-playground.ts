"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { examples } from "@/generated/examples";
import { badFood } from "./bad-food";
import { first } from "./first";
import { tellSky } from "./sky";
import { useMeowScript, type MeowEvent } from "./use-meowscript";
import { voice } from "./voice";

/** How often the big letters may change while a program is printing. */
const REWRITE_EVERY = 900;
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
  const said = useRef({ timer: 0, at: 0, next: "", printed: 0 });

  /** If lines come too fast to read, only the latest is written. */
  const say = useCallback((text: string) => {
    const s = said.current;
    s.next = shorten(text);
    const write = () => {
      s.timer = 0;
      s.at = performance.now();
      tellSky({ type: "say", text: s.next });
    };
    if (s.timer) return;
    const wait = REWRITE_EVERY - (performance.now() - s.at);
    if (wait <= 0) write();
    else s.timer = window.setTimeout(write, wait);
  }, []);
  const hush = useCallback(() => {
    window.clearTimeout(said.current.timer);
    said.current.timer = 0;
  }, []);
  useEffect(() => hush, [hush]);

  const onEvent = useCallback(
    (event: MeowEvent) => {
      switch (event.type) {
        case "lines": {
          said.current.printed += event.lines.length;
          const last = event.lines.findLast((line) => line.trim() !== "");
          if (last) say(last.replace(/^Meow! (?=.)/, ""));
          if (event.lines.some((line) => line.startsWith("Meow!"))) voice.meow();
          break;
        }
        case "done":
          tellSky({ type: "done", quiet: said.current.printed === 0 });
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
    [say, hush],
  );

  const { status, lines, lastRunMillis, fatal, run, stop, clear } = useMeowScript(onEvent);
  const running = status === "running";
  const now = every.findIndex((p) => p.id === picked);

  const start = useCallback(
    (code: string) => {
      said.current.printed = 0;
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
    [run],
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
    if (code !== source) tellSky({ type: "edited" });
    kept = code;
    setSource(code);
  };
  const pick = (id: string) => {
    const program = every.find((p) => p.id === id);
    if (!program) return;
    if (running) stop();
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
