import { HighlightedCode } from "./HighlightedCode";
import { TryItButton } from "./TryItButton";

interface Props {
  code: string;
  tryIt?: boolean;
  plain?: boolean;
}

/** A listing in the docs, on its own small sheet of film. */
export function CodeBlock({ code, tryIt = false, plain = false }: Props) {
  const text = code.replace(/\n$/, "");
  return (
    <div className="sheet" data-try={tryIt}>
      <pre>{plain ? <code>{text}</code> : <HighlightedCode code={text} />}</pre>
      {tryIt && <TryItButton code={text} />}
    </div>
  );
}
