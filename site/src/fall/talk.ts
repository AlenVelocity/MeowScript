import { Color, Group, MathUtils, type ShaderMaterial } from "three";
import type { Fall, Place } from "./fall";
import type { Letters, Piece } from "./letters";

const { clamp, smoothstep } = MathUtils;
/** How far away the words are. The cat is nearer. */
const DEEP = 10.5;

/** Past the end, and back. */
const over = (f: number) => 1 + 2.6 * (f - 1) ** 3 + 1.6 * (f - 1) ** 2;

/** A word a person would use, until a cat has been through it. */
class Word {
  readonly group = new Group();
  private readonly was: { pieces: Piece[]; width: number };
  private readonly is: { pieces: Piece[]; width: number };

  constructor(letters: Letters, was: string, is: string, plain: ShaderMaterial, coral: ShaderMaterial, private readonly seed: number) {
    this.was = letters.spell(was, plain);
    this.is = letters.spell(is, coral);
    for (const { holder } of [...this.was.pieces, ...this.is.pieces]) this.group.add(holder);
  }

  /** `u` is 0 when it is in the middle of the screen, and `side` is the side the cat comes at it from. */
  update(fall: Fall, u: number, side: number, x: number, middle: number, hit: number, t: number) {
    const { width, height } = fall.stage, { group } = this;
    // It hurries in, takes its time while it can be read, and hurries off.
    const y = middle - 0.34 * u - 0.6 * u ** 3;
    group.visible = y > -0.3 && y < 1.35;
    if (!group.visible) return;
    const k = fall.unit(DEEP), wide = width * (fall.portrait ? 0.88 : 0.54) * k, tall = height * (fall.portrait ? 0.13 : 0.19) * k, sway = fall.still ? 0 : 1;
    fall.point(x * width, y * height, DEEP, group.position);
    group.position.y += Math.sin(t * 0.9 + this.seed * 2) * 0.05 * sway;
    group.rotation.set((y - 0.5) * 0.5 + 0.06, -side * 0.24 + Math.sin(t * 0.5 + this.seed) * 0.04 * sway, (side * (0.5 - y)) * 0.12 + Math.sin(t * 0.6 + this.seed * 3) * 0.02 * sway);
    const before = Math.min(wide / this.was.width, tall), after = Math.min(wide / this.is.width, tall);

    this.was.pieces.forEach(({ holder, x: at }, i) => {
      const far = clamp(0.5 - (side * at) / this.was.width, 0, 1), f = clamp((u - hit - far * 0.1) / 0.62, 0, 1), r = ((i + 1) * 0.618 + this.seed * 0.37) % 1;
      holder.visible = f < 1;
      const way = -side * (0.5 + far * 0.7) + (r - 0.5) * 0.9;
      holder.position.set(at * before + way * f * 11, (f * (2.4 + r * 3) - f * f * 5) * 1.5, f * (2 + r * 5.5));
      holder.rotation.set(f * (5 + r * 7), f * (r - 0.5) * 9, f * way * 6);
      holder.scale.setScalar(before);
    });
    this.is.pieces.forEach(({ holder, x: at }) => {
      const far = clamp(0.5 - (side * at) / this.is.width, 0, 1), f = clamp((u - hit - 0.05 - far * 0.15) / 0.22, 0, 1), e = over(f);
      holder.visible = f > 0;
      holder.position.set(at * after, (1 - e) * -0.9, (1 - f) * -1.5);
      holder.rotation.set((1 - e) * -2.6, 0, (1 - e) * side * 0.5);
      holder.scale.setScalar(after * smoothstep(f, 0, 0.35));
    });
  }
}

/** The words the cat falls through on its way down. */
export class Talk {
  readonly group = new Group();
  private readonly words: Word[];

