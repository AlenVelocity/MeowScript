// What is written on the part of the sheet that is being drawn, as one texture. Red thickens a
// line, green removes it, blue is where the sheet is torn.

import { lettering, rowsOf, type Region, type Style } from "./letters";

/** How far a line takes to thin out before a clearing. */
const TAPER = 30;

const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

export class Inscription {
  region: Region = { x: 0, y: 0, width: 0, height: 0 };
  text = "";
  first = 0;
  rows = 0;
  columns = 0;
  shown: Uint8Array = new Uint8Array(0);
  private before: Uint8Array = new Uint8Array(0);
  private after: Uint8Array = new Uint8Array(0);
  /** Page pixels the change has swept across, or null when nothing is changing. */
  private sweep: number | null = null;

  constructor(
    readonly element: HTMLElement,
    readonly most: number,
  ) {}

  /** Redraws for a new place or size, with no transition. */
  place(region: Region, style: Style, scale: number, pitch: number): void {
    this.region = region;
    [this.first, this.rows] = rowsOf(region, pitch);
    this.columns = Math.ceil(region.width * scale);
    this.shown = lettering(this.text, style, region, { scale, pitch }, this.most);
    this.sweep = null;
  }

  /** Changes the word where it lies. The lines swell and thin out from left to right. */
  rewrite(text: string, style: Style, scale: number, pitch: number, still: boolean): void {
    if (text === this.text) return;
    this.text = text;
    this.after = lettering(text, style, this.region, { scale, pitch }, this.most);
    if (still || this.after.length !== this.shown.length) {
      this.shown = this.after;
      this.sweep = null;
      return;
    }
    this.before = this.shown.slice();
    this.sweep = 0;
  }

  get changing(): boolean {
    return this.sweep !== null;
  }

  advance(dt: number, scale: number): void {
    if (this.sweep === null) return;
    const spread = Math.min(420, this.region.width * 0.4);
    this.sweep += dt * (this.region.width + spread) * 2.1;
    const { before, after, shown, columns, rows } = this;
    const done = this.sweep >= this.region.width + spread + 60;
    if (done) {
      shown.set(after);
      this.sweep = null;
      return;
    }
    for (let r = 0; r < rows; r++) {
      // Neighbouring lines don't change in step.
      const ragged = ((r * 37) % 11) * 5;
      const front = (this.sweep - ragged) * scale;
      const width = spread * scale;
      const from = r * columns;
      const settled = Math.max(0, Math.min(columns, Math.floor(front - width)));
      const reached = Math.max(0, Math.min(columns, Math.ceil(front)));
      shown.set(after.subarray(from, from + settled), from);
      for (let c = settled; c < reached; c++) {
        const t = smooth((front - c) / width);
        shown[from + c] = before[from + c] + (after[from + c] - before[from + c]) * t;
      }
    }
  }
}

/** Four claws, dragged down and to the left. */
export class Tear {
  /** 0 to 1 as it is made, then back down as it heals. */
  private drawn = 0;
  private open = 1;
  private healing = false;

  constructor(
    readonly region: Region,
    private readonly size: number,
  ) {}

  get gone(): boolean {
    return this.open <= 0;
  }

  get changing(): boolean {
    return this.drawn < 1 || this.healing;
  }

  finish(): void {
    this.drawn = 1;
  }

  heal(): void {
    this.healing = true;
  }

  advance(dt: number): void {
    this.drawn = Math.min(1, this.drawn + dt * 4.5);
    if (this.healing) this.open = Math.max(0, this.open - dt * 2.4);
  }

