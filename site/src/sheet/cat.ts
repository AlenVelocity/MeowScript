// The cat under the sheet: a chain of points for the spine, another for the tail, and a set of
// poses to move between. It is never drawn. All it does is push the sheet up.
//
// Height is drawn as distance up the page, so the outline people see is the outline of its back.
// That is why the necks, ears and tail in the tables below are more pronounced than on a real cat.

import type { Cloth } from "./cloth";

interface Point {
  x: number;
  y: number;
}

export type PoseName = "walk" | "crouch" | "sit" | "curl" | "loaf" | "arch" | "stretch";

interface Pose {
  /** Height of the back and its half width, at each of the STATIONS. */
  back: number[];
  girth: number[];
  head: number;
  /** How far the head is held in front of the neck. */
  reach: number;
  /** Spacing of the spine. Sitting up folds it. */
  length: number;
  tail: [root: number, middle: number, tip: number];
  ears: number;
}

/** Neck, withers, shoulders, middle, hips, rump. */
const STATIONS = [0, 0.1, 0.24, 0.52, 0.82, 1];

const POSES: Record<PoseName, Pose> = {
  walk: { back: [78, 72, 92, 80, 95, 74], girth: [19, 21, 29, 28, 34, 20], head: 122, reach: 20, length: 1, tail: [62, 44, 52], ears: 1 },
  crouch: { back: [50, 48, 60, 54, 82, 66], girth: [20, 23, 31, 31, 36, 22], head: 76, reach: 24, length: 0.96, tail: [44, 26, 24], ears: 0.9 },
  sit: { back: [136, 128, 112, 82, 64, 46], girth: [20, 24, 32, 38, 43, 32], head: 186, reach: 12, length: 0.42, tail: [32, 26, 24], ears: 1 },
  curl: { back: [44, 50, 60, 66, 66, 50], girth: [22, 27, 31, 33, 36, 26], head: 66, reach: 14, length: 0.96, tail: [38, 34, 30], ears: 0.8 },
  loaf: { back: [70, 72, 78, 76, 80, 60], girth: [24, 29, 36, 38, 42, 32], head: 116, reach: 14, length: 0.68, tail: [30, 25, 23], ears: 1 },
  arch: { back: [84, 96, 124, 156, 128, 84], girth: [18, 20, 26, 26, 30, 20], head: 104, reach: 18, length: 0.72, tail: [80, 76, 84], ears: 0.35 },
  stretch: { back: [40, 40, 46, 70, 118, 92], girth: [19, 22, 30, 29, 35, 21], head: 78, reach: 24, length: 1.22, tail: [84, 80, 92], ears: 0.8 },
};

const SPINE = 15;
const TAIL = 18;
const SPACING = 17;
const TAIL_SPACING = 12;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function along(values: number[], u: number): number {
  for (let i = 1; i < STATIONS.length; i++) {
    if (u <= STATIONS[i]) {
      const t = (u - STATIONS[i - 1]) / (STATIONS[i] - STATIONS[i - 1]);
      return lerp(values[i - 1], values[i], t * t * (3 - 2 * t));
    }
  }
  return values[values.length - 1];
}

export class Cat {
  x = 0;
  y = 0;
  /** Radians, clockwise from the right-hand edge of the page. */
  heading = 0;
  speed = 0;
  /** Where the head points, which is not always where the cat is going. */
  gaze = Math.PI / 2;
  /** Height off the ground, for jumps. */
  air = 0;
  /** 0 to 1: fur on end. */
  bristle = 0;
  /** 0 to 1: purring, which makes the lines over it buzz. */
  purr = 0;
  /** 0 to 1: the wiggle before a pounce. */
  wiggle = 0;
  /** 0 to 1: the tail hangs down off an edge instead of lying behind. */
  hang = 0;
  /** How fast the body swings round to lie level behind the head. */
  straighten = 0;
  /** Which way round it is lying: 1 or -1. */
  coil = 1;
  pose: PoseName = "walk";
  readonly spine: Point[] = [];
  readonly tail: Point[] = [];
  private shape: Pose = structuredClone(POSES.walk);
  private stride = 0;
  private clock = 0;

  constructor(public size: number) {
    for (let i = 0; i < SPINE; i++) this.spine.push({ x: 0, y: 0 });
    for (let i = 0; i < TAIL; i++) this.tail.push({ x: 0, y: 0 });
  }

