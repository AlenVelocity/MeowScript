// Shared brushes for painting coats. Colours match the tokens in globals.css.

import { type Box, boxIn } from "./box";
import { random } from "./pelt";

export const PALETTE = {
  ginger: "#f28a26",
  gingerLight: "#ffb25a",
  gingerDeep: "#dd6d14",
  rust: "#8f3509",
  soot: "#3d1608",
  cream: "#ffeccf",
  creamShade: "#f3cf9f",
  pink: "#f58ea2",
} as const;

export type Point = [number, number];

/** Where an element marked `data-coat="name"` sits inside the host. Layout stays in CSS that way. */
export function place(host: HTMLElement, name: string): Box | null {
  const el = host.querySelector<HTMLElement>(`[data-coat="${name}"]`);
  return el ? boxIn(host, el) : null;
}

function bezier(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const u = 1 - t;
  const k0 = u * u * u;
  const k1 = 3 * u * u * t;
  const k2 = 3 * u * t * t;
  const k3 = t * t * t;
  return [k0 * a[0] + k1 * b[0] + k2 * c[0] + k3 * d[0], k0 * a[1] + k1 * b[1] + k2 * c[1] + k3 * d[1]];
}

/** A tabby stripe: a band along a curve that thins out at the end, or at both ends. */
export function stripe(
  ctx: CanvasRenderingContext2D,
  curve: [Point, Point, Point, Point],
  thickness: number,
  ends: "both" | "tip" = "both",
): void {
  const steps = 26;
  const upper: Point[] = [];
  const lower: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = bezier(...curve, t);
    const q = bezier(...curve, Math.min(1, t + 0.01));
    const r = bezier(...curve, Math.max(0, t - 0.01));
    const dx = q[0] - r[0];
    const dy = q[1] - r[1];
    const len = Math.hypot(dx, dy) || 1;
    const swell = ends === "both" ? Math.sin(Math.PI * Math.pow(t, 0.8)) : Math.pow(1 - t, 0.6) * (0.85 + 0.15 * Math.sin(t * 9));
    const half = (thickness / 2) * swell;
    upper.push([p[0] - (dy / len) * half, p[1] + (dx / len) * half]);
    lower.push([p[0] + (dy / len) * half, p[1] - (dx / len) * half]);
  }
  ctx.beginPath();
  upper.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  lower.reverse().forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.closePath();
  ctx.fill();
}

export function blob(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, tilt = 0): void {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), tilt, 0, Math.PI * 2);
  ctx.fill();
}

export function glow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color);
  // The same colour with no alpha; plain "transparent" is black and would leave a dirty ring.
  g.addColorStop(1, `${color}00`);
  ctx.save();
  ctx.globalCompositeOperation = "source-atop";
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  ctx.restore();
}

/**
 * Uneven patches of lighter and darker fur, so a large area never looks printed. They keep clear
 * of the top and bottom edges, where the next patch of fur has to match.
 */
export function mottle(ctx: CanvasRenderingContext2D, width: number, height: number, seed: number): void {
  const rand = random(seed);
  const count = Math.min(90, Math.ceil((width * height) / 26000));
  for (let i = 0; i < count; i++) {
    const light = rand() > 0.5;
    const radius = 60 + rand() * 170;
    glow(
      ctx,
      rand() * width,
      radius + rand() * Math.max(0, height - radius * 2),
      radius,
      light ? PALETTE.gingerLight : PALETTE.gingerDeep,
      0.12 + rand() * 0.22,
    );
  }
}

/**
 * Dyes headings into the fur. Every word marked by <FurText> is drawn where the page laid it out;
 * the real text stays in place, transparent, for selection and screen readers.
 */
export function lettering(ctx: CanvasRenderingContext2D, host: HTMLElement): void {
  host.querySelectorAll<HTMLElement>("[data-fur-word]").forEach((el) => {
    const style = getComputedStyle(el);
    const box = boxIn(host, el);
    ctx.save();
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.fillStyle = el.dataset.furWord || PALETTE.soot;
    ctx.textBaseline = "alphabetic";
    const m = ctx.measureText(el.textContent ?? "");
    const content = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    const baseline = box.top + (box.height - content) / 2 + m.fontBoundingBoxAscent;
    ctx.fillText(el.textContent ?? "", box.left, baseline);
    ctx.restore();
  });
}
