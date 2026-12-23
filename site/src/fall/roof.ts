import { Group, MathUtils, Vector3 } from "three";
import { EYE, Pile, top, type Goods } from "./boxes";
import type { Act, Fall, Place, Section } from "./fall";
import { Landing } from "./landing";

const { lerp, smoothstep } = MathUtils;

/** The roof again, with a pile of boxes to look through. Nobody scrolled the cat here, so it drops in, and it lands on its feet. */
export class Roof implements Act {
  private readonly group = new Group();
  private readonly pile: Pile;
  private ledge: Place | null = null;
  private readonly landing = new Landing();
  private readonly spot = new Vector3();
  private readonly lid = new Vector3();
  /** What it lands on, and how much nearer that is than the roof was. */
  private floor = -EYE;
  private near = 1;
  private moon: Vector3 | null = null;

  constructor(fall: Fall, goods: Goods) {
    this.pile = new Pile(goods);
    this.group.add(this.landing.shade, this.pile.group);
    fall.stage.scene.add(this.group);
  }

  set onLand(tell: () => void) {
    this.landing.onLand = tell;
  }

  leave(fall: Fall) {
    this.pile.settle();
    fall.stage.scene.remove(this.group);
    this.landing.dispose();
  }

  sections(): Section[] {
    return [{ name: "night", from: -1 }];
  }

  settle() {
    this.pile.settle();
  }

  measure(fall: Fall) {
    // Standing up, the moon would be behind the menu.
    const tan = Math.tan((fall.lens * Math.PI) / 360);
    this.moon = fall.portrait ? new Vector3(0.56 * tan * fall.stage.camera.aspect, 0.46 * tan, -1).applyAxisAngle(new Vector3(1, 0, 0), (-5 * Math.PI) / 180).normalize() : null;
    const ledge = document.querySelector("[data-ledge]");
    this.ledge = ledge && fall.portrait ? fall.place(ledge) : null;
    this.pile.measure(fall);
  }

  title() {
    return "Download";
  }

  write(fall: Fall, text: string, now: number, quick: boolean) {
    const { letters, stage } = fall, depth = 42;
    letters.neon = true;
    letters.group.position.set(0, 2.5, -depth);
    letters.write(text, Math.min(2 * depth * Math.tan((fall.lens * Math.PI) / 360) * stage.camera.aspect * 0.86, 29), 5, 1, now, quick);
  }

  private pitch(fall: Fall) {
    const down = fall.portrait ? -5 : -4, { ledge } = this;
    if (!ledge) return down;
    // The sign has to stay above the box that is coming up. Once that has gone past, it looks straight at the ones below.
    const up = 1 - (ledge.y - ledge.h / 2 - fall.scroll) / fall.stage.height;
    return down - 13 * smoothstep(up, 0.35, 0.66) * (1 - smoothstep(up, 0.86, 1.4));
  }

  step(fall: Fall, dt: number, t: number) {
    const { cat } = fall, { ledge } = this;
    fall.give = 0.5;
    if (this.moon) Object.assign(fall.stage.dome.u.uMoon.value, { x: this.moon.x, y: this.moon.y, z: this.moon.z });
    fall.look(this.pitch(fall), t);
    const across = fall.portrait ? 0.02 : 0.17;
    const depth = fall.portrait ? 11.5 : 10.4;
    this.spot.set(Math.sin(across) * depth, -EYE, -Math.cos(across) * depth);
    this.floor = -EYE;
    this.near = 1;
    if (ledge) {
      // On a phone the box comes up over the roof, and the cat gets on it. It is as big on the screen as it was.
      top(fall, ledge, this.lid);
      const on = smoothstep(this.lid.y, -EYE - 1.2, -EYE + 0.2);
      this.near = lerp(1, -this.lid.z / -this.spot.z, on);
      this.spot.multiplyScalar(this.near);
      this.floor = Math.max(-EYE * this.near, this.lid.y);
    }
    cat.size = (fall.portrait ? 0.9 : 1) * this.near;
    if (fall.jumping) this.landing.start(t, fall.still ? 0 : 13);
    this.landing.fall(fall, dt, t);
    cat.heading = -0.42;
    cat.roll = 0;
    cat.at.set(this.spot.x + fall.pushed.x, 0, this.spot.z);
    this.landing.put(fall, this.floor, this.near, dt, t);
    this.pile.update(fall);
  }
}