  constructor(letters: Letters, words: { was: string; is: string }[]) {
    const plain = letters.dye("#fff6ea", "#8caee0"), coral = letters.dye("#ff5a34", "#f3a58f");
    this.words = words.map(({ was, is }, i) => new Word(letters, was, is, plain, coral, i));
    this.group.add(...this.words.map((word) => word.group));
  }

  /** `at` says, for each of them, how far past the middle of the screen it is. */
  update(fall: Fall, at: (i: number) => number, t: number) {
    const { portrait } = fall;
    this.words.forEach((word, i) => {
      const side = i % 2 ? -1 : 1;
      word.update(fall, at(i), side, portrait ? 0.5 : 0.5 - side * 0.13, portrait ? 0.6 : 0.52, portrait ? -0.08 : -0.14, t);
    });
  }
}

const rest = new Color("#fff6ea"), hot = new Color("#ff5230");

/** Something you can press, in letters. The real button is on the page in the same place, and you can see through it. */
export class Ask {
  readonly group = new Group();
  private readonly word: { pieces: Piece[]; width: number };
  private readonly dye: ShaderMaterial;
  private place: Place | null = null;
  private warm = 0;
  private down = 0;
  /** Seconds since it was pressed and fell off, or since it came back. */
  private since = 9;
  private fell = false;

  constructor(letters: Letters, private readonly el: HTMLElement) {
    this.dye = letters.dye("#fff6ea", "#8caee0");
    this.word = letters.spell(el.textContent ?? "", this.dye);
    for (const { holder } of this.word.pieces) this.group.add(holder);
    el.addEventListener("click", this.drop);
  }

  leave() {
    this.el.removeEventListener("click", this.drop);
  }

  private readonly drop = () => {
    this.fell = true;
    this.since = 0;
  };

  measure(fall: Fall) {
    if (this.el.isConnected) this.place = fall.place(this.el);
  }

  update(fall: Fall, dt: number, t: number) {
    const { place, group, el, word } = this;
    if (!place) return;
    const { stage, still } = fall, y = place.y - fall.scroll, sway = still ? 0 : 1;
    this.since += dt;
    if (this.fell && (still || (this.since > 1.4 && fall.scroll < 12))) {
      this.fell = false;
      this.since = still ? 9 : 0;
    }
    group.visible = y > -place.h && y < stage.height + place.h;
    if (!group.visible) return;
    const ease = still ? 1 : 1 - Math.exp(-dt * 14), k = fall.unit(DEEP), size = Math.min((place.w * 0.84 * k) / word.width, place.h * 0.56 * k);
    this.warm += ((el.matches(":hover, :focus-visible") ? 1 : 0) - this.warm) * ease;
    this.down += ((el.matches(":active") ? 1 : 0) - this.down) * ease;
    this.dye.uniforms.uColor.value.copy(rest).lerp(hot, this.warm);
    fall.point(place.x, y, DEEP, group.position);
    group.quaternion.copy(stage.camera.quaternion);
    group.rotateX(0.1 + Math.sin(t * 0.8) * 0.03 * sway);
    group.rotateY(Math.sin(t * 0.55) * 0.07 * sway);
    group.scale.setScalar(size * (1 + 0.07 * this.warm - 0.1 * this.down));
    word.pieces.forEach(({ holder, x }, i) => {
      const wave = Math.sin(t * (1.3 + this.warm * 5) - i * 0.8) * (0.025 + 0.07 * this.warm) * sway, r = ((i + 1) * 0.618) % 1;
      const f = Math.max(0, this.since - i * 0.045);
      if (this.fell) {
        holder.position.set(x + (r - 0.5) * f * 2, f * 1.4 - f * f * 11, f * r * 3);
        holder.rotation.set(f * (3 + r * 5), f * (r - 0.5) * 6, f * (r - 0.5) * 9);
      } else {
        const e = over(clamp(f / 0.5, 0, 1));
        holder.position.set(x, wave - (1 - e) * 3, 0);
        holder.rotation.set(0, 0, wave * 0.5);
      }
    });
  }
}
