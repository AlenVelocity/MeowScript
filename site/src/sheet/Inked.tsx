"use client";

import { useEffect, useRef } from "react";
import { inscribe, register } from "./engine";

interface Props {
  as?: "h1" | "h2" | "span" | "p";
  /** What it says to anyone reading the page. */
  children: string;
  /** What the lines say, if that is something else for the moment. */
  shown?: string;
  /** As large as its box allows, rather than at its own font size. */
  fit?: boolean;
  /** How many lines it may be broken over to get it bigger. */
  most?: number;
  stretch?: "normal" | "semi-condensed" | "condensed" | "extra-condensed" | "semi-expanded" | "expanded";
  id?: string;
  className?: string;
  boxRef?: React.RefObject<HTMLElement | null>;
}

/** Lettering written into the lines of the page. */
export function Inked({ as: Tag = "span", children, shown = children, fit = false, most = 1, stretch = "normal", id, className = "", boxRef }: Props) {
  const own = useRef<HTMLElement>(null);
  const first = useRef(shown);

  useEffect(() => {
    const element = own.current;
    if (!element) return;
    if (boxRef) boxRef.current = element;
    return register(element, first.current, most);
  }, [most, boxRef]);

  useEffect(() => {
    first.current = shown;
    if (own.current) inscribe(own.current, shown);
  }, [shown]);

  return (
    <Tag ref={own as React.RefObject<never>} id={id} data-stretch={stretch} data-fit={fit || undefined} className={`inked ${className}`}>
      <span>{children}</span>
    </Tag>
  );
}
