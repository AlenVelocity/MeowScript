// Lets any part of the site hand a program to the dock and have it run.

/** `from` is the thing on the page that asked, so that the answer can be written there. */
export type Meal = { code: string; from?: Element | null };
type Listener = (meal: Meal) => void;

let listener: Listener | null = null;
/** Something handed over before the dock was there to take it. */
let waiting: Meal | null = null;

export function feed(code: string, from?: Element | null): void {
  const meal = { code, from };
  if (listener) listener(meal);
  else waiting = meal;
}

export function onFeed(next: Listener): () => void {
  listener = next;
  if (waiting) {
    const meal = waiting;
    waiting = null;
    next(meal);
  }
  return () => {
    if (listener === next) listener = null;
  };
}
