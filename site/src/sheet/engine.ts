// Runs the sheet: works out what is where on the page, keeps the drawn window over the viewport,
// and moves the cat, the sheet and the lettering along once a frame.
//
// The canvas is part of the page and scrolls with it, a margin taller than the viewport each way.
// It only moves when the viewport gets near its edge, so lettering in the lines and ordinary text
// never slide against each other.

import { voice } from "@/lib/voice";
import { Brain, type Spot } from "./brain";
import { Cat, type PoseName } from "./cat";
import { Cloth } from "./cloth";
import { reach, type Style } from "./letters";
import { Inscription, Marks, Tear } from "./marks";
import { Plotter, type Rgb } from "./plotter";

const LEAN = 0.9;
const STEPS_A_SECOND = 480;

interface Ripple {
  x: number;
  y: number;
  age: number;
  force: number;
}

export interface Entry {
  element: HTMLElement;
  most: number;
  text: string;
}

/** Everything that wants lettering, whether or not there is a sheet yet to write it on. */
const entries = new Map<HTMLElement, Entry>();
let engine: Engine | null = null;

export function register(element: HTMLElement, text: string, most: number): () => void {
  entries.set(element, { element, most, text });
  engine?.relayout();
  return () => {
    entries.delete(element);
    engine?.relayout();
  };
}

export function inscribe(element: HTMLElement, text: string): void {
  const entry = entries.get(element);
  if (!entry || entry.text === text) return;
  entry.text = text;
  engine?.rewrite(entry);
}

type TailWatcher = (path: string, x: number | null) => void;
let tailWatcher: TailWatcher | null = null;

/** The tail, where it hangs out from under the end of the sheet, in pixels from the hem, and how
 *  far across it is or is about to be. */
export function onTail(watch: TailWatcher): () => void {
  tailWatcher = watch;
  return () => {
    if (tailWatcher === watch) tailWatcher = null;
  };
}

export function theSheet(): Engine | null {
  return engine;
}

