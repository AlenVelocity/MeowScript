/**
 * How far down the front page to stop. On a phone the page goes on for a bit under the television, and this is where the button is
 * at the bottom of the screen and the cat is still at the top of it. Anywhere else it is the end.
 */
export function restAt(): number {
  const end = document.documentElement.scrollHeight - window.innerHeight;
  const roof = document.querySelector("[data-roof]"), run = roof?.querySelector('[data-key="run"]');
  if (!roof?.parentElement || !run) return end;
  const at = roof.getBoundingClientRect(), pinned = roof.parentElement.getBoundingClientRect().bottom + window.scrollY - at.height;
  return Math.min(end, Math.max(pinned, pinned + run.getBoundingClientRect().bottom - at.top + 12 - window.innerHeight));
}

/** Comes back up to there from further down, so that whoever pressed the button sees what it does to the cat. */
export function backToRest(): void {
  const to = restAt(), still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (window.scrollY > to + 20) window.scrollTo({ top: to, behavior: still ? "instant" : "smooth" });
}
