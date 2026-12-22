// The transparent canvas over the cat's face: whiskers that can be plucked, and everything that
// flies out of the mouth. It draws only while something on it is moving.

import { random } from "./pelt";

interface Whisker {
  root: [number, number];
  tip: [number, number];
  sag: number;
  /** Sideways displacement of the middle, and its velocity. */
  bend: number;
  speed: number;
  index: number;
}

interface Bit {
  kind: "crumb" | "word" | "drop";
  x: number;
  y: number;
  vx: number;
  vy: number;
  turn: number;
  spin: number;
  age: number;
  life: number;
  size: number;
  text: string;
  color: string;
}

export interface StageLayout {
  /** Corners of the muzzle the whiskers grow from. */
  left: [number, number];
  right: [number, number];
  mouth: [number, number];
  /** How long a whisker is. */
  spread: number;
}

const MAX_BITS = 160;
const rand = random(41);

export class Stage {
  private readonly ctx: CanvasRenderingContext2D;
  private whiskers: Whisker[] = [];
  private bits: Bit[] = [];
  private frame = 0;
  private last = 0;
  private scale = 1;
  private width = 0;
  private height = 0;
  private place: StageLayout | null = null;
  private pointer: [number, number] | null = null;
  private code = "monospace";
  private display = "sans-serif";
  onPluck: ((index: number) => void) | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly still: boolean,
  ) {
    this.ctx = canvas.getContext("2d")!;
  }

  layout(place: StageLayout): void {
    this.place = place;
    this.width = this.canvas.offsetWidth;
    this.height = this.canvas.offsetHeight;
    this.scale = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.scale);
    this.canvas.height = Math.round(this.height * this.scale);
    const css = getComputedStyle(document.documentElement);
    this.code = css.getPropertyValue("--font-fira") || this.code;
    this.display = css.getPropertyValue("--font-loaf") || this.display;

    this.whiskers = [];
    for (const side of [-1, 1]) {
      const root = side < 0 ? place.left : place.right;
      for (let i = 0; i < 4; i++) {
        const x = root[0] + side * (i % 2) * 14;
        const y = root[1] + i * place.spread * 0.085;
        const rise = (i - 1.2) * place.spread * 0.2;
        this.whiskers.push({
          root: [x, y],
          tip: [x + side * place.spread * (1.02 - Math.abs(i - 1.5) * 0.08), y + rise],
          sag: -place.spread * (0.13 - i * 0.03),
          bend: 0,
          speed: 0,
          index: (side < 0 ? 0 : 4) + i,
        });
      }
    }
    this.draw();
  }

  /** The pointer moved; whiskers it crossed get plucked. */
  move(x: number, y: number): void {
    const from = this.pointer;
    this.pointer = [x, y];
    if (!from || this.still) return;
    const vy = y - from[1];
    for (const w of this.whiskers) {
      const t = (x - w.root[0]) / (w.tip[0] - w.root[0]);
      if (t < 0.06 || t > 1) continue;
      const line = this.pointAt(w, t, 0)[1];
      const crossed = (from[1] - line) * (y - line) <= 0 && Math.abs(vy) > 0.5;
      if (crossed) {
        w.speed += Math.max(-1100, Math.min(1100, vy * 60));
        this.onPluck?.(w.index);
        this.start();
      }
    }
  }

  leave(): void {
    this.pointer = null;
  }

  /** Shakes every whisker, for a hiss or a splash. */
  rattle(force: number): void {
    if (this.still) return;
    this.whiskers.forEach((w, i) => (w.speed += force * (i % 2 ? 1 : -1) * (0.7 + rand() * 0.6)));
    this.start();
  }

  crumbs(letters: { text: string; color: string }[]): void {
    if (this.still || !this.place) return;
    const [mx, my] = this.place.mouth;
    for (const letter of letters) {
      const side = rand() > 0.5 ? 1 : -1;
      this.add({
        kind: "crumb",
        x: mx + side * rand() * this.place.spread * 0.9,
        y: my,
        vx: side * (40 + rand() * 340),
        vy: -160 - rand() * 380,
        turn: rand() * 6,
        spin: (rand() - 0.5) * 14,
        life: 0.9 + rand() * 0.5,
        size: 15 + rand() * 12,
        text: letter.text,
        color: letter.color,
      });
    }
  }

  shout(text: string): void {
    if (this.still || !this.place) return;
    const [mx, my] = this.place.mouth;
    const side = rand() > 0.5 ? 1 : -1;
    this.add({
      kind: "word",
      x: mx + side * this.place.spread * 0.3,
      y: my,
      vx: side * (170 + rand() * 330),
      vy: -320 - rand() * 260,
      turn: side * rand() * 0.25,
      spin: side * (0.3 + rand() * 0.7),
      life: 1.3,
      size: Math.min(64, this.width * 0.09) * (0.7 + rand() * 0.6),
      text,
      color: "#ffeccf",
    });
  }

  spray(x: number, y: number, tx: number, ty: number): void {
    if (this.still) return;
    for (let i = 0; i < 46; i++) {
      const lead = 0.28 + rand() * 0.3;
      this.add({
        kind: "drop",
        x,
        y,
        vx: (tx - x) / lead + (rand() - 0.5) * 420,
        vy: (ty - y) / lead + (rand() - 0.5) * 420 - 90,
        turn: 0,
        spin: 0,
        life: 0.55 + rand() * 0.35,
        size: 3 + rand() * 7,
        text: "",
        color: "#c9f2ff",
      });
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
  }

  private add(bit: Omit<Bit, "age">): void {
    if (this.bits.length >= MAX_BITS) this.bits.shift();
    this.bits.push({ ...bit, age: 0 });
    this.start();
  }

  private start(): void {
    if (this.frame !== 0) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.frame = 0;
    const dt = Math.min(0.032, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    let moving = false;
    for (const w of this.whiskers) {
      // Two small steps keep the stiff spring stable at 30 frames a second.
      for (let i = 0; i < 2; i++) {
        w.speed += (-w.bend * 3400 - w.speed * 5) * (dt / 2);
        w.bend += w.speed * (dt / 2);
      }
      if (Math.abs(w.bend) > 0.15 || Math.abs(w.speed) > 6) moving = true;
      else w.bend = w.speed = 0;
    }
    for (const b of this.bits) {
      b.age += dt;
      b.vy += (b.kind === "word" ? 420 : 1250) * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.turn += b.spin * dt;
    }
    this.bits = this.bits.filter((b) => b.age < b.life);
    this.draw();
    if (moving || this.bits.length > 0) this.frame = requestAnimationFrame(this.tick);
  };

  private pointAt(w: Whisker, t: number, bend: number): [number, number] {
    const u = 1 - t;
    const mx = w.root[0] + (w.tip[0] - w.root[0]) * 0.45;
    const my = (w.root[1] + w.tip[1]) / 2 + w.sag + bend * 2;
    return [
      u * u * w.root[0] + 2 * u * t * mx + t * t * w.tip[0],
      u * u * w.root[1] + 2 * u * t * my + t * t * (w.tip[1] - bend * 0.6),
    ];
  }

  private draw(): void {
    const { ctx } = this;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    const thick = Math.max(2.4, Math.min(5, this.width / 300));
    for (const w of this.whiskers) {
      const upper: [number, number][] = [];
      const lower: [number, number][] = [];
      for (let i = 0; i <= 22; i++) {
        const t = i / 22;
        const [x, y] = this.pointAt(w, t, w.bend);
        const half = (thick * (1 - t * 0.92)) / 2;
        upper.push([x, y - half]);
        lower.push([x, y + half]);
      }
      const path = new Path2D();
      upper.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      lower.reverse().forEach(([x, y]) => path.lineTo(x, y));
      path.closePath();
      ctx.save();
      ctx.translate(0, 3.5);
      ctx.fillStyle = "rgba(61, 22, 8, 0.5)";
      ctx.fill(path);
      ctx.restore();
      ctx.fillStyle = "#6b2c10";
      ctx.beginPath();
      ctx.arc(w.root[0], w.root[1], thick * 1.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fffaf0";
      ctx.fill(path);
    }
    for (const b of this.bits) this.drawBit(b);
  }

  private drawBit(b: Bit): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (b.life - b.age) / 0.25);
    ctx.translate(b.x, b.y);
    ctx.fillStyle = b.color;
    ctx.lineJoin = "round";
    if (b.kind === "drop") {
      ctx.strokeStyle = "#2b6f8f";
      ctx.lineWidth = 1.5;
      ctx.rotate(Math.atan2(b.vy, b.vx));
      ctx.beginPath();
      ctx.ellipse(0, 0, b.size * 1.5, b.size * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
    }
    ctx.rotate(b.turn);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (b.kind === "word") {
      const grow = Math.min(1, b.age / 0.14);
      ctx.scale(grow, grow);
      ctx.font = `${b.size}px ${this.display}`;
      ctx.lineWidth = b.size * 0.22;
      ctx.strokeStyle = "#2b130c";
    } else {
      ctx.font = `${b.size}px ${this.code}`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#2a0a12";
    }
    ctx.strokeText(b.text, 0, 0);
    ctx.fillText(b.text, 0, 0);
    ctx.restore();
  }
}
