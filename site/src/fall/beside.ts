import { MathUtils } from "three";
import type { Act, Fall, Section } from "./fall";
import type { SceneName } from "./scenes";
import { Way } from "./way";

const all: SceneName[] = ["dawn", "sky", "dusk", "night"];

/** Something long to read, with the fall going past the edge of it. It goes as far as you have read. */
export class Beside implements Act {
  private long = 1;
  /** How much of the left of the sky is behind the edge of the page. */
  private edge = 0;
  private readonly way = new Way([
    { at: 0, x: 0.5, y: 0.2, pose: "spread", heading: -0.6, tilt: 0.6, roll: 0.2 },
    { at: 0.2, x: 0.5, y: 0.34, pose: "reach", heading: -0.3, tilt: 0.7, roll: 0.4 },
    { at: 0.4, x: 0.5, y: 0.44, pose: "loll", heading: -0.4, tilt: 0.1, roll: 2.9 },
    { at: 0.6, x: 0.5, y: 0.52, pose: "loll", heading: -0.1, tilt: 0.2, roll: 3.6 },
    { at: 0.8, x: 0.5, y: 0.6, pose: "spread", heading: -0.5, tilt: 0.4, roll: 6.4 },
    { at: 1, x: 0.5, y: 0.7, pose: "spread", heading: -0.75, tilt: 0, roll: 6.6 },
  ]);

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

  step(fall: Fall, _dt: number, t: number) {
    const { cat, stage } = fall, { width, height } = stage, read = MathUtils.clamp(fall.flow / this.long, 0, 1), sway = fall.still ? 0 : 1;
    fall.give = 1 - this.edge / width;
    fall.look(fall.scene === "night" ? 4 : 0.6, t);
    this.way.go(read);
    this.way.hold(cat, 5);
    const { now } = this.way, whole = this.edge ? (width - this.edge * 0.7) * 0.8 : Math.min(width * 0.62, height * 0.34);
    cat.size = (whole * fall.unit(7.5)) / 2.9;
    fall.point(now.x * (width + this.edge), now.y * height, 7.5, cat.at).add(fall.pushed);
    cat.at.y += Math.sin(t * 1.15) * 0.07 * sway;
    cat.at.x += Math.sin(t * 0.73) * 0.05 * sway;
  }

  leave() {}
}
