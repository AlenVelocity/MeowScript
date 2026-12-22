"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Example } from "@/generated/examples";
import { badFood } from "@/lib/bad-food";
import { onFeed } from "@/lib/feed";
import { takeHandedCode } from "@/lib/try-it";
import { useMeowScript, type MeowEvent } from "@/lib/use-meowscript";
import { voice } from "@/lib/voice";
import { theSheet } from "@/sheet/engine";
import { Inked } from "@/sheet/Inked";
import { Editor } from "./Editor";

const NAME = "MeowScript";
const FIRST = 'scratch lives = 9;\n\nmeow("I have", lives, "lives");\n';
/** How often the big lettering may change while a program is printing. */
const REWRITE_EVERY = 650;
const LONGEST = 64;

const shorten = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST - 1).trimEnd()}…` : text);

export function Playground({ examples }: { examples: Example[] }) {
  const [source, setSource] = useState(FIRST);
  const [picked, setPicked] = useState("");
  const [shown, setShown] = useState(NAME);
  const wordRef = useRef<HTMLElement>(null);
  const runRef = useRef<HTMLButtonElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const waiting = useRef<string | null>(null);
  const [queued, setQueued] = useState(false);
  const said = useRef({ timer: 0, at: 0, next: "" });

  /** Writes a line over the name of the language. If they come too fast, only the latest is written. */
  const say = useCallback((text: string) => {
    const s = said.current;
    s.next = shorten(text);
    const write = () => {
      s.timer = 0;
      s.at = performance.now();
      setShown(s.next);
    };
    if (s.timer) return;
    const wait = REWRITE_EVERY - (performance.now() - s.at);
    if (wait <= 0) write();
    else s.timer = window.setTimeout(write, wait);
  }, []);

  const loops = useRef(0);
  const settle = useCallback(() => {
    window.clearTimeout(loops.current);
    theSheet()?.calm();
  }, []);

  const onEvent = useCallback(
    (event: MeowEvent) => {
      const sheet = theSheet();
      const from = runRef.current?.getBoundingClientRect();
      switch (event.type) {
        case "lines": {
          const last = event.lines.findLast((line) => line.trim() !== "");
          // The announcement gets a line to itself.
          if (last) say(last.replace(/^Meow! (?=.)/, "Meow!\n"));
          if (from) sheet?.ripple(from.left + from.width / 2, from.top + window.scrollY, 0.8);
          if (event.lines.some((line) => line.startsWith("Meow!"))) voice.meow();
          else sheet?.purr();
          break;
        }
        case "done":
          settle();
          break;
        case "error": {
          settle();
          const cry = /^[^!]{2,20}!/.exec(event.message)?.[0] ?? "Hiss!";
          say(cry);
          voice.hiss();
          if (wordRef.current) sheet?.scratch(wordRef.current, cry);
          break;
        }
        case "stopped":
          settle();
          say(NAME);
          break;
      }
    },
    [say, settle],
  );

  const { status, lines, lastRunMillis, fatal, run, stop, clear } = useMeowScript(onEvent);
  const running = status === "running";

  const start = useCallback(
    (code: string) => {
      theSheet()?.calm();
      if (!run(code)) {
        // Still loading. It goes as soon as it can.
        waiting.current = code;
        setQueued(true);
        return;
      }
      waiting.current = null;
      setQueued(false);
      // Anything still going after this is worth getting up for.
      loops.current = window.setTimeout(() => theSheet()?.runLaps(), 700);
    },
    [run],
  );

  useEffect(() => {
    if (status === "ready" && waiting.current !== null) start(waiting.current);
  }, [status, start]);

  const open = useCallback(
    (code: string) => {
      setSource(code);
      setPicked("");
      rootRef.current?.scrollIntoView({ block: "start" });
      // Whatever was pressed is now a long way down the page.
      runRef.current?.focus({ preventScroll: true });
      start(code);
    },
    [start],
  );
  useEffect(() => onFeed(open), [open]);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      const code = live ? takeHandedCode() : null;
      if (code !== null) open(code);
    });
    return () => {
      live = false;
    };
    // Once, on arrival from the docs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    // An error is read from its first line, everything else from the last.
    const last = log.lastElementChild;
    if (last?.classList.contains("diagnostic")) log.scrollTop += last.getBoundingClientRect().top - log.getBoundingClientRect().top - 8;
    else log.scrollTop = log.scrollHeight;
  }, [lines]);

  const edit = (code: string) => {
    setSource(code);
    if (shown !== NAME && !running && code !== source) {
      say(NAME);
      theSheet()?.calm();
    }
  };

  const pick = (id: string) => {
    const example = [...examples, ...badFood].find((e) => e.id === id);
    if (!example) return;
    if (running) stop();
    setPicked(id);
    clear();
    edit(example.source);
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
            ? `Done in ${lastRunMillis} ms`
            : "";

  return (
    <section id="playground" ref={rootRef} aria-label="Playground" className="playground">
      <Inked as="h1" fit className="wordmark" shown={shown} most={3} boxRef={wordRef}>
        {NAME}
      </Inked>
      <p className="tagline" data-clear="12">
        A programming language for cats. It runs right here. There is one under this page.
      </p>

      <div className="desk" data-clear="22">
        <div className="desk-code">
          <Editor
            value={source}
            onChange={edit}
            onRun={() => (running ? stop() : start(source))}
            onCaret={(x, y) => theSheet()?.typing(x, y)}
            describedBy="editor-help"
          />
          <p id="editor-help" className="sr-only">
            Tab indents. Press Escape, then Tab, to leave the editor. Control or Command and Enter runs the program.
          </p>
        </div>
        <div className="desk-bar">
          <button
            ref={runRef}
            type="button"
            className="button"
            data-running={running}
            disabled={status === "failed"}
            onClick={() => (running ? stop() : start(source))}
          >
            {running ? "Stop" : "Run"}
          </button>
          <label>
            <span className="sr-only">Load a program</span>
            <select value={picked} onChange={(event) => pick(event.target.value)}>
              <option value="" disabled>
                Load a program
              </option>
              <optgroup label="Good">
                {examples.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.file}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Bad">
                {badFood.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.file}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          {/* Room for Share, once there is something to share with. */}
          <span className="desk-state" role="status">
            {state}
          </span>
        </div>
        <div ref={logRef} className="desk-log" role="log" aria-label="Output" tabIndex={0}>
          {lines.length === 0 && <p className="desk-empty">{running ? "Nothing yet." : lastRunMillis !== null ? "It printed nothing." : "What it prints turns up here."}</p>}
          {lines.map((line, i) =>
            line.kind === "error" ? (
              <Diagnostic key={i} text={line.text} />
            ) : (
              <pre key={i} data-kind={line.kind}>
                {line.text || " "}
              </pre>
            ),
          )}
        </div>
      </div>
      <i className="spot home-spot" data-spot="sit" data-right />
      <i className="spot home-spot-small" data-spot="loaf" data-right />
    </section>
  );
}

/** What went wrong, and below it the line it went wrong on. */
function Diagnostic({ text }: { text: string }) {
  const [message, ...where] = text.split("\n");
  return (
    <div className="diagnostic">
      <pre>{message}</pre>
      {where.length > 0 && <pre>{where.join("\n")}</pre>}
    </div>
  );
}
