"use client";

import { useEffect, useRef, useState } from "react";
import { onFeed } from "@/lib/feed";
import { usePlayground } from "@/lib/use-playground";
import { Icon } from "./Icon";
import { Code, Log, RunKey, State } from "./Playground";
import { Programs } from "./Programs";

/** The playground in the docs. It is not there until something is handed to it. */
export function Dock() {
  const play = usePlayground();
  const [open, setOpen] = useState(false);
  const run = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLElement>(null);
  const from = useRef<Element | null>(null);
  const { put, start, tune } = play;

  useEffect(
    () =>
      onFeed((meal) => {
        put(meal.code);
        tune("");
        setOpen(true);
        start(meal.code);
        from.current = meal.from ?? null;
        requestAnimationFrame(() => {
          run.current?.focus({ preventScroll: true });
          // Whatever it was asked from stays in sight, above it.
          const under = (meal.from?.getBoundingClientRect().bottom ?? 0) - (root.current?.getBoundingClientRect().top ?? window.innerHeight) + 20;
          if (under > 0) window.scrollBy({ top: under });
        });
      }),
    [put, start, tune],
  );

  const close = () => {
    if (play.running) play.stop();
    setOpen(false);
    if (from.current instanceof HTMLElement) from.current.focus({ preventScroll: true });
  };

  return (
    <section ref={root} aria-label="Playground" className="dock" hidden={!open}>
      <span className="bank" aria-hidden>
        <i />
        <i />
        <i />
        <b />
      </span>
      <div className="dock-desk">
        <div className="dock-code">
          <Code play={play} />
        </div>
        <div className="dock-bar">
          <RunKey play={play} keyRef={run} className="key play-run" />
          <Programs play={play} />
          <State play={play} />
          <button type="button" className="dock-close" aria-label="Close the playground" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <Log play={play} />
      </div>
    </section>
  );
}
