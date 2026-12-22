"use client";

import { useEffect, useState } from "react";
import type { Section } from "@/lib/docs-outline";

/** The sections, with the one being read marked. */
export function Contents({ sections }: { sections: Section[] }) {
  const [current, setCurrent] = useState(sections[0]?.id);

  useEffect(() => {
    const headings = sections.map((s) => document.getElementById(s.id)).filter((h) => h !== null);
    let frame = 0;
    const read = () => {
      frame = 0;
      // Below where a heading comes to rest after following a link to it.
      const line = Math.max(window.innerHeight * 0.3, 250);
      const passed = headings.filter((h) => h.getBoundingClientRect().top < line);
      setCurrent((passed.at(-1) ?? headings[0])?.id);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [sections]);

  return (
    <nav className="toc" aria-label="Contents" data-clear="14">
      <ul>
        {sections.map((section) => (
          <li key={section.id}>
            <a href={`#${section.id}`} aria-current={section.id === current ? "true" : undefined}>
              {section.title}
            </a>
            {/* The last section is most of the page, so it gets its own contents once you are in it. */}
            {section === sections.at(-1) && section.id === current && (
              <ul className="toc-parts">
                {section.parts.map((part) => (
                  <li key={part.id}>
                    <a href={`#${part.id}`}>{part.title}</a>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
