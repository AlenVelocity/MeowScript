import { MathUtils } from "three";
import type { Act, Fall, Section } from "./fall";

const UP = 14;

/** Out here there is no up, so the sign goes round what it is looking at. The cat is the zero. */
export class Lost implements Act {
  private at = { x: 0, y: 0, w: 1 };

  sections(): Section[] {
    return [{ name: "space", from: -1 }];
  }

  measure(fall: Fall) {
    const el = document.querySelector("[data-zero]");
    if (el) this.at = fall.place(el);
  }

  title() {
    return `4${"\u00a0".repeat(4)}4`;
  }

  write(fall: Fall, text: string, now: number, quick: boolean) {
    const { letters, stage, portrait } = fall, depth = 42, tan = Math.tan((fall.lens * Math.PI) / 360);
    letters.neon = false;
    letters.write(text, 2 * depth * tan * stage.camera.aspect * (portrait ? 0.92 : 0.8), 13, 1, now, quick);
    letters.group.rotation.x = MathUtils.degToRad(UP);
    letters.group.position.set(0, tan * depth * 0.2 - letters.tall / 2, -depth).applyQuaternion(letters.group.quaternion);
  }

  step(fall: Fall, _dt: number, t: number) {
    const { cat } = fall, sway = fall.still ? 0 : 1;
    fall.give = 1;
    fall.look(UP, t);
    cat.heading = -0.5;
    cat.tilt = 0.2;
    cat.roll = 0.32 + t * 0.35 * sway;
    cat.hold("loll", 5);
    cat.size = (this.at.w * fall.unit(7.5)) / 2.9;
    fall.point(this.at.x, this.at.y - fall.scroll, 7.5, cat.at).add(fall.pushed);
    cat.at.y += Math.sin(t * 1.15) * 0.07 * sway;
  }

  leave(fall: Fall) {
    fall.letters.group.quaternion.identity();
  }
}