function colour(name: string): Rgb {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = Number.parseInt(value.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class Engine {
  private plotter: Plotter;
  private cloth!: Cloth;
  private marks!: Marks;
  private cat!: Cat;
  private brain!: Brain;
  private readonly written = new Map<HTMLElement, Inscription>();
  private spots: Spot[] = [];
  private roam: number | null = null;
  private ripples: Ripple[] = [];
  private width = 0;
  private view = 0;
  private margin = 0;
  private tall = 0;
  private top = 0;
  private hem = 1e9;
  private pitch = 8;
  private frame = 0;
  private last = 0;
  private stale = true;
  private entered = false;
  private pointer: { x: number; y: number; at: number; open: boolean } | null = null;
  private caret: { x: number; y: number; at: number } | null = null;
  private lastRipple = 0;
  private density = 1;
  private slow = 0;
  private previous = 0;
  /** Something about the lettering or the window has changed since the last drawing. */
  private dirty = true;
  private wasFlat = false;
  /** Steps of the cloth that are due but not yet taken. */
  private owed = 0;
  /** What the still drawing was last made for. */
  private posed: { spot: Spot | null; top: number } | null = null;
  /** On a phone it draws less often while nothing much is happening. */
  private readonly sparing = window.matchMedia("(pointer: coarse)").matches;
  private readonly cleanups: (() => void)[] = [];

  /** Returns null where it can't draw, and calls `giveUp` if that turns out later. */
  static start(canvas: HTMLCanvasElement, still: boolean, giveUp: () => void): Engine | null {
    const plotter = Plotter.create(canvas);
    if (!plotter) return null;
    engine = new Engine(canvas, plotter, still, giveUp);
    return engine;
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    plotter: Plotter,
    private readonly still: boolean,
    private readonly giveUp: () => void,
  ) {
    this.plotter = plotter;
    const on = <K extends keyof WindowEventMap>(name: K, run: (event: WindowEventMap[K]) => void, options?: AddEventListenerOptions) => {
      window.addEventListener(name, run, { passive: true, ...options });
      this.cleanups.push(() => window.removeEventListener(name, run, options));
    };
    on("pointermove", (event) => this.point(event));
    on("pointerdown", (event) => {
      this.point(event);
      if (event.button !== 0 || !this.pointed) return;
      this.ripple(event.clientX, event.clientY + window.scrollY, 0.7);
      this.brain?.tease();
    });
    on("scroll", () => this.still && this.wake());
    on("resize", () => this.relayout());
    // Nothing here runs in a hidden tab, so nothing would tell it to stop purring.
    const hush = () => document.hidden && voice.purr(false);
    document.addEventListener("visibilitychange", hush);
    this.cleanups.push(() => document.removeEventListener("visibilitychange", hush));
    document.addEventListener("pointerleave", this.unpoint);
    this.cleanups.push(() => document.removeEventListener("pointerleave", this.unpoint));
    const lost = (event: Event) => {
      event.preventDefault();
      // The words are ordinary text again until there is something to draw them with.
      delete document.documentElement.dataset.sheet;
    };
    const restored = () => {
      const next = Plotter.create(canvas);
      if (!next) return;
      this.plotter = next;
      this.width = 0;
      this.relayout();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    const watcher = new ResizeObserver(() => this.relayout());
    watcher.observe(document.body);
    this.cleanups.push(() => {
      watcher.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
    });
    this.frame = requestAnimationFrame(this.tick);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.cleanups.forEach((undo) => undo());
    this.plotter.dispose();
    voice.purr(false);
    if (engine === this) engine = null;
  }

  // ---------------------------------------------------------------- what the page tells it

  relayout(): void {
    this.stale = true;
    if (this.still) this.wake();
  }

  /** A still drawing is only looked at again when there is a reason to. */
  private wake(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(this.tick);
  }

  rewrite(entry: Entry): void {
    const inscription = this.written.get(entry.element);
    if (!inscription) return this.relayout();
    inscription.rewrite(entry.text, styleOf(entry.element), this.marks.scale, this.pitch, this.still);
    this.refresh(inscription.first, inscription.rows);
    if (this.still) this.relayout();
  }

  /** Something was printed. The sheet jumps where it came from. */
  ripple(x: number, y: number, force = 1): void {
    const now = performance.now();
    if (this.still || now - this.lastRipple < 320) return;
    this.lastRipple = now;
    this.ripples.push({ x, y, age: 0, force });
    if (this.ripples.length > 4) this.ripples.shift();
  }

  /** Something was purred. */
  purr(): void {
    this.brain?.please(1.6);
  }

  typing(x: number, y: number): void {
    this.caret = { x, y: y + window.scrollY, at: performance.now() };
  }

  runLaps(): void {
    if (!this.still) this.brain?.startLaps();
  }

  calm(): void {
    this.brain?.calm();
    for (const tear of this.marks?.tears ?? []) tear.heal();
    if (this.still && this.marks) {
      this.marks.tears = [];
      this.relayout();
    }
  }

  /** Another page. */
  arrive(): void {
    if (this.marks) this.marks.tears = [];
    this.caret = null;
    this.brain?.arrive();
    this.relayout();
  }

  /** Four claws through `word`, which is about to be written on this element. */
  scratch(element: HTMLElement, word: string): void {
    if (!this.marks) return;
    const box = this.boxOf(element);
    box.width = reach(word, styleOf(element), box, this.pitch, entries.get(element)?.most ?? 1);
    const width = Math.min(box.width * 0.6, 640);
    const tear = new Tear(
      { x: box.x + (box.width - width) * 0.6, y: box.y - box.height * 0.12, width, height: box.height * 1.3 },
      Math.max(6, Math.min(15, box.width / 90)),
    );
    if (this.still) tear.finish();
    this.marks.tears = [tear];
    this.refresh(Math.floor(tear.region.y / this.pitch), Math.ceil(tear.region.height / this.pitch) + 1);
    if (!this.still) this.brain.hiss();
    else this.relayout();
  }

  private point(event: PointerEvent): void {
    const over = event.target instanceof Element ? event.target : null;
    const open = !over?.closest("[data-clear], a, button, input, select, textarea");
    this.pointer = { x: event.clientX, y: event.clientY, at: performance.now(), open };
  }

  /** The pointer, if it is over open sheet. The page may have moved under it since it did. */
  private get pointed() {
    const { pointer } = this;
    return pointer?.open && pointer.y + window.scrollY < this.hem ? pointer : null;
  }

  private readonly unpoint = () => {
    this.pointer = null;
  };

  // ---------------------------------------------------------------- measuring the page

  private boxOf(element: Element) {
    const box = element.getBoundingClientRect();
    return { x: box.left, y: box.top + window.scrollY, width: box.width, height: box.height };
  }

  private build(width: number, view: number): void {
    const small = width < 720;
    this.width = width;
    this.view = view;
    this.pitch = small ? 6 : 8;
    this.margin = small ? 200 : 160;
    this.tall = view + this.margin * 2;
    this.density = Math.min(window.devicePixelRatio || 1, 2, this.plotter.limit / Math.max(width, this.tall));
    this.cloth = new Cloth(width, this.tall + 200, small ? 4 : 5);
    this.marks = new Marks(this.density, this.pitch);
    this.marks.resize(width, this.tall);
    this.written.clear();
    const size = small ? 0.84 : Math.min(1.85, Math.max(1.25, width / 800));
    if (this.cat) this.cat.size = size;
    else {
      this.cat = new Cat(size);
      this.brain = new Brain(this.cat);
      this.brain.onLand = (x, y, force) => {
        this.lastRipple = 0;
        this.ripple(x, y, force * 1.4);
        voice.thump();
      };
    }
    this.sizeCanvas();
    this.posed = null;
    this.top = -1e6;
  }

  private sizeCanvas(): void {
    const { canvas, density } = this;
    canvas.width = Math.round(this.width * density);
    canvas.height = Math.round(this.tall * density);
    canvas.style.width = `${this.width}px`;
    canvas.style.height = `${this.tall}px`;
    this.plotter.settings({
      pitch: this.pitch,
      lean: LEAN,
      hair: 0.34,
      width: this.width,
      density,
      ink: colour("--color-ink"),
      paper: colour("--color-paper"),
      under: colour("--color-under"),
    });
  }

  private layout(): void {
    const width = document.documentElement.clientWidth;
    const view = window.innerHeight;
    // A phone's toolbar changes the height as you scroll. That isn't worth starting over for.
    if (width !== this.width || Math.abs(view - this.view) > this.margin * 0.8) this.build(width, view);
    const { marks, pitch } = this;

    for (const [element, inscription] of this.written) {
      if (!entries.has(element)) {
        this.written.delete(element);
        marks.inscriptions.delete(inscription);
      }
    }
    for (const entry of entries.values()) {
      const box = this.boxOf(entry.element);
      let inscription = this.written.get(entry.element);
      const same =
        inscription && inscription.region.x === box.x && Math.abs(inscription.region.y - box.y) < 0.5 && inscription.region.width === box.width && inscription.region.height === box.height;
      if (same) continue;
      if (!inscription) {
        inscription = new Inscription(entry.element, entry.most);
        this.written.set(entry.element, inscription);
      }
      inscription.text = entry.text;
      inscription.place(box, styleOf(entry.element), marks.scale, pitch);
    }
    marks.inscriptions.clear();
    for (const inscription of this.written.values()) marks.inscriptions.add(inscription);

    const shown = (element: Element) => element.getClientRects().length > 0;
    marks.clearings = [...document.querySelectorAll<HTMLElement>("[data-clear]")].filter(shown).map((element) => {
      const box = this.boxOf(element);
      const pad = Number(element.dataset.clear) || 0;
      return { x: box.x - pad, y: box.y - pad * 0.5, width: box.width + pad * 2, height: box.height + pad };
    });
    marks.retaper();
    this.spots = [...document.querySelectorAll<HTMLElement>("[data-spot]")].filter(shown).map((element) => {
      const box = this.boxOf(element);
      return {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        pose: element.dataset.spot as PoseName,
        hang: "hang" in element.dataset,
        right: "right" in element.dataset,
      };
    });
    const edge = this.spots.find((spot) => spot.hang);
    if (edge) tailWatcher?.("", edge.x - 172 * this.cat.size);
    const roam = document.querySelector("[data-roam]");
    this.roam = roam && shown(roam) ? this.boxOf(roam).x : null;
    const hem = document.querySelector("[data-hem]");
    this.hem = hem ? this.boxOf(hem).y : 1e9;
    this.stale = false;
    this.top = -1e6;
  }

  /** Moves the drawn window over the viewport. Returns whether it had to. */
  private follow(): boolean {
    const scroll = window.scrollY;
    // A phone's toolbar may have gone since the canvas was made, which leaves less to spare.
    const slack = Math.max(10, this.margin * 0.75 - Math.max(0, window.innerHeight - this.view));
    const ideal = scroll - this.margin;
    if (Math.abs(ideal - this.top) < slack && this.top > -1e5) return false;
    const cell = this.cloth.cell;
    this.top = Math.round(ideal / cell) * cell;
    this.canvas.style.transform = `translate3d(0, ${this.top}px, 0)`;
    this.cloth.moveTo(this.top - cell * 2);
    this.marks.first = Math.floor(this.top / this.pitch) - 4;
    this.marks.compose();
    this.plotter.setMarks(this.marks.data, this.marks.columns, this.marks.rows);
    this.dirty = true;
    return true;
  }

  private refresh(first: number, rows: number): void {
    const [from, to] = this.marks.touched(first, rows);
    if (to <= from) return;
    this.dirty = true;
    this.marks.compose(from, to);
    this.plotter.setMarks(this.marks.data, this.marks.columns, this.marks.rows, from, to);
  }

  // ---------------------------------------------------------------- once a frame

  private readonly swell = (x: number, y: number): number => {
    let sum = 0;
    for (const { x: rx, y: ry, age, force } of this.ripples) {
      const dx = x - rx;
      const dy = (y - ry) * 1.25;
      const far = age * 1050;
      const wide = 70 + age * 60;
      const near = far - wide;
      const d2 = dx * dx + dy * dy;
      if (d2 > (far + wide) * (far + wide) || (near > 0 && d2 < near * near)) continue;
      const q = (Math.sqrt(d2) - far) / wide;
      const bump = 1 - q * q;
      if (bump > 0) sum += force * 20 * Math.exp(-age * 2.1) * bump * bump;
    }
    return sum;
  };

  private readonly tick = (now: number) => {
    this.frame = this.still ? 0 : requestAnimationFrame(this.tick);
    // Nobody can see a page that has no width.
    if (this.plotter.lost || document.documentElement.clientWidth === 0) return;
    try {
      this.show(now);
      document.documentElement.dataset.sheet = "on";
    } catch (error) {
      // The words are see-through while the sheet shows them, so a broken sheet has to go.
      console.error(error);
      this.dispose();
      this.giveUp();
    }
  };

  private show(now: number): void {
    if (!this.still) this.pace((now - this.previous) / 1000);
    this.previous = now;
    if (this.stale) this.layout();
    const moved = this.follow();
    // Breathing doesn't need every frame a fast screen has to offer.
    const resting = !this.still && !moved && !this.dirty && this.brain.idle && this.ripples.length === 0;
    if (resting && now - this.last < (this.sparing ? 30 : 15)) return;
    const dt = Math.min(0.04, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    let changed = true;
    if (this.still) changed = this.pose();
    else this.live(dt, now);
    // With the cat elsewhere there is nothing to draw again.
    if (this.dirty || (changed && (!this.cloth.flat || !this.wasFlat || this.ripples.length > 0))) {
      this.plotter.draw(this.cloth, { top: this.top, firstLine: this.marks.first, lineCount: this.marks.rows, hem: this.hem });
    }
    this.wasFlat = this.cloth.flat && this.ripples.length === 0;
    this.dirty = false;
    this.hangTail();
  }

  private live(dt: number, now: number): void {
    const { cat, brain, cloth, marks } = this;
    for (const inscription of marks.inscriptions) {
      if (!inscription.changing) continue;
      inscription.advance(dt, marks.scale);
      this.refresh(inscription.first, inscription.rows);
    }
    for (const tear of marks.tears) {
      if (!tear.changing) continue;
      tear.advance(dt);
      this.refresh(Math.floor(tear.region.y / this.pitch), Math.ceil(tear.region.height / this.pitch) + 1);
    }
    marks.tears = marks.tears.filter((tear) => !tear.gone);

    const scroll = window.scrollY;
    if (!this.entered) {
      this.entered = true;
      // The first thing it does is walk under whatever is written at the top of the page.
      const title = [...marks.inscriptions].find((i) => i.region.y < scroll + this.view * 0.5 && i.region.y + i.region.height > scroll);
      const y = title ? title.region.y + title.region.height + 18 : scroll + this.view * 0.5;
      brain.enter({ x: this.width * 0.4, y });
    }
    const pointer = this.pointed && now - this.pointed.at < 6000 ? this.pointed : null;
    brain.update(dt, {
      // As far as it knows, the world ends where the sheet does.
      view: { top: scroll, height: Math.max(this.view * 0.3, Math.min(this.view, this.hem - scroll)), width: this.width },
      spots: this.spots,
      roam: this.roam,
      pointer: pointer && { x: pointer.x, y: pointer.y + scroll, still: (now - pointer.at) / 1000 },
      caret: this.caret && now - this.caret.at < 4000 ? this.caret : null,
    });
    cat.move(dt);
    voice.purr(cat.purr > 0.3);
    cloth.lift();
    cat.press(cloth);
    // The same number of steps a second, however often the screen asks.
    this.owed = Math.min(8, this.owed + dt * STEPS_A_SECOND);
    cloth.step(Math.floor(this.owed));
    this.owed %= 1;
    for (const ripple of this.ripples) ripple.age += dt;
    this.ripples = this.ripples.filter((r) => r.age < 1.7);
    if (!cloth.flat || !this.wasFlat || this.ripples.length > 0) cloth.measure(LEAN, this.ripples.length ? this.swell : null);
  }

  /** The drawing people get if they asked for less motion: the cat already lying where it lies.
   *  Returns whether anything about it is different from last time. */
  private pose(): boolean {
    const { cat, cloth, marks } = this;
    for (const inscription of marks.inscriptions) inscription.advance(100, marks.scale);
    const top = window.scrollY;
    const middle = top + this.view * 0.55;
    const inView = this.spots.filter(({ y }) => y > top + 40 && y < top + this.view + 30);
    let [spot = null]: (Spot | null)[] = inView.sort((a, b) => Math.abs(a.y - middle) - Math.abs(b.y - middle));
    if (!spot && this.roam !== null) {
      // Beside what is being read, until that has mostly gone by.
      const before = this.posed?.spot;
      const where = before && before.x === this.roam ? (before.y - top) / this.view : 0;
      spot = before && where > 0.3 && where < 1 ? before : { x: this.roam, y: top + this.view * 0.8, pose: "sit" };
    }
    if (this.posed && this.posed.spot === spot && this.posed.top === this.top) return false;
    this.posed = { spot, top: this.top };
    cloth.clear();
    if (spot) {
      // It can't curl up without turning round first.
      cat.pose = spot.pose === "curl" ? "loaf" : spot.pose;
      cat.place(spot.x, spot.y, 0);
      cat.settle();
      cat.straighten = 4;
      cat.hang = spot.hang ? 1 : 0;
      // Long enough for the tail to come to rest.
      for (let i = 0; i < 90; i++) cat.move(1 / 30);
      cat.gaze = Math.PI / 2;
      cloth.lift();
      cat.press(cloth);
      cloth.step(96);
    }
    cloth.measure(LEAN, null);
    return true;
  }

  private hangTail(): void {
    if (!tailWatcher || this.hem > window.scrollY + this.view + 400) return;
    const { cat, hem } = this;
    const points = [cat.rump, ...cat.tail].map((p) => ({ x: p.x, y: p.y - hem }));
    if (points[points.length - 1].y <= 0) return tailWatcher("", null);
    // A disc on every point and a bar between each two, thinner towards the end. One outline
    // around the lot would cross itself while the tail is still dropping over the edge.
    const n = (value: number) => value.toFixed(1);
    let path = "";
    points.forEach((p, i) => {
      const r = (12.5 - (i / points.length) * 5) * cat.size;
      path += `M${n(p.x - r)} ${n(p.y)}a${n(r)} ${n(r)} 0 1 0 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-r * 2)} 0z`;
      const q = points[i + 1];
      if (!q) return;
      const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const x = (-(q.y - p.y) / d) * r;
      const y = ((q.x - p.x) / d) * r;
      path += `M${n(p.x + x)} ${n(p.y + y)}L${n(q.x + x)} ${n(q.y + y)}L${n(q.x - x)} ${n(q.y - y)}L${n(p.x - x)} ${n(p.y - y)}z`;
    });
    tailWatcher(path, cat.rump.x);
  }

  /** Draws fewer pixels if frames keep arriving late. */
  private pace(dt: number): void {
    this.slow = dt > 0.024 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow < 50 || this.density <= 1) return;
    this.slow = 0;
    this.density = Math.max(1, this.density - 0.5);
    this.sizeCanvas();
    this.dirty = true;
  }
}

function styleOf(element: HTMLElement): Style {
  const css = getComputedStyle(element);
  return {
    font: css.fontFamily,
    weight: Number(css.fontWeight),
    stretch: element.dataset.stretch ?? "normal",
    spacing: -0.02,
    size: "fit" in element.dataset ? null : Number.parseFloat(css.fontSize),
  };
}
