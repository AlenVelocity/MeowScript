import { blob, PALETTE, stripe } from "./paint";

/** Where a small head sits, in the units of whatever it is drawn into. */
export interface Head {
  x: number;
  y: number;
  r: number;
}

/** The same cat as on the home page, from further away. */
export function paintHead(ctx: CanvasRenderingContext2D, { x, y, r }: Head): void {
  const k = r / 92;
  const at = (dx: number, dy: number): [number, number] => [x + dx * k, y + dy * k];
  for (const side of [-1, 1]) {
    for (const [color, points] of [
      [PALETTE.gingerDeep, [at(side * 22, -66), at(side * 74, -132), at(side * 90, -24)]],
      ["#e8798c", [at(side * 44, -70), at(side * 71, -107), at(side * 80, -40)]],
    ] as const) {
      ctx.fillStyle = color;
      ctx.beginPath();
      points.forEach((point, i) => (i ? ctx.lineTo(...point) : ctx.moveTo(...point)));
      ctx.fill();
    }
  }
  ctx.fillStyle = PALETTE.ginger;
  blob(ctx, x, y, r * 1.08, r * 0.92);
  ctx.fillStyle = PALETTE.rust;
  for (const i of [-1, 0, 1]) stripe(ctx, [at(i * 26, -92), at(i * 24, -74), at(i * 20, -61), at(i * 16, -46)], 13 * k, "tip");
  for (const side of [-1, 1]) {
    stripe(ctx, [at(side * 97, -4), at(side * 84, 2), at(side * 72, 8), at(side * 62, 18)], 12 * k, "tip");
    stripe(ctx, [at(side * 92, 26), at(side * 82, 30), at(side * 72, 34), at(side * 60, 42)], 11 * k, "tip");
  }
  ctx.fillStyle = PALETTE.cream;
  blob(ctx, ...at(-20, 36), 27 * k, 22 * k);
  blob(ctx, ...at(20, 36), 27 * k, 22 * k);
  blob(ctx, ...at(0, 58), 20 * k, 18 * k);
}

/** Fur on the head grows out from the nose. Null outside the head. */
export function headLie(px: number, py: number, { x, y, r }: Head): [number, number] | null {
  if (Math.hypot(px - x, py - y) > r * 1.3) return null;
  const dx = px - x;
  const dy = py - y - r * 0.26;
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}
