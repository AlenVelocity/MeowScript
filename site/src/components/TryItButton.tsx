import { FeedButton } from "./FeedButton";

export function TryItButton({ code }: { code: string }) {
  return (
    <FeedButton code={`${code}\n`} className="key key-small">
      Try it
    </FeedButton>
  );
}
