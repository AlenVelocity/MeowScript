import { initialState, tokenizeLine } from "@/lib/meowscript-language";

export function HighlightedCode({ code }: { code: string }) {
  const state = initialState();
  return (
    <code>
      {code.split("\n").map((line, i) => (
        <span key={i} className="block">
          {tokenizeLine(line, state).map((tok, j) => (
            <span key={j} className={tok.kind === "text" ? undefined : `tok-${tok.kind}`}>
              {tok.text}
            </span>
          ))}
          {line === "" ? " " : null}
        </span>
      ))}
    </code>
  );
}
