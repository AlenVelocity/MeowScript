"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

/** How high the page starts, in metres. */
const TOP = 9400;
const written = (metres: number) => `${(Math.round(metres / 10) * 10).toLocaleString("en")} m`;

/** How far there is to go, and a way to get there sooner. */
export function Altitude() {
  const text = useRef<HTMLSpanElement>(null);
  const [landed, setLanded] = useState(false);

  useEffect(() => {
    const update = () => {
      const roof = document.querySelector("[data-ground]");
      if (!roof || !text.current) return;
      const left = Math.max(0, roof.getBoundingClientRect().top) / (roof.getBoundingClientRect().top + window.scrollY);
      text.current.textContent = written(left * TOP);
      setLanded(left === 0);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const fall = () => {
    if (landed) return window.scrollTo({ top: 0 });
    const stops = [...document.querySelectorAll<HTMLElement>("[data-stop]")];
    const next = stops.find((stop) => stop.getBoundingClientRect().top > window.innerHeight * 0.5);
    if (next) next.scrollIntoView({ block: next.dataset.stop === "end" ? "end" : "center" });
  };

  return (
    <button type="button" className="altitude" onClick={fall}>
      <Icon name={landed ? "up" : "down"} />
      <span ref={text}>{written(TOP)}</span>
      <span className="sr-only">{landed ? "up. Go back to the top" : "up. Fall to the next part"}</span>
    </button>
  );
}
