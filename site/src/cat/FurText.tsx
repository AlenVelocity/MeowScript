import { Fragment } from "react";

// Lettering dyed into the fur around it (see `lettering` in paint.ts). Each word gets its own box,
// so the paint follows wherever the text wraps.
export function FurText({ children, color = "" }: { children: string; color?: string }) {
  return children.split(" ").map((word, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span data-fur-word={color}>{word}</span>
    </Fragment>
  ));
}
