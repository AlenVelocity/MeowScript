"use client";

import { usePlayground } from "@/lib/use-playground";
import { Code, Controls, Log, State } from "./Playground";

/** The playground, on a television that somebody left on the roof. What it prints also goes on the sign across the street. */
export function Television() {
  const play = usePlayground();
  return (
    <section aria-label="Playground" className="tv" data-tv>
      <div className="tv-glass">
        <div className="tv-code">
          <Code play={play} />
        </div>
        <Log play={play} idle="What it prints goes here, and on the sign." />
      </div>
      <div className="tv-panel">
        <State play={play} />
        <Controls play={play} />
      </div>
    </section>
  );
}
