"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { programs, type Playground } from "@/lib/use-playground";
import { Icon } from "./Icon";

const kinds = [
  { name: "Good", from: 0, all: programs.good },
  { name: "Bad", from: programs.good.length, all: programs.bad },
];
const every = [...programs.good, ...programs.bad];

/** What else is on. On the television it fills the screen, and in the docs it opens above the button. */
export function Programs({ play }: { play: Playground }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", when: 0 });

  const show = () => {
    setAt(Math.max(0, play.channel - 1));
    setOpen(true);
  };
  const hide = (back = true) => {
    setOpen(false);
    if (back) button.current?.focus({ preventScroll: true });
  };
  const choose = (i: number) => {
    play.pick(every[i].id);
    hide();
  };

  useEffect(() => {
    if (!open) return;
    list.current?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);

  // Only the list scrolls to it, never the page.
  useEffect(() => {
    const box = list.current, row = box?.querySelector<HTMLElement>('[data-at="true"]');
    if (!open || !box || !row) return;
    const a = row.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top + 30) box.scrollTop += a.top - b.top - 30;
    else if (a.bottom > b.bottom - 8) box.scrollTop += a.bottom - b.bottom + 8;
  }, [open, at]);

  const onKey = (event: KeyboardEvent) => {
    const last = every.length - 1, to = { ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: last }[event.key];
    if (to !== undefined) setAt(to);
    else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      // To the same row of the other column.
      const [here, there] = at < kinds[1].from ? kinds : [kinds[1], kinds[0]];
      setAt(there.from + Math.min(there.all.length - 1, at - here.from));
    } else if (event.key === "Enter" || event.key === " ") choose(at);
    else if (event.key === "Escape") hide();
    else if (event.key === "Tab") return hide();
    else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const t = typed.current, now = performance.now();
      t.text = (now - t.when < 700 ? t.text : "") + event.key.toLowerCase();
      t.when = now;
      const from = t.text.length > 1 ? at : at + 1, found = every.findIndex((_, i) => every[(from + i) % every.length].file.toLowerCase().startsWith(t.text));
      if (found >= 0) setAt((from + found) % every.length);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div ref={root} className="programs" data-open={open}>
      <button
        ref={button}
        type="button"
        className="programs-now"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? hide() : show())}
        onKeyDown={(event) => {
          if (open || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
          event.preventDefault();
          show();
        }}
      >
        <span className="sr-only">Program: </span>
        {play.channel > 0 && <i>{play.channel}</i>}
        <b>{play.name}</b>
        <Icon name="down" />
      </button>
      {open && (
        <div ref={list} id={id} role="listbox" aria-label="Programs" tabIndex={-1} aria-activedescendant={`${id}-${at}`} className="programs-list" onKeyDown={onKey}>
          {kinds.map((kind) => (
            <div key={kind.name} role="group" aria-labelledby={`${id}-${kind.name}`} data-kind={kind.name}>
              <p id={`${id}-${kind.name}`} role="presentation">
                {kind.name}
              </p>
              {kind.all.map((program, n) => {
                const i = kind.from + n;
                return (
                  <div
                    key={program.id}
                    id={`${id}-${i}`}
                    role="option"
                    aria-selected={play.channel === i + 1}
                    data-at={at === i}
                    onPointerMove={() => setAt(i)}
                    onClick={() => choose(i)}
                  >
                    <i aria-hidden>{i + 1}</i>
                    {program.file.replace(/\.meow$/, "")}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
