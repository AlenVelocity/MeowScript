"use client";

import { useEffect, useRef, type Ref } from "react";
import { tellSky } from "@/lib/sky";
import type { Playground } from "@/lib/use-playground";
import { Editor } from "./Editor";

// The parts of a playground. The television on the roof and the one in the docs are both made of these.

export function Code({ play }: { play: Playground }) {
  return (
    <>
      <Editor
        value={play.source}
        onChange={play.edit}
        onRun={() => (play.running ? play.stop() : play.start(play.source))}
        onCaret={(x, y) => tellSky({ type: "typing", x, y })}
        describedBy="editor-help"
      />
      <p id="editor-help" className="sr-only">
        Once you have typed something, Tab indents. Press Escape, then Tab, to leave the editor. Control or Command and Enter runs the program.
      </p>
    </>
  );
}

export function RunKey({ play, keyRef, className }: { play: Playground; keyRef?: Ref<HTMLButtonElement>; className: string }) {
  return (
    <button
      ref={keyRef}
      type="button"
      className={className}
      data-key="run"
      data-running={play.running}
      disabled={play.failed}
      onClick={() => (play.running ? play.stop() : play.start(play.source))}
    >
      {play.running ? "Stop" : "Run"}
    </button>
  );
}

export function State({ play }: { play: Playground }) {
  return (
    <span className="play-state" role="status">
      {play.done && <span className="sr-only">Done in </span>}
      {play.state}
    </span>
  );
}

/** What it printed. Until there is something, there is nothing here at all. */
export function Log({ play }: { play: Playground }) {
  const ref = useRef<HTMLDivElement>(null);
  const { lines } = play;
  useEffect(() => {
    const log = ref.current;
    if (!log) return;
    // An error is read from its first line, everything else from the last.
    const last = log.lastElementChild;
    if (last?.classList.contains("diagnostic")) log.scrollTop += last.getBoundingClientRect().top - log.getBoundingClientRect().top - 4;
    else log.scrollTop = log.scrollHeight;
  }, [lines]);
  const empty = lines.length === 0 && !play.running && !play.done;
  return (
    <div ref={ref} className="play-log" role="log" aria-label="Output" data-empty={empty || undefined} tabIndex={empty ? -1 : 0}>
      {lines.length === 0 && !empty && <p>{play.running ? "Nothing yet." : "It printed nothing."}</p>}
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
