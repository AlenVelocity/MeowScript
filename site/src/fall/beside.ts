import { MathUtils, Vector3 } from "three";
import { EYE } from "./boxes";
import type { Act, Fall, Section } from "./fall";
import { Landing } from "./landing";
import type { SceneName } from "./scenes";
import { Way } from "./way";

const { clamp, lerp, smoothstep } = MathUtils;
const all: SceneName[] = ["dawn", "sky", "dusk", "night"];
/** How far away the cat is while there is nothing under it. */
const NEAR = 7.5;
/** How far down the screen it lands. */
const FLOOR = 0.82;

/** Something long to read, with the fall going past the edge of it. It goes as far as you have read, and there is a roof at the end. */
export class Beside implements Act {
  private long = 1;
  /** How much of the left of the sky is behind the edge of the page. */
  private edge = 0;
  private readonly way = new Way([
    { at: 0, x: 0.5, y: 0.2, pose: "spread", heading: -0.6, tilt: 0.6, roll: 0.2 },
    { at: 0.2, x: 0.5, y: 0.34, pose: "reach", heading: -0.3, tilt: 0.7, roll: 0.4 },
    { at: 0.4, x: 0.5, y: 0.44, pose: "loll", heading: -0.4, tilt: 0.1, roll: 2.9 },
    { at: 0.6, x: 0.5, y: 0.5, pose: "loll", heading: -0.1, tilt: 0.2, roll: 3.6 },
    { at: 0.8, x: 0.5, y: 0.46, pose: "spread", heading: -0.5, tilt: 0.4, roll: 6.4 },
    { at: 1, x: 0.5, y: 0.4, pose: "reach", heading: -0.42, tilt: 0.15, roll: 6.28 },
  ]);
  private readonly landing = new Landing();
  /** Whether it is on its way down to the roof, or on it. */
  private home = false;
  /** Where that left it, and how much of the way back up from there is still to go. */
  private low = 0;
  private behind = 0;
  private left = 0;
  private readonly ray = new Vector3();

  constructor(private readonly fall: Fall) {
    fall.stage.scene.add(this.landing.shade);
  }

  set onLand(tell: () => void) {
    this.landing.onLand = tell;
  }

  sections(): Section[] {
    return all.map((name, i) => ({ name, from: i ? (this.long * i) / 4 : -1 }));
  }

  measure(fall: Fall) {
    this.long = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    this.edge = fall.left > 0 ? 120 : 0;
  }

  title() {
    return "";
  }

  /** What a program printed goes up here too, if there is one going. */
  write(fall: Fall, text: string, now: number, quick: boolean) {
    const { letters, stage } = fall, depth = 42, k = (2 * depth * Math.tan((fall.lens * Math.PI) / 360)) / stage.height;
    letters.neon = fall.scene === "night";
    letters.group.position.set((this.edge / 2) * k, 4, -depth);
    letters.write(text, (stage.width - this.edge) * k * 0.88, 13, 4, now, quick);
  }

  step(fall: Fall, dt: number, t: number) {
    const { cat, stage } = fall, { width, height } = stage, read = clamp(fall.flow / this.long, 0, 1), sway = fall.still ? 0 : 1;
    // On long pages, start the approach when the cat reaches out its paws at 90%.
    // Short pages still use the whole scroll for the fall.
    const screen = Math.min(height, this.long / 6), before = this.left;
    const approach = 1.4, end = Math.min(this.long, this.long * 0.9 + approach * screen);
    this.left = (end - fall.flow) / screen;
    const near = 1 - smoothstep(this.left, 0.5, approach);
    fall.give = 1 - this.edge / width;
    fall.look(fall.scene === "night" ? lerp(4, -4, near) : 0.6, t);
    this.way.go(end < this.long ? lerp(read, 1, near) : read);
    this.way.hold(cat, 5);
    if (cat.asleep) cat.hold("loll", 2.6);

    // It gets further away on the way to the roof without getting any smaller, so there is nothing to see until it lands.
    const x = this.way.now.x * (width + this.edge), y = this.way.now.y * height;
    const down = fall.point(x, FLOOR * height, 1, this.ray).sub(stage.camera.position).y, far = lerp(NEAR, clamp(EYE / Math.max(0.05, -down), 4, 14), near);
    const whole = this.edge ? (width - this.edge * 0.7) * 0.8 : Math.min(width * 0.62, height * 0.34);
    cat.size = (whole * fall.unit(far)) / 2.9;
    fall.point(x, y, far, cat.at).add(fall.pushed);
    cat.at.y += Math.sin(t * 1.15) * 0.07 * sway;
    cat.at.x += Math.sin(t * 0.73) * 0.05 * sway;

    const { landing } = this, home = this.left < (this.home ? 0.75 : 0.45);
    landing.shade.visible = fall.scene === "night";
    if (fall.jumping || home !== this.home) {
      if (home) landing.start(t, fall.jumping && before < 1 ? 0 : Math.max(0.01, landing.over(fall, -EYE) / cat.size));
      this.behind = fall.jumping ? 0 : this.low - cat.at.y;
      this.home = home;
    }
    if (home) {
      cat.roll = this.way.now.roll;
      landing.fall(fall, dt, t);
      landing.put(fall, -EYE, cat.size, dt, t);
    } else {
      this.behind *= Math.exp(-dt * 5);
      cat.at.y += this.behind;
      landing.dim(fall, -EYE);
    }
    this.low = cat.at.y;
  }

  leave() {
    this.fall.stage.scene.remove(this.landing.shade);
    this.landing.dispose();
  }
}
