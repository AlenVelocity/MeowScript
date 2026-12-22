"use client";

import { useEffect, useRef, useState } from "react";
import { Skull } from "./Skull";

export interface Section {
  id: string;
  title: string;
  parts: { id: string; title: string }[];
}

/** The table of contents. One vertebra a section; the one you are reading has slipped. */
export function Spine({ sections }: { sections: Section[] }) {
  const [current, setCurrent] = useState(sections[0]?.id ?? "");
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let frame = 0;
    const heads = sections.map((s) => document.getElementById(s.id));
    const measure = () => {
      frame = 0;
      const line = window.innerHeight * 0.3;
      let found = sections[0]?.id ?? "";
      heads.forEach((head, i) => {
        if (head && head.getBoundingClientRect().top <= line) found = sections[i].id;
      });
      const end = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
      setCurrent(end ? sections[sections.length - 1].id : found);
    };
    const scroll = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", scroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", scroll);
    };
  }, [sections]);

  // On a phone the spine lies on its side and scrolls; keep the current vertebra on screen.
  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="true"]')?.parentElement;
    if (!list || !item || list.scrollWidth <= list.clientWidth) return;
    list.scrollTo({ left: item.offsetLeft - list.clientWidth / 2 + item.offsetWidth / 2 });
  }, [current]);

  return (
    <nav className="spine" aria-label="On this page">
      <svg className="spine-skull" viewBox="-30 -24 260 224" aria-hidden="true">
        {/* Ears have no bones, so on film they are barely there. */}
        <path className="flesh" d="M-6 118C-14 60 0 20 6-22 34-10 58 2 74 12H126C142 2 166-10 194-22 200 20 214 60 206 118 196 176 150 200 100 200S4 176-6 118Z" />
        <Skull />
      </svg>
      <ol ref={listRef}>
        {sections.map((section) => {
          const here = section.id === current;
          return (
            <li key={section.id} data-here={here}>
              <a href={`#${section.id}`} aria-current={here ? "true" : undefined}>
                <svg viewBox="0 0 64 44" aria-hidden="true">
                  <path
                    className="bone"
                    d="M21 3C28 7 36 7 43 3 39 9 39 12 40 15 48 8 58 9 61 16 57 23 48 25 40 27 39 32 40 36 43 41 36 37 28 37 21 41 24 36 25 32 24 27 16 25 7 23 3 16 6 9 16 8 24 15 25 12 25 9 21 3Z"
                  />
                </svg>
                <span>{section.title}</span>
              </a>
              {section.parts.length > 0 && (
                <ol>
                  {section.parts.map((part) => (
                    <li key={part.id}>
                      <a href={`#${part.id}`}>{part.title}</a>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
      <svg className="spine-tail" viewBox="0 0 64 150" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => {
          const k = 1 - i * 0.12;
          return (
            <path
              key={i}
              className="bone"
              transform={`translate(${32 + Math.sin(i * 0.75) * 9} ${10 + i * 20 - i * i * 0.9}) rotate(${-Math.cos(i * 0.75) * 16}) scale(${k})`}
              d="M-9-8C-4-5 4-5 9-8 6-3 6 3 9 8 4 5-4 5-9 8-6 3-6-3-9-8Z"
            />
          );
        })}
      </svg>
    </nav>
  );
}
