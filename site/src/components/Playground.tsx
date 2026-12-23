"use client";

import { useEffect, useRef, type Ref } from "react";
import { tellSky } from "@/lib/sky";
import { programs, type Playground } from "@/lib/use-playground";
import { Editor } from "./Editor";
import { Icon } from "./Icon";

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

export function Controls({ play, runRef }: { play: Playground; runRef?: Ref<HTMLButtonElement> }) {
  return (
    <>
      <button
        ref={runRef}
        type="button"
        className="key play-run"
        data-running={play.running}
        disabled={play.failed}
        onClick={() => (play.running ? play.stop() : play.start(play.source))}
      >
        <Icon name={play.running ? "stop" : "play"} />
        {play.running ? "Stop" : "Run"}
      </button>
      <label className="play-pick">
        <span className="sr-only">Load a program</span>
        <select value={play.picked} onChange={(event) => play.pick(event.target.value)}>
          <option value="" disabled>
            Programs
          </option>
          <optgroup label="Good">
            {programs.good.map((p) => (
              <option key={p.id} value={p.id}>
                {p.file}
              </option>
            ))}
          </optgroup>
          <optgroup label="Bad">
            {programs.bad.map((p) => (
              <option key={p.id} value={p.id}>
                {p.file}
              </option>
            ))}
          </optgroup>
        </select>
        <Icon name="down" />
      </label>
      {/* Room for Share, once there is something to share with. */}
    </>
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

export function Log({ play, idle }: { play: Playground; idle: string }) {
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
  return (
    <div ref={ref} className="play-log" role="log" aria-label="Output" tabIndex={0}>
      {lines.length === 0 && <p>{play.running ? "Nothing yet." : play.done ? "It printed nothing." : idle}</p>}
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
