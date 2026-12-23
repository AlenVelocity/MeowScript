// Lets a listing hand its program to the playground and have it run.

/** `from` is the button that asked, so that it can be kept in sight. */
export type Meal = { code: string; from?: Element | null };
type Listener = (meal: Meal) => void;

let listener: Listener | null = null;
/** Something handed over before there was anybody to take it. */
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
