// The patient, side on, in a 1200 by 380 box. The fur in patient-coat.ts and the bones in
// Patient.tsx are both drawn from these numbers, so what the plate shows lines up with the cat.

export type Point = [number, number];
type Curve = [Point, Point, Point, Point];

export const VIEW = { width: 1200, height: 380 };
export const HEAD = { x: 222, y: 150, r: 92 };

export const BACK: Curve = [[286, 178], [420, 96], [660, 92], [848, 176]];
export const TAIL: Curve[] = [
  [[848, 176], [930, 220], [900, 330], [1010, 332]],
  [[1010, 332], [1120, 334], [1168, 250], [1120, 150]],
];

export const FORELEG: Point[] = [[392, 176], [368, 272], [330, 318], [196, 334]];
export const HIND_LEG: Point[] = [[826, 196], [708, 256], [822, 322], [690, 336]];

export function along(curve: Curve, t: number): Point {
  const u = 1 - t;
  const [a, b, c, d] = curve;
  const mix = (i: 0 | 1) => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t * t * t * d[i];
  return [mix(0), mix(1)];
}

/** Degrees. */
export function heading(curve: Curve, t: number): number {
  const [x0, y0] = along(curve, Math.max(0, t - 0.01));
  const [x1, y1] = along(curve, Math.min(1, t + 0.01));
  return (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
}
