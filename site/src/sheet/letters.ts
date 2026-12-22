// Lettering that is part of the sheet. A line on the page is one row of texels here, so a word is
// a small picture that is as wide as it looks and only a few dozen rows high. Changing a word means
// rewriting those rows, which is cheap enough to do while it is moving.

export interface Style {
  font: string;
  weight: number;
  /** CSS font-stretch, for the width axis. */
  stretch: string;
  spacing: number;
  /** The size to set it at, or null to make it as big as the box allows. */
  size: number | null;
}

let canvas: HTMLCanvasElement | null = null;

function context(columns: number, rows: number): CanvasRenderingContext2D | null {
  canvas ??= document.createElement("canvas");
  if (canvas.width < columns) canvas.width = columns;
  if (canvas.height < rows) canvas.height = rows;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, columns, rows);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  return ctx;
}

function setFont(ctx: CanvasRenderingContext2D, style: Style, size: number): void {
  ctx.font = `${style.weight} ${size}px ${style.font}`;
  if ("fontStretch" in ctx) ctx.fontStretch = style.stretch as CanvasFontStretch;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${style.spacing * size}px`;
}

/** How wide the narrower cuts of the font are next to the normal one. */
const NARROWER: Record<string, number> = { "semi-condensed": 0.9, condensed: 0.8 };

/** Safari's canvas can neither condense a font nor space its letters. This is how wide the text
 *  should be there too, and it gets squeezed to that when it is drawn. */
function widthOf(ctx: CanvasRenderingContext2D, text: string, style: Style, size: number): number {
  let width = ctx.measureText(text).width;
  if (!("fontStretch" in ctx)) width *= NARROWER[style.stretch] ?? 1;
  if (!("letterSpacing" in ctx)) width += text.length * style.spacing * size;
  return width;
}

/** Words broken over as many lines as gets them biggest, in a box of the given shape. A line break
 *  in the text is kept. */
function fit(ctx: CanvasRenderingContext2D, text: string, style: Style, width: number, height: number, most: number) {
  setFont(ctx, style, 100);
  const cut = text.lastIndexOf("\n");
  const above = cut < 0 ? [] : text.slice(0, cut).split("\n");
  const words = text.slice(cut + 1).split(/\s+/).filter(Boolean);
  const measure = (s: string) => widthOf(ctx, s, style, 100) / 100;
  let best = { size: 0, lines: [text] };
  for (let count = 1; count <= Math.max(1, most - above.length); count++) {
    // The narrowest column that still needs only `count` lines.
    let low = Math.max(...words.map(measure));
    let high = measure(words.join(" "));
    let lines: string[] = [];
    const wrap = (limit: number) => {
      const out: string[] = [];
      for (const word of words) {
        const longer = out.length ? `${out[out.length - 1]} ${word}` : word;
        if (out.length && measure(longer) <= limit) out[out.length - 1] = longer;
        else out.push(word);
      }
      return out;
    };
    for (let i = 0; i < 12; i++) {
      const middle = (low + high) / 2;
      if (wrap(middle).length <= count) high = middle;
      else low = middle;
    }
    lines = [...above, ...wrap(high)];
    const hangs = /[gjpqy,;]/.test(lines[lines.length - 1]) ? 0.2 : 0;
    const size = Math.min(width / Math.max(...lines.map(measure)), height / (0.74 + hangs + (lines.length - 1) * 0.92));
    if (size > best.size * 1.12) best = { size, lines };
  }
  return best;
}

/** Letters fewer lines high than this can't be read. */
const LEGIBLE = 7;

/** The same, without as much of the end as it takes to be legible. Short lines are kept whole. */
function fitLegibly(ctx: CanvasRenderingContext2D, text: string, style: Style, region: Region, most: number, pitch: number) {
  let best = fit(ctx, text, style, region.width, region.height, most);
  let rest = [...text];
  while (style.size === null && best.size < pitch * LEGIBLE && rest.length > 20) {
    rest = [...rest.slice(0, Math.floor(rest.length * 0.9)).join("").replace(/[\s…]+$/, "")];
    best = fit(ctx, `${rest.join("")}…`, style, region.width, region.height, most);
  }
  return best;
}

export interface Region {
  /** Page pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Raster {
  /** Texel columns per page pixel. */
  scale: number;
  /** Distance between lines. */
  pitch: number;
}

/** The rows a region covers: the number of the first line, and how many. */
export function rowsOf(region: Region, pitch: number): [number, number] {
  const first = Math.floor(region.y / pitch);
  return [first, Math.ceil((region.y + region.height) / pitch) - first + 1];
}

/** How much of the width of a box some text would take up. */
export function reach(text: string, style: Style, region: Region, pitch: number, most: number): number {
  const ctx = context(1, 1);
  if (!ctx) return region.width;
  const biggest = fitLegibly(ctx, text, style, region, most, pitch);
  const size = Math.min(biggest.size, style.size ?? Infinity);
  setFont(ctx, style, size);
  return Math.min(region.width, Math.max(...biggest.lines.map((line) => widthOf(ctx, line, style, size))));
}

/** How finely each line is looked at before deciding how thick it is. */
const FINE = 4;

/** Text in `region`, as rows of thickness. */
export function lettering(text: string, style: Style, region: Region, raster: Raster, most: number): Uint8Array {
  const { scale, pitch } = raster;
  const columns = Math.ceil(region.width * scale);
  const [first, rows] = rowsOf(region, pitch);
  const out = new Uint8Array(columns * rows);
  if (columns < 1) return out;
  const ctx = context(columns, rows * FINE);
  if (!ctx || !text.trim()) return out;
  const biggest = fitLegibly(ctx, text, style, region, most, pitch);
  const size = Math.min(biggest.size, style.size ?? Infinity);
  const { lines } = biggest;
  setFont(ctx, style, size);
  // From here the canvas is in page pixels, squashed so that each line on the page is FINE rows.
  ctx.setTransform(scale, 0, 0, FINE / pitch, 0, (region.y / pitch - first + 0.5) * FINE);
  // Fitted lettering hangs from the top of its box, and what is left over is for the cat.
  const last = style.size === null ? size * (0.74 + (lines.length - 1) * 0.92) : region.height - size * 0.2;
  lines.forEach((line, i) => {
    // Shifted by the space in front of the first letter, so that the letters line up.
    const { width, actualBoundingBoxLeft } = ctx.measureText(line);
    ctx.save();
    if (width > 0) ctx.scale(widthOf(ctx, line, style, size) / width, 1);
    ctx.fillText(line, actualBoundingBoxLeft, last - (lines.length - 1 - i) * size * 0.92);
    ctx.restore();
  });
  const pixels = ctx.getImageData(0, 0, columns, rows * FINE).data;
  // Safari says there is no such space, so what is left of it is skipped here.
  let start = 0;
  const blank = (c: number) => {
    for (let f = 0; f < rows * FINE; f++) if (pixels[(f * columns + c) * 4] > 127) return false;
    return true;
  };
  while (start < columns && blank(start)) start++;
  const at = (c: number, f: number) => (c + start < columns ? pixels[(f * columns + c + start) * 4] : 0);
  for (let c = 0; c < columns; c++) {
    // Where the last stroke going down this column ended.
    let ended = -1;
    for (let r = 0; r < rows; r++) {
      let sum = 0;
      for (let f = r * FINE; f < (r + 1) * FINE; f++) sum += at(c, f);
      out[r * columns + c] = sum / FINE;
    }
    for (let f = 1; f < rows * FINE; f++) {
      const inked = at(c, f) > 127;
      if (inked === at(c, f - 1) > 127) continue;
      if (!inked) {
        ended = f;
        continue;
      }
      // The gap in an e, or under the dot of an i, can be thinner than a line. It gets a whole one
      // to itself, or at this size a c is an o.
      if (ended > 0 && f - ended < FINE * 2) out[Math.floor((ended + f) / 2 / FINE) * columns + c] = 0;
    }
  }
  return out;
}