  /** Puts the whole cat somewhere else, laid out straight behind its head. */
  place(x: number, y: number, heading: number): void {
    this.x = x;
    this.y = y;
    this.heading = heading;
    this.speed = 0;
    const step = SPACING * this.size;
    this.spine.forEach((p, i) => {
      p.x = x - Math.cos(heading) * i * step;
      p.y = y - Math.sin(heading) * i * step;
    });
    const rump = this.spine[SPINE - 1];
    this.tail.forEach((p, i) => {
      p.x = rump.x - Math.cos(heading) * (i + 1) * TAIL_SPACING * this.size;
      p.y = rump.y - Math.sin(heading) * (i + 1) * TAIL_SPACING * this.size;
    });
  }

  /** Skips the transition into the current pose. */
  settle(): void {
    this.shape = structuredClone(POSES[this.pose]);
  }

  get rump(): Point {
    return this.spine[SPINE - 1];
  }

  get middle(): Point {
    return this.spine[SPINE >> 1];
  }

  /** Moves the head by speed and heading, and lets everything else follow. */
  move(dt: number): void {
    this.clock += dt;
    const { size, shape } = this;
    const goal = POSES[this.pose];
    const ease = 1 - Math.exp(-dt * (this.pose === "arch" ? 16 : 6));
    for (const key of ["back", "girth", "tail"] as const) {
      const now = shape[key];
      goal[key].forEach((v, i) => (now[i] += (v - now[i]) * ease));
    }
    for (const key of ["head", "reach", "length", "ears"] as const) shape[key] += (goal[key] - shape[key]) * ease;

    this.x += Math.cos(this.heading) * this.speed * dt;
    this.y += Math.sin(this.heading) * this.speed * dt;
    this.stride += (this.speed * dt) / (this.speed > 300 ? 170 : 104) / size;

    let ahead: Point = { x: this.x, y: this.y };
    const step = SPACING * size * shape.length;
    for (const p of this.spine) {
      const dx = p.x - ahead.x;
      const dy = p.y - ahead.y;
      const d = Math.hypot(dx, dy) || 1;
      // The first point is the neck, which stays where the head is.
      const want = p === this.spine[0] ? 0 : step;
      p.x = ahead.x + (dx / d) * want;
      p.y = ahead.y + (dy / d) * want;
      ahead = p;
    }
    if (this.straighten > 0) {
      const side = Math.sign(this.x - this.rump.x) || 1;
      const pull = 1 - Math.exp(-dt * this.straighten);
      this.spine.forEach((p, i) => {
        p.x += (this.x - side * i * step - p.x) * pull;
        p.y += (this.y + Math.sin(i * 0.3) * 5 * size - p.y) * pull;
      });
      this.heading += turn(this.heading, side > 0 ? 0 : Math.PI) * pull;
    }
    // The tail follows the rump, with a slow wave travelling down it.
    const sway = this.pose === "curl" ? 0.12 : this.pose === "crouch" ? 1.5 : 0.8;
    this.tail.forEach((p, i) => {
      let a = Math.atan2(p.y - ahead.y, p.x - ahead.x);
      a += turn(a, Math.PI / 2 + Math.sin(this.clock * 1.3 - i * 0.22) * 0.5 * (i / TAIL)) * this.hang * Math.min(1, dt * 7) * Math.min(1, i / 3);
      // Left alone it lies in an S. Asleep, it goes round the rest of the cat.
      const bend = this.pose === "curl" ? this.coil * 1.1 : Math.sin(i * 0.36 + Math.sin(this.clock * 0.9) * 0.9) * 0.16 * sway;
      a += (bend + Math.sin(this.clock * 2.1 - i * 0.34) * 0.05) * Math.min(1, dt * 2.4) * (1 - this.hang);
      p.x = ahead.x + Math.cos(a) * TAIL_SPACING * size;
      p.y = ahead.y + Math.sin(a) * TAIL_SPACING * size;
      ahead = p;
    });
  }

  /** Turns towards an angle. Returns how far off it still is. */
  steer(to: number, rate: number): number {
    const off = turn(this.heading, to);
    this.heading += Math.max(-rate, Math.min(rate, off));
    return off;
  }

  look(at: number, rate: number): void {
    this.gaze += Math.max(-rate, Math.min(rate, turn(this.gaze, at)));
  }

  /** How far a point on the page is from its back. */
  distance(x: number, y: number): number {
    return Math.min(...this.spine.map((p) => Math.hypot(p.x - x, p.y - y)));
  }

