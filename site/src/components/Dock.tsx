"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { examples } from "@/generated/examples";
import { badFood } from "@/lib/bad-food";
import { onFeed } from "@/lib/feed";
import { tellSky } from "@/lib/sky";
import { useMeowScript, type MeowEvent } from "@/lib/use-meowscript";
import { voice } from "@/lib/voice";
import { Altitude } from "./Altitude";
import { Editor } from "./Editor";
import { Icon } from "./Icon";

const FIRST = 'meow("Hello, world!");';
/** How often the big letters may change while a program is printing. */
const REWRITE_EVERY = 900;
const LONGEST = 46;

const shorten = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST).replace(/\s+\S*$/, "")}…` : text);

/** The playground. It stays at the foot of every page, and the sky says what it prints. */
export function Dock() {
  const path = usePathname();
  const [source, setSource] = useState(FIRST);
  const [open, setOpen] = useState(false);
  const [away, setAway] = useState(true);
  const [picked, setPicked] = useState("");
  const [queued, setQueued] = useState(false);
  const runRef = useRef<HTMLButtonElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const waiting = useRef<{ code: string; from?: Element | null } | null>(null);
  const typed = useRef(-9999);
  const asked = useRef(-9999);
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
        case "error": {
          setOpen(true);
          window.clearTimeout(said.current.timer);
          said.current.timer = 0;
          tellSky({ type: "error", cry: /^[^!]{2,20}!/.exec(event.message)?.[0] ?? "Hiss!" });
          voice.hiss();
          break;
        }
        case "stopped":
          window.clearTimeout(said.current.timer);
          said.current.timer = 0;
          tellSky({ type: "stopped" });
          break;
      }
    },
    [say],
  );

  const { status, lines, lastRunMillis, fatal, run, stop, clear } = useMeowScript(onEvent);
  const running = status === "running";

  const start = useCallback(
    (code: string, from?: Element | null) => {
      said.current.printed = 0;
      if (!run(code)) {
        // Still loading. It goes as soon as it can.
        waiting.current = { code, from };
        setQueued(true);
        return;
      }
      waiting.current = null;
      setQueued(false);
      tellSky({ type: "start", from });
    },
    [run],
  );

  useEffect(() => {
    if (status === "ready" && waiting.current) start(waiting.current.code, waiting.current.from);
  }, [status, start]);

  useEffect(
    () =>
      onFeed(({ code, from }) => {
        setSource(code.replace(/\n+$/, ""));
        setPicked("");
        setOpen(true);
        setAway(false);
        asked.current = performance.now();
        start(code, from);
        runRef.current?.focus({ preventScroll: true });
        // Whatever it was asked from stays in sight, above the playground.
        const place = from?.closest("[data-asks]");
        if (place)
          requestAnimationFrame(() => {
            const under = place.getBoundingClientRect().bottom - (rootRef.current?.getBoundingClientRect().top ?? window.innerHeight) + 12;
            if (under > 0) window.scrollBy({ top: Math.min(under, Math.max(0, place.getBoundingClientRect().top - 12)) });
          });
      }),
    [start],
  );

  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    // An error is read from its first line, everything else from the last.
    const last = log.lastElementChild;
    if (last?.classList.contains("diagnostic")) log.scrollTop += last.getBoundingClientRect().top - log.getBoundingClientRect().top - 8;
    else log.scrollTop = log.scrollHeight;
  }, [lines, open]);

  // The docs link to it from another page.
  useEffect(() => {
    if (window.location.hash !== "#playground") return;
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, [path]);

  // The sky makes room for it.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() => tellSky({ type: "cover", height: open ? root.offsetHeight + 16 : 0 }));
    observer.observe(root);
    return () => observer.disconnect();
  }, [open]);

  // Once the page has been scrolled on, it gets out of the way, unless somebody is typing in it.
  useEffect(() => {
    if (!open) return;
    let from = window.scrollY;
    const onScroll = () => {
      // It has only just been asked for something, and moved the page to show it.
      if (performance.now() - asked.current < 900) from = window.scrollY;
      if (Math.abs(window.scrollY - from) < window.innerHeight * 0.45) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".cm-editor")) {
        if (performance.now() - typed.current < 2000) return;
        document.activeElement.blur();
      }
      setOpen(false);
      setAway(true);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [open]);

  const edit = (code: string) => {
    typed.current = performance.now();
    if (code !== source) tellSky({ type: "edited" });
    setSource(code);
  };

  const pick = (id: string) => {
    const example = [...examples, ...badFood].find((e) => e.id === id);
    if (!example) return;
    if (running) stop();
    setPicked(id);
    clear();
    edit(example.source.replace(/\n+$/, ""));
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

  // On pages with something to read it keeps out of the way until it is wanted.
  const tucked = path !== "/" && away && !open;
  const lastLine = lines.at(-1);

  return (
    <section ref={rootRef} id="playground" aria-label="Playground" className="dock" data-open={open} data-tucked={tucked}>
      <span className="bank" aria-hidden>
        <i />
        <i />
        <i />
        <b />
      </span>
      {tucked ? (
        <button type="button" className="key dock-untuck" onClick={() => { setAway(false); setOpen(true); }}>
          <Icon name="play" /> Run something
        </button>
      ) : (
        <div className="dock-desk">
          <div className="dock-code" onFocus={() => setOpen(true)}>
            <Editor
              value={source}
              onChange={edit}
              onRun={() => (running ? stop() : start(source))}
              onCaret={(x, y) => tellSky({ type: "typing", x, y })}
              describedBy="editor-help"
            />
            <p id="editor-help" className="sr-only">
              Once you have typed something, Tab indents. Press Escape, then Tab, to leave the editor. Control or Command and Enter runs the program.
            </p>
          </div>
          <div className="dock-bar">
            <button
              ref={runRef}
              type="button"
              className="key dock-run"
              data-running={running}
              disabled={status === "failed"}
              onClick={() => (running ? stop() : start(source))}
            >
              <Icon name={running ? "stop" : "play"} />
              {running ? "Stop" : "Run"}
            </button>
            <div className="dock-more">
              <label className="dock-pick">
                <span className="sr-only">Load a program</span>
                <select value={picked} onChange={(event) => pick(event.target.value)}>
                  <option value="" disabled>
                    Programs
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
                <Icon name="down" />
              </label>
              {/* Room for Share, once there is something to share with. */}
            </div>
            <span className="dock-state" role="status">
              {!running && !queued && status !== "failed" && lastRunMillis !== null && <span className="sr-only">Done in </span>}
              {state}
            </span>
            <button
              type="button"
              className="dock-toggle"
              aria-expanded={open}
              aria-label={open ? "Make the playground smaller" : "Make the playground bigger"}
              onClick={() => {
                setOpen(!open);
                if (open) setAway(true);
              }}
            >
              <Icon name={open ? "down" : "up"} />
            </button>
          </div>
          <div ref={logRef} className="dock-log" role="log" aria-label="Output" tabIndex={0}>
            {!open && lastLine ? (
              <pre data-kind={lastLine.kind}>{lastLine.text.split("\n")[0] || " "}</pre>
            ) : (
              <>
                {lines.length === 0 && <p>{running ? "Nothing yet." : lastRunMillis !== null ? "It printed nothing." : "What it prints goes here, and in the sky."}</p>}
                {lines.map((line, i) =>
                  line.kind === "error" ? (
                    <Diagnostic key={i} text={line.text} />
                  ) : (
                    <pre key={i} data-kind={line.kind}>
                      {line.text || " "}
                    </pre>
                  ),
                )}
              </>
            )}
          </div>
        </div>
      )}
      {path === "/" && <Altitude />}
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
