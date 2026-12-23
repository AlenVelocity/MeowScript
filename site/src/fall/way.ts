import type { Cat, PoseName } from "./cat";

/** Where the cat is on the screen after so many screens of falling, and how it is holding itself. */
export interface Key {
  at: number;
  /** Across and down, where the screen is 1 by 1. */
  x: number;
  y: number;
  /** How big it is, next to how big it was at the top. */
  size?: number;
  pose?: PoseName;
  heading?: number;
  tilt?: number;
  roll?: number;
}
type Line = "x" | "y" | "size" | "heading" | "tilt" | "roll";
const usual: Record<Line, number> = { x: 0.5, y: 0.4, size: 1, heading: -0.6, tilt: 0.2, roll: 0.2 };

/** A path through some places. It goes through all of them without stopping or turning a corner at any. */
export class Way {
  readonly now: Record<Line, number> & { pose: PoseName } = { ...usual, pose: "spread" };
  private readonly keys: (Record<Line, number> & { at: number; pose: PoseName })[];

  constructor(keys: Key[]) {
    this.keys = keys.map((key) => ({ ...usual, pose: "spread" as PoseName, ...key }));
  }

  private lean(i: number, line: Line) {
    const { keys } = this, a = keys[i - 1], b = keys[i], c = keys[i + 1];
    if (!a || !c) return 0;
    const before = (b[line] - a[line]) / (b.at - a.at), after = (c[line] - b[line]) / (c.at - b.at);
    // At the end of a swing it stops, so it never goes further than it was told to.
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  }

  go(at: number) {
    const { keys, now } = this;
    const i = Math.max(0, Math.min(keys.length - 2, keys.findLastIndex((key) => key.at <= at)));
    const a = keys[i], b = keys[i + 1], span = b.at - a.at, f = Math.max(0, Math.min(1, (at - a.at) / span)), g = f * f, h = g * f;
    for (const line of Object.keys(usual) as Line[])
      now[line] = (2 * h - 3 * g + 1) * a[line] + (h - 2 * g + f) * span * this.lean(i, line) + (3 * g - 2 * h) * b[line] + (h - g) * span * this.lean(i + 1, line);
    now.pose = f < 0.5 ? a.pose : b.pose;
    return now;
  }

  /** Has the cat hold itself like that. */
  hold(cat: Cat, speed: number) {
    const { now } = this;
    cat.heading = now.heading;
    cat.tilt = now.tilt;
    cat.roll = now.roll;
    cat.hold(now.pose, speed);
  }
}