  /** Pushes the sheet up. */
  press(cloth: Cloth): void {
    const { size: s, shape, spine, tail, clock } = this;
    const moving = Math.min(1, this.speed / 110);
    const phase = this.stride * Math.PI * 2;
    const running = Math.min(1, Math.max(0, (this.speed - 260) / 200));
    const bob = Math.abs(Math.sin(phase)) * 5 * moving + running * 12 * Math.sin(phase);
    const breath = Math.sin(clock * (this.pose === "curl" ? 1.5 : 2.2)) * (1 - moving);
    const lift = this.air;

    const across = (i: number) => {
      const a = spine[Math.max(0, i - 1)];
      const b = spine[Math.min(SPINE - 1, i + 1)];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      return { x: -(a.y - b.y) / d, y: (a.x - b.x) / d, fx: (a.x - b.x) / d, fy: (a.y - b.y) / d };
    };

    // Torso. Three balls between each pair of points, or the spine shows up as beads.
    const wag = this.wiggle * Math.sin(clock * 19) * 9 * s;
    for (let i = 0; i < SPINE - 1; i++) {
      const p = spine[i];
      const q = spine[i + 1];
      const side = across(i);
      for (let k = 0; k < 3; k++) {
        const u = (i + k / 3) / (SPINE - 1);
        const x = lerp(p.x, q.x, k / 3) + side.x * wag * u * u;
        const y = lerp(p.y, q.y, k / 3) + side.y * wag * u * u;
        const spikes = this.bristle * (k === 1 ? 14 : 0) * Math.sin(u * Math.PI);
        const top = along(shape.back, u) + bob * Math.sin(u * 5 + 1) + breath * 1.8 * Math.sin(u * Math.PI) + spikes + this.purr * 8 * Math.sin(clock * 88 + u * 34);
        cloth.ball(x, y, along(shape.girth, u) * s, (top + lift) * s);
      }
    }

    // Shoulder blades and hips take turns.
    for (const [at, width, radius, swing] of [
      [3, 15, 17, 10],
      [12, 19, 22, 8],
    ]) {
      const p = spine[at];
      const n = across(at);
      const base = along(shape.back, at / (SPINE - 1));
      for (const k of [-1, 1]) {
        const step = Math.sin(phase + (k > 0 ? 0 : Math.PI) + (at > 6 ? 1.2 : 0)) * swing * moving;
        cloth.ball(p.x + n.x * k * width * s, p.y + n.y * k * width * s, radius * s, (base - 2 + step + lift) * s);
      }
    }

    // Front paws, reaching out ahead of the shoulders.
    if (moving > 0.05) {
      const p = spine[2];
      const n = across(2);
      for (const k of [-1, 1]) {
        const at = phase + (k > 0 ? 0 : Math.PI);
        const f = (14 + Math.sin(at) * 34) * moving;
        cloth.ball(p.x + (n.x * k * 20 + n.fx * f) * s, p.y + (n.y * k * 20 + n.fy * f) * s, 11 * s, (20 + Math.max(0, Math.cos(at)) * 22 + lift) * s);
      }
    }

    this.pressHead(cloth, bob, breath, lift);

    const hairs = 1 + this.bristle * 0.9;
    let from: Point = spine[SPINE - 1];
    tail.forEach((p, i) => {
      for (let k = 0; k < 2; k++) {
        const u = (i + k / 2) / TAIL;
        const top = u < 0.5 ? lerp(shape.tail[0], shape.tail[1], u * 2) : lerp(shape.tail[1], shape.tail[2], u * 2 - 1);
        cloth.ball(lerp(from.x, p.x, k / 2), lerp(from.y, p.y, k / 2), lerp(12, 7.5, u) * hairs * s, (top + lift) * s);
      }
      from = p;
    });
  }

  private pressHead(cloth: Cloth, bob: number, breath: number, lift: number): void {
    const { size: s, shape } = this;
    const fx = Math.cos(this.gaze);
    const fy = Math.sin(this.gaze);
    // The neck reaches forward along the body, and the face then points where it likes.
    const cx = this.x + Math.cos(this.heading) * shape.reach * s;
    const cy = this.y + Math.sin(this.heading) * shape.reach * s;
    const at = (f: number, r: number): [number, number] => [cx + (fx * f - fy * r) * s, cy + (fy * f + fx * r) * s];
    const top = shape.head + bob * 0.5 + breath + lift + this.purr * 1.5 * Math.sin(this.clock * 88);
    cloth.ball(...at(0, 0), 28 * s, top * s);
    for (const k of [-1, 1]) {
      cloth.ball(...at(3, k * 14), 21 * s, (top - 5) * s);
      // Ears lie back when it is angry.
      const up = 40 * shape.ears;
      const out = 21 + (1 - shape.ears) * 10;
      cloth.spike(...at(-4 - (1 - shape.ears) * 12, k * out), 19 * s, (top + up - 4) * s, (top - 24) * s);
    }
    cloth.ball(...at(22, 0), 14 * s, (top - 20) * s);
  }
}
