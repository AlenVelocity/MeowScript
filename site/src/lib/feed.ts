// Lets any part of the home page put a program in the cat's mouth and have it run.

type Listener = (code: string) => void;
let listener: Listener | null = null;

export function feed(code: string): void {
  listener?.(code);
}

export function onFeed(next: Listener): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
}