  /** The middle and half width of each cut at a height on the page. */
  *at(y: number): Generator<[number, number]> {
    const { region, size } = this;
    const lengths = [0.8, 1, 0.93, 0.7];
    for (let i = 0; i < 4; i++) {
      const start = region.y + region.height * (0.05 * Math.abs(i - 1.4));
      const v = (y - start) / (region.height * lengths[i]);
      const reach = this.drawn * 1.15 - i * 0.05;
      if (v <= 0 || v >= Math.min(1, reach)) continue;
      const x = region.x + region.width * (0.34 + i * 0.2 - 0.24 * v * (0.7 + 0.5 * v)) + Math.sin(y * 0.05 + i * 3) * size * 0.2;
      const wobble = 1 + 0.1 * Math.sin(y * 0.11 + i * 2) + (Math.round(y / 8) % 2 ? 0.05 : -0.05);
      yield [x, size * Math.sin(Math.PI * Math.pow(v, 0.55)) * wobble * this.open];
    }
  }
}

export class Marks {
  data = new Uint8Array(0);
  columns = 0;
  rows = 0;
  first = 0;
  /** Blank paper, for ordinary text. */
  clearings: Region[] = [];
  tears: Tear[] = [];
  readonly inscriptions = new Set<Inscription>();
  private tapers: Uint8Array[] = [];

  constructor(
    readonly scale: number,
    readonly pitch: number,
  ) {}

  resize(width: number, height: number): void {
    this.columns = Math.ceil(width * this.scale);
    this.rows = Math.ceil(height / this.pitch) + 24;
    this.data = new Uint8Array(this.columns * this.rows * 4);
  }

  /** Call after changing `clearings`. */
  retaper(): void {
    this.tapers = this.clearings.map((c) => {
      const row = new Uint8Array(this.columns);
      for (let i = 0; i < row.length; i++) {
        const x = i / this.scale;
        row[i] = 255 * (1 - smooth(Math.max(c.x - x, x - c.x - c.width) / TAPER));
      }
      return row;
    });
  }

  /** Which rows of the window a changed region touches. */
  touched(first: number, rows: number): [number, number] {
    return [Math.max(0, first - this.first), Math.min(this.rows, first + rows - this.first)];
  }

  compose(from = 0, to = this.rows): void {
    const { data, columns, scale, pitch } = this;
    if (to <= from) return;
    data.fill(0, from * columns * 4, to * columns * 4);
    for (const item of this.inscriptions) {
      const start = Math.round(item.region.x * scale);
      for (let r = Math.max(from, item.first - this.first); r < Math.min(to, item.first + item.rows - this.first); r++) {
        const source = (r + this.first - item.first) * item.columns;
        const target = r * columns + start;
        const n = Math.min(item.columns, columns - start);
        for (let c = Math.max(0, -start); c < n; c++) {
          const v = item.shown[source + c];
          if (v > data[(target + c) * 4]) data[(target + c) * 4] = v;
        }
      }
    }
    this.clearings.forEach((clear, i) => {
      const taper = this.tapers[i];
      const [first, rows] = [Math.ceil(clear.y / pitch), Math.floor((clear.y + clear.height) / pitch)];
      for (let r = Math.max(from, first - this.first); r < Math.min(to, rows + 1 - this.first); r++) {
        for (let c = 0, at = r * columns * 4 + 1; c < columns; c++, at += 4) {
          const v = taper[c];
          if (v > data[at]) data[at] = v;
        }
      }
    });
    for (const tear of this.tears) {
      for (let r = from; r < to; r++) {
        const y = (r + this.first) * pitch;
        for (const [x, half] of tear.at(y)) {
          // Narrower than this it would come out as a row of dots.
          if (half < pitch * 0.36) continue;
          // A ramp rather than an edge, so the shader can cut a clean one between rows.
          const soft = pitch * 1.5;
          const i0 = Math.max(0, Math.floor((x - half - soft) * scale));
          const i1 = Math.min(columns - 1, Math.ceil((x + half + soft) * scale));
          for (let c = i0; c <= i1; c++) {
            const v = 127.5 + ((half - Math.abs(c / scale - x)) / soft) * 127.5;
            const at = (r * columns + c) * 4 + 2;
            if (v > data[at]) data[at] = Math.min(255, v);
          }
        }
      }
    }
  }
}
