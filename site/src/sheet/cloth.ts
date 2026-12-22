// The page is a sheet lying on a flat surface, and this is the sheet: a grid of heights, one every
// few pixels, joined by tension and pulled down by gravity. Whatever is underneath writes its
// shape into `body`, and the sheet is never allowed below it.
//
// The grid covers the drawn window (the viewport and a margin above and below it). Everything in
// here is in page pixels, so the window can move down the page without anything on it moving.

/** Cells beyond the left and right edges, so that a cat half off the page still lifts it. */
const SIDE = 10;

const TENSION = 0.23;
const DAMPING = 0.9;
const GRAVITY = 0.55;

export class Cloth {
  readonly cols: number;
  readonly rows: number;
  /** Page y of the first row. Always a whole number of cells. */
  top = 0;
  readonly height: Float32Array;
  /** What the shader reads for each cell: height, slope across, slope down, and how far up the
   *  page anything in front of this cell reaches. */
  readonly field: Float32Array;
  peak = 0;
  private readonly speed: Float32Array;
  private readonly body: Float32Array;
  /** Rows that hold anything other than a flat sheet. */
  private from = 0;
  private to = 0;
  /** Nothing is under it and nothing is still moving. */
  flat = true;

  constructor(
    readonly width: number,
    readonly tall: number,
    readonly cell: number,
  ) {
    this.cols = Math.ceil(width / cell) + SIDE * 2 + 1;
    this.rows = Math.ceil(tall / cell) + 1;
    const n = this.cols * this.rows;
    this.height = new Float32Array(n);
    this.speed = new Float32Array(n);
    this.body = new Float32Array(n);
    this.field = new Float32Array(n * 4);
    this.from = this.rows;
  }

  /** Where the first cell sits, for turning page pixels into texture coordinates. */
  get left(): number {
    return -SIDE * this.cell;
  }

  moveTo(top: number): void {
    const shift = Math.round((top - this.top) / this.cell);
    if (shift === 0) return;
    this.top += shift * this.cell;
    for (const grid of [this.height, this.speed]) {
      if (Math.abs(shift) >= this.rows) {
        grid.fill(0);
      } else if (shift > 0) {
        grid.copyWithin(0, shift * this.cols);
        grid.fill(0, (this.rows - shift) * this.cols);
      } else {
        grid.copyWithin(-shift * this.cols, 0, (this.rows + shift) * this.cols);
        grid.fill(0, 0, -shift * this.cols);
      }
    }
    this.from = 0;
    this.to = this.rows - 1;
    this.flat = false;
  }

  /** Flat, all at once. */
  clear(): void {
    for (const grid of [this.height, this.speed, this.body]) grid.fill(0);
    this.from = this.rows;
    this.to = 0;
    this.flat = true;
  }

  /** Call before writing this frame's shape into the sheet. */
  lift(): void {
    if (this.from <= this.to) this.body.fill(0, this.from * this.cols, (this.to + 1) * this.cols);
  }

  private span(x: number, y: number, r: number): [number, number, number, number, number, number] {
    const cx = x / this.cell + SIDE;
    const cy = (y - this.top) / this.cell;
    const j0 = Math.max(1, Math.ceil(cy - r));
    const j1 = Math.min(this.rows - 2, Math.floor(cy + r));
    if (j0 <= j1) {
      this.from = Math.min(this.from, j0);
      this.to = Math.max(this.to, j1);
      this.flat = false;
    }
    return [cx, cy, Math.max(1, Math.ceil(cx - r)), Math.min(this.cols - 2, Math.floor(cx + r)), j0, j1];
  }

  /** A ball under the sheet, given by how high its top is. */
  ball(x: number, y: number, radius: number, top: number): void {
    const r = radius / this.cell;
    const [cx, cy, i0, i1, j0, j1] = this.span(x, y, r);
    const { body, cols, cell } = this;
    const centre = top - radius;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = r * r - (i - cx) * (i - cx) - (j - cy) * (j - cy);
        if (d <= 0) continue;
        const z = centre + Math.sqrt(d) * cell;
        const at = j * cols + i;
        if (z > body[at]) body[at] = z;
      }
    }
  }

  /** An upright point. Ears. */
  spike(x: number, y: number, radius: number, top: number, base: number): void {
    const r = radius / this.cell;
    const [cx, cy, i0, i1, j0, j1] = this.span(x, y, r);
    const { body, cols } = this;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i - cx, j - cy) / r;
        if (d >= 1) continue;
        const z = base + (top - base) * (1 - d);
        const at = j * cols + i;
        if (z > body[at]) body[at] = z;
      }
    }
  }

  step(steps: number): void {
    if (this.flat) return;
    const { height, speed, body, cols } = this;
    for (let s = 0; s < steps; s++) {
      const j0 = Math.max(1, this.from - 1);
      const j1 = Math.min(this.rows - 2, this.to + 1);
      for (let j = j0; j <= j1; j++) {
        let at = j * cols + 1;
        for (let i = 1; i < cols - 1; i++, at++) {
          const h = height[at];
          const pull = height[at - 1] + height[at + 1] + height[at - cols] + height[at + cols] - 4 * h;
          speed[at] = (speed[at] + TENSION * pull - GRAVITY) * DAMPING;
        }
      }
      let first = this.rows;
      let last = 0;
      for (let j = j0; j <= j1; j++) {
        let busy = false;
        const end = (j + 1) * cols;
        for (let at = j * cols; at < end; at++) {
          let h = height[at] + speed[at];
          const floor = body[at];
          if (h < floor) {
            h = floor;
            speed[at] = Math.max(0, speed[at] * 0.2);
          } else if (h <= 0) {
            h = 0;
            speed[at] = 0;
          }
          height[at] = h;
          if (h > 0.02 || floor > 0) busy = true;
        }
        if (busy) {
          first = Math.min(first, j);
          last = Math.max(last, j);
        }
      }
      this.from = first;
      this.to = last;
      if (first > last) {
        this.flat = true;
        break;
      }
    }
  }

  /** Works out what the shader needs. `lean` is how far up the page a pixel of height is drawn. */
  measure(lean: number, swell: ((x: number, y: number) => number) | null): void {
    const { height, field, cols, rows, cell } = this;
    let peak = 0;
    const heightAt = (at: number, i: number, j: number) =>
      swell ? height[at] + swell((i - SIDE) * cell, this.top + j * cell) : height[at];
    // Heights first, since the slopes need their neighbours.
    for (let j = 0, at = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++, at++) {
        const h = heightAt(at, i, j);
        field[at * 4] = h;
        if (h > peak) peak = h;
      }
    }
    this.peak = peak;
    const run = 2 * cell;
    for (let j = rows - 1; j >= 0; j--) {
      const up = j > 0 ? -cols : 0;
      const down = j < rows - 1 ? cols : 0;
      for (let i = 0; i < cols; i++) {
        const at = j * cols + i;
        const a = at * 4;
        field[a + 1] = (field[(at + (i < cols - 1 ? 1 : 0)) * 4] - field[(at - (i > 0 ? 1 : 0)) * 4]) / run;
        field[a + 2] = (field[(at + down) * 4] - field[(at + up) * 4]) / run;
        const below = down ? field[(at + down) * 4 + 3] - cell : -1e3;
        field[a + 3] = Math.max(lean * field[a], below);
      }
    }
  }
}
