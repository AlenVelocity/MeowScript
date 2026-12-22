"use client";

import { useLayoutEffect, useRef } from "react";
import type { OutputLine } from "@/lib/use-meowscript";

interface Props {
  chewing: boolean;
  out: boolean;
  lines: OutputLine[];
  running: boolean;
  millis: number | null;
  fatal: string | null;
}

const SHAPE = "M5-4C5 24 1 44 1 64 1 88 22 100 50 100S99 88 99 64C99 44 95 24 95-4Z";

const MEOW = "Meow!";
/** The rounded tip, which text would spill out of. */
const TIP = 58;
const TOP = 26;

function ErrorText({ text }: { text: string }) {
  const [, exclamation = "", rest = text] = /^(.+?!) ?([\s\S]*)$/.exec(text) ?? [];
  const [message, ...where] = rest.split("\n");
  return (
    <pre className="tongue-error">
      <strong>{exclamation}</strong>
      <span>{message}</span>
      {where.length > 0 && `\n${where.join("\n")}`}
    </pre>
  );
}

function Line({ line }: { line: OutputLine }) {
  if (line.kind === "error") return <ErrorText text={line.text} />;
  if (line.kind === "note") return <div className="tongue-note">{line.text}</div>;
  if (line.text === MEOW || line.text.startsWith(`${MEOW} `)) {
    return (
      <div className="tongue-line">
        <span className="tongue-meow">{MEOW}</span>
        {line.text.slice(MEOW.length)}
      </div>
    );
  }
  return <div className="tongue-line">{line.text || " "}</div>;
}

/** The output. More of it makes a longer tongue, until the tongue is as long as it goes. */
export function Tongue({ chewing, out, lines, running, millis, fatal }: Props) {
  const spotRef = useRef<HTMLDivElement>(null);
  const tongueRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const spot = spotRef.current;
    const tongue = tongueRef.current;
    const text = textRef.current;
    const content = contentRef.current;
    if (!spot || !tongue || !text || !content) return;
    if (!out) {
      tongue.style.transform = chewing ? "translateY(-100%)" : "";
      return;
    }
    const full = spot.offsetHeight;
    const reach = Math.min(full, Math.max(150, content.offsetHeight + TOP + TIP));
    tongue.style.transform = `translateY(${reach - full}px)`;
    text.style.height = `${reach - TOP - TIP}px`;
    text.scrollTop = running ? text.scrollHeight : 0;
  }, [chewing, out, lines, running, millis, fatal]);

  const failed = lines.at(-1)?.kind === "error";
  const stopped = lines.at(-1)?.kind === "note";

  return (
    <div ref={spotRef} className="tongue-spot" data-out={out} data-chewing={chewing} data-no-pet>
      <div ref={tongueRef} className="tongue">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="tongue-round" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#d9607a" />
              <stop offset="0.16" stopColor="#f58ea2" />
              <stop offset="0.38" stopColor="#f9a3b4" />
              <stop offset="0.5" stopColor="#ec8096" />
              <stop offset="0.62" stopColor="#f9a3b4" />
              <stop offset="0.84" stopColor="#f58ea2" />
              <stop offset="1" stopColor="#d9607a" />
            </linearGradient>
            <pattern id="tongue-buds" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="scale(0.16 0.36)">
              <circle cx="3" cy="3" r="1.4" fill="#ffd9e0" opacity="0.6" />
              <circle cx="9" cy="9" r="1.1" fill="#ffd9e0" opacity="0.45" />
            </pattern>
          </defs>
          <path d={SHAPE} fill="url(#tongue-round)" />
          <path d={SHAPE} fill="url(#tongue-buds)" />
          <path d={SHAPE} fill="none" stroke="#2b130c" strokeWidth="6" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <div className="tongue-shade" />
      <div ref={textRef} className="tongue-text" tabIndex={out ? 0 : -1} role="log" aria-label="Program output">
        <div ref={contentRef}>
          {fatal ? (
            <p className="tongue-note">
              The interpreter did not start: {fatal} Try a hard refresh. If it keeps happening,{" "}
              <a className="underline" href="https://github.com/AlenVelocity/MeowScript/issues">
                open an issue
              </a>
              .
            </p>
          ) : (
            <>
              {lines.map((line, i) => (
                <Line key={i} line={line} />
              ))}
              {!running && !failed && !stopped && millis !== null && (
                <div className="tongue-note">
                  {lines.length === 0 && "It printed nothing. "}Digested in {millis < 1 ? "under a millisecond" : `${millis} ms`}.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
