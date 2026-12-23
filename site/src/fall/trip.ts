import { Color, Group, MathUtils, Vector3, Vector4 } from "three";
import { voice } from "@/lib/voice";
import { cardboard, EYE, INK, parachute, shadow, stick, type Card, type Goods } from "./boxes";
import type { Act, Fall, Section } from "./fall";
import { tub } from "./light";
import { print } from "./print";
import { Ask, Talk } from "./talk";
import { Television } from "./television";
import { Way, type Key } from "./way";

const { clamp, lerp, smoothstep } = MathUtils;
const NAME = "MeowScript";
/** How far away the cat is while there is nothing under it. */
const NEAR = 7.5;
/** Where the camera ends up looking. */
const DOWN = -7;
/** Screens on either side of a change of sky while the camera turns. */
const TURN = 0.36;
/** What part of the way through the night it has to be before it lands by itself. */
const LAND = 1.42;
/** Seconds from the first impact. */
const SWITCH = 1.46, HELLO = 2.5, SIGN = 3;
/** The bottom of the open box is this far under the middle of the cat that is sitting in it. */
const SEAT = 1.05;
/** How far down it slides to put its chin on the edge, and how far when it would rather not be seen. */
const CHIN = 0.12;
const DUCK = 0.62;
/** How far over the box the cords come together. */
const HANG = 2.9;

/** Where the boxes come down: how far across, when they pass the middle, how fast, and how far away. */
const drops: Record<"wide" | "tall", { x: number; at: number; speed: number; deep: number }[]> = {
  wide: [
    { x: 0.17, at: 0.9, speed: 1.05, deep: 9.6 },
    { x: 0.84, at: 1.04, speed: 0.95, deep: 9.2 },
    { x: 0.33, at: 1.28, speed: 0.82, deep: 13.5 },
    { x: 0.7, at: 1.42, speed: 0.86, deep: 12.6 },
    { x: 0.13, at: 1.56, speed: 1.0, deep: 10.4 },
  ],
  tall: [
    { x: 0.22, at: 0.66, speed: 1.0, deep: 11.4 },
    { x: 0.78, at: 0.92, speed: 0.98, deep: 11.0 },
    { x: 0.22, at: 1.18, speed: 1.0, deep: 11.4 },
    { x: 0.78, at: 1.42, speed: 1.0, deep: 11.2 },
    { x: 0.22, at: 1.7, speed: 1.05, deep: 11.4 },
  ],
};

/** Each of these is in screens since the last change of sky. */
const paths: Record<"wide" | "tall", { dawn: Key[]; sky: Key[]; dusk: Key[] }> = {
  wide: {
    dawn: [
      { at: 0, x: 0.5, y: 0.33, pose: "spread", heading: -0.6, tilt: 0.6, roll: 0.2 },
      { at: 0.5, x: 0.5, y: 0.41, size: 1.06, pose: "reach", heading: -0.35, tilt: 0.95, roll: 0.05 },
      { at: 1, x: 0.5, y: 0.44, pose: "tuck", heading: -0.5, tilt: 0.35, roll: 0.9 },
    ],
    sky: [
      { at: 0, x: 0.5, y: 0.44, pose: "tuck", heading: -0.5, tilt: 0.35, roll: 0.9 },
      { at: 0.38, x: 0.72, y: 0.47, size: 0.98, pose: "reach", heading: -0.95, tilt: 0.35, roll: 0.1 },
      { at: 0.62, x: 0.82, y: 0.39, size: 0.94, pose: "loll", heading: -0.5, tilt: 0.1, roll: 2.7 },
      { at: 0.94, x: 0.27, y: 0.5, size: 0.98, pose: "reach", heading: 0.75, tilt: 0.35, roll: 6.2 },
      { at: 1.16, x: 0.18, y: 0.4, size: 0.94, pose: "spread", heading: 0.35, tilt: 0.4, roll: 6.0 },
      { at: 1.48, x: 0.73, y: 0.48, size: 0.98, pose: "reach", heading: -0.95, tilt: 0.3, roll: 6.4 },
      { at: 1.7, x: 0.82, y: 0.39, size: 0.94, pose: "loll", heading: -0.6, tilt: 0.1, roll: 9.2 },
      { at: 2.02, x: 0.27, y: 0.5, size: 0.98, pose: "reach", heading: 0.75, tilt: 0.35, roll: 12.5 },
      { at: 2.28, x: 0.2, y: 0.4, size: 0.94, pose: "spread", heading: 0.3, tilt: 0.3, roll: 12.5 },
      { at: 2.75, x: 0.5, y: 0.42, pose: "spread", heading: -0.2, tilt: 0.3, roll: 12.7 },
    ],
    dusk: [
      { at: 0, x: 0.5, y: 0.42, pose: "spread", heading: -0.2, tilt: 0.3, roll: 12.7 },
      { at: 0.36, x: 0.5, y: 0.37, pose: "reach", heading: -0.35, tilt: 0.15, roll: 12.57 },
      { at: 0.62, x: 0.5, y: 0.5, pose: "perch", heading: -0.35, tilt: 0, roll: 12.57 },
      { at: 0.82, x: 0.5, y: 0.47, pose: "perch", heading: -0.35, tilt: 0, roll: 12.57 },
      { at: 2.22, x: 0.5, y: 0.5, pose: "perch", heading: -0.35, tilt: 0, roll: 12.57 },
    ],
  },
  tall: {
    dawn: [
      { at: 0, x: 0.5, y: 0.3, pose: "spread", heading: -0.6, tilt: 0.6, roll: 0.2 },
      { at: 0.5, x: 0.5, y: 0.38, size: 1.05, pose: "reach", heading: -0.35, tilt: 0.95, roll: 0.05 },
      { at: 1, x: 0.5, y: 0.36, pose: "tuck", heading: -0.5, tilt: 0.35, roll: 0.9 },
    ],
    sky: [
      { at: 0, x: 0.5, y: 0.36, pose: "tuck", heading: -0.5, tilt: 0.35, roll: 0.9 },
      { at: 0.44, x: 0.7, y: 0.5, size: 0.95, pose: "reach", heading: -0.8, tilt: 0.35, roll: 0.1 },
      { at: 0.66, x: 0.66, y: 0.27, size: 0.9, pose: "loll", heading: -0.5, tilt: 0.1, roll: 2.7 },
      { at: 0.98, x: 0.3, y: 0.51, size: 0.95, pose: "reach", heading: 0.6, tilt: 0.35, roll: 6.2 },
      { at: 1.2, x: 0.34, y: 0.27, size: 0.9, pose: "spread", heading: 0.35, tilt: 0.4, roll: 6.0 },
      { at: 1.52, x: 0.7, y: 0.5, size: 0.95, pose: "reach", heading: -0.8, tilt: 0.3, roll: 6.4 },
      { at: 1.74, x: 0.66, y: 0.27, size: 0.9, pose: "loll", heading: -0.6, tilt: 0.1, roll: 9.2 },
      { at: 2.06, x: 0.3, y: 0.51, size: 0.95, pose: "reach", heading: 0.6, tilt: 0.35, roll: 12.5 },
      { at: 2.3, x: 0.34, y: 0.29, size: 0.9, pose: "spread", heading: 0.3, tilt: 0.3, roll: 12.5 },
      { at: 2.75, x: 0.5, y: 0.36, size: 0.96, pose: "spread", heading: -0.2, tilt: 0.3, roll: 12.7 },
    ],
    dusk: [
      { at: 0, x: 0.5, y: 0.36, size: 0.96, pose: "spread", heading: -0.2, tilt: 0.3, roll: 12.7 },
      { at: 0.36, x: 0.5, y: 0.32, size: 0.9, pose: "reach", heading: -0.35, tilt: 0.15, roll: 12.57 },
      // Drift to the other side as each package comes past.
      ...drops.tall.map(({ at, x }) => ({
        at, x: x < 0.5 ? 0.64 : 0.36, y: 0.44, size: 0.8, pose: "perch" as const, heading: -0.35, tilt: 0, roll: 12.57,
      })),
      { at: 2.22, x: 0.5, y: 0.45, size: 0.84, pose: "perch", heading: -0.35, tilt: 0, roll: 12.57 },
    ],
  },
};
/** When each word is in the middle of the screen. */
const wordAt = (i: number) => 0.52 + i * 0.54;

/** How big a crate's label is on the page, before it goes on the crate. */
const LABEL = { w: 300, h: 200 };
const HOME = { w: 360, h: 302 };

/** Something that is out of sight can still be tabbed to, and then the page goes there. */
function reveal(el: HTMLElement, seen: boolean) {
  el.style.opacity = seen ? "1" : "0";
  el.style.pointerEvents = seen ? "auto" : "none";
}

interface Crate {
  el: HTMLElement;
  group: Group;
  swing: Group;
  load: Card;
  chute: Card;
  /** Whether it is being pointed at, and how far it has got with noticing. */
  hot: boolean;
  warm: number;
}
const ink = new Color(INK), hotInk = new Color("#b3260a");

/** The front page: from the top of the sky to a roof, in a box for the last of it. */
export class Trip implements Act {
  private ways!: Record<"dawn" | "sky" | "dusk", Way>;
  private from = { sky: 1, dusk: 2, night: 3 };
  private h = 1;
  private readonly talk: Talk;
  private readonly ask: Ask | null;
  private readonly crates: Crate[];
  private readonly tv: Television;
  private readonly ride: { group: Group; swing: Group; hung: Group; box: Card; chute: Card; shade: ReturnType<typeof shadow> };
  private readonly swinging = { x: 0, v: 0 };
  private readonly home: HTMLElement | null;
  private readonly stamp: HTMLElement | null;
  private readonly roof: HTMLElement | null;
  /** Where the box lands, how big the cat is there, and where the page stops being pinned. */
  private readonly spot = new Vector3();
  private spotSize = 1;
  /** The middle of the television's glass. */
  private readonly glass = new Vector3();
  /** How far it is out of sight in the box. */
  private duck = 0;
  private pinned = 0;
  /** The shelf as a fraction of the full sky, including what is behind a phone's browser bars. */
  private shelf = 0;
  private state: "air" | "drop" | "down" = "air";
  private high = 9;
  private fell = 0;
  private struck = -99;
  private welcoming = true;
  private previous = -1;
  private canopy = false;
  private fluttered = false;
  private readonly glance = new Vector3();
  private lost = 0;
  private readonly to = new Vector3();
  onLand: (() => void) | null = null;

  constructor(private readonly fall: Fall, goods: Goods) {
    const { scene } = fall.stage;
    this.talk = new Talk(fall.letters, [...document.querySelectorAll<HTMLElement>("[data-word]")].map((el) => ({ was: el.dataset.was!, is: el.dataset.word! })));
    const ask = document.querySelector<HTMLElement>("[data-ask]");
    this.ask = ask && new Ask(fall.letters, ask);
    this.home = document.querySelector<HTMLElement>("[data-home]");
    this.stamp = this.home?.querySelector<HTMLElement>("[data-block]") ?? null;
    this.roof = document.querySelector<HTMLElement>("[data-roof]");
    this.roof?.addEventListener("pointerdown", this.interrupt);
    this.roof?.addEventListener("focusin", this.interrupt);
    this.crates = [...document.querySelectorAll<HTMLElement>("[data-crate]")].map((el, i) => {
      const group = new Group(), swing = new Group(), load = cardboard(goods, goods.box, { seed: i }), chute = parachute(goods, i % 2 ? "#f04c2c" : "#3158c6");
      swing.add(load, chute);
      group.add(swing);
      scene.add(group);
      el.style.cssText = `position:fixed;left:0;top:0;width:${LABEL.w}px;height:${LABEL.h}px;transform-origin:0 0;opacity:0;pointer-events:none`;
      Object.assign(load.material.uniforms, { uPrint: { value: print(el, LABEL.w, LABEL.h) }, uPrintAt: { value: 0.499 } });
      const crate: Crate = { el, group, swing, load, chute, hot: false, warm: 0 };
      for (const kind of ["pointerenter", "focus"]) el.addEventListener(kind, () => (crate.hot = true));
      for (const kind of ["pointerleave", "blur"]) el.addEventListener(kind, () => (crate.hot = false));
      return crate;
    });
    const group = new Group(), swing = new Group(), hung = new Group(), box = cardboard(goods, goods.open, { open: true }), chute = parachute(goods, "#f04c2c");
    box.position.y = -SEAT;
    hung.add(box, chute);
    swing.add(hung);
    swing.position.y = HANG;
    hung.position.y = -HANG;
    group.add(swing);
    const shade = shadow();
    this.ride = { group, swing, hung, box, chute, shade };
    this.tv = new Television(goods, document.querySelector<HTMLElement>("[data-tv]"));
    scene.add(this.talk.group, group, shade, this.tv.group);
    if (this.ask) scene.add(this.ask.group);
    if (!this.home) return;
    this.home.style.cssText = `position:fixed;left:0;top:0;width:${HOME.w}px;height:${HOME.h}px;transform-origin:0 0;opacity:0;pointer-events:none`;
    Object.assign(box.material.uniforms, { uPrint: { value: print(this.home, HOME.w, HOME.h) }, uPrintOn: { value: new Vector4(-0.74, 0.03, 1.48, 1.22) }, uPrintAt: { value: 0.7 } });
  }

  leave(fall: Fall) {
    this.roof?.removeEventListener("pointerdown", this.interrupt);
    this.roof?.removeEventListener("focusin", this.interrupt);
    voice.silenceOutside();
    tub.uTubbed.value = 0;
    if (this.ask) fall.stage.scene.remove(this.ask.group);
    this.ask?.leave();
    fall.stage.scene.remove(this.talk.group, this.ride.group, this.ride.shade, this.tv.group, ...this.crates.map((crate) => crate.group));
  }

  private top(name: string) {
    const el = document.querySelector(`[data-scene="${name}"]`);
    return el ? el.getBoundingClientRect().top + window.scrollY : 0;
  }

  sections(): Section[] {
    const { sky, dusk, night } = this.from;
    return [{ name: "dawn", from: -1 }, { name: "sky", from: sky }, { name: "dusk", from: dusk }, { name: "night", from: night }];
  }

  measure(fall: Fall) {
    // The page goes a moment before the sky hears about it. There is nothing left to measure by then.
    if (this.roof?.isConnected === false) return;
    if (this.stood !== fall.portrait) {
      this.stood = fall.portrait;
      this.ride.box.material.uniforms.uPrint.value?.userData.draw();
    }
    const h = (this.h = fall.stage.height), path = paths[fall.portrait ? "tall" : "wide"];
    const top = (name: string) => this.top(name) - h / 2;
    this.from = { sky: top("sky"), dusk: top("dusk"), night: top("night") };
    this.ask?.measure(fall);
    this.ways = { dawn: new Way(path.dawn), sky: new Way(path.sky), dusk: new Way(path.dusk) };
    const { roof } = this;
    if (!roof) return;
    const night = roof.parentElement!.getBoundingClientRect(), at = roof.getBoundingClientRect();
    this.pinned = night.bottom + window.scrollY - at.height;
    const on = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.left - fall.left + r.width / 2, bottom: r.bottom - at.top, w: r.width, h: r.height };
    };
    const pitch = (DOWN * Math.PI) / 180;
    const tv = on(document.querySelector("[data-tv]")!), stand = this.ground(fall, tv.x, tv.bottom, this.to);
    this.shelf = (tv.bottom - tv.h) / h;
    const wide = tv.w * fall.unit(stand);
    this.tv.place(this.to, wide, pitch, fall.portrait);
    this.glass.copy(this.to).add(new Vector3(-0.1 * wide, 0.45 * wide, 0.4 * wide));
    const box = on(document.querySelector("[data-lands]")!), far = this.ground(fall, box.x, box.bottom, this.spot);
    this.spotSize = (box.w * fall.unit(far)) / 1.5;
    this.spot.z -= 0.75 * this.spotSize;
  }

  /** Where the roof is behind a spot on the screen, once the camera has come to rest. Gives how far away that is. */
  private ground(fall: Fall, x: number, y: number, out: Vector3) {
    const { width, height, camera } = fall.stage, tan = Math.tan((fall.lens * Math.PI) / 360), pitch = (DOWN * Math.PI) / 180;
    const across = ((x / width) * 2 - 1) * tan * camera.aspect, up = (1 - (y / height) * 2) * tan;
    const far = EYE / Math.max(0.08, -(up * Math.cos(pitch) + Math.sin(pitch)));
    out.set(across * far, -EYE, (up * Math.sin(pitch) - Math.cos(pitch)) * far);
    return far;
  }

  title(fall: Fall) {
    return fall.scene === "dawn" ? NAME : fall.scene === "night" && !this.welcoming ? "Take it home" : "";
  }

  write(fall: Fall, text: string, now: number, quick: boolean) {
    // A program may still be talking after the visitor has scrolled away.
    if (fall.scene !== "night" && fall.scene !== "dawn") return;
    const { letters, stage, portrait } = fall, night = fall.scene === "night", depth = night ? 42 : 60;
    const wide = 2 * depth * Math.tan((fall.lens * Math.PI) / 360) * stage.camera.aspect;
    letters.neon = night;
    if (night) {
      // On the frame, on the roof across the street.
      // In portrait the bottom of the letters sits halfway down to the TV, above the ears.
      const angle = (DOWN * Math.PI) / 180 + Math.atan((1 - this.shelf * 0.96) * Math.tan((fall.lens * Math.PI) / 360));
      letters.group.position.set(0, portrait ? depth * Math.tan(angle) : 2.5, -depth);
      letters.write(text, Math.min(wide * 0.86, 29), portrait ? this.shelf * 5 : 5, 2, now, quick);
    } else {
      letters.write(portrait ? "Meow\nScript" : NAME, wide * (portrait ? 0.88 : 0.86), portrait ? 30 : 21, 2, now, quick);
      // Anything low has to come further up to be seen over the cloud in front.
      letters.group.position.set(0, -15.4 + Math.max(0, 13 - letters.high) * 0.62, -depth);
    }
  }

  /** The cat is in a box by then, so throwing it swings the box. */
  get fling() {
    return this.boxed ? (roll: number) => void (this.swinging.v += roll * 0.16) : undefined;
  }
  private boxed = false;
  /** Whether the screen was taller than it was wide the last time anybody looked. What is on the box moves with that. */
  private stood = false;

  /** Where on the page to be to see something that is not where the page thinks it is. */
  best(el: Element) {
    const crate = this.crates.findIndex((crate) => crate.el.contains(el));
    if (crate >= 0) return this.from.dusk + drops[this.fall.portrait ? "tall" : "wide"][crate].at * this.h;
    if (!this.roof?.contains(el)) return null;
    if (this.home?.contains(el)) return this.pinned;
    const r = el.getBoundingClientRect(), under = r.bottom - this.roof.getBoundingClientRect().top + 24 - window.innerHeight;
    return this.pinned + Math.max(0, under);
  }

  readonly interrupt = () => {
    if (!this.welcoming) return;
    this.welcoming = false;
    if (this.fall.scene !== "night") return;
    this.tv.on = 1;
    if (!this.fall.letters.showing) this.fall.home();
  };

  // The wind and the fabric follow the actual fall, including pauses.
  private sound(fall: Fall, rush: number, dusk: number, night: number) {
    const city = smoothstep(night, 0.1, 1.35);
    const chute = smoothstep(dusk, 0.68, 0.85);
    const speed = clamp(Math.abs(fall.drop), 0, 1.5);
    const wind = 0.13 + speed * (0.55 + rush * 0.95);
    voice.outside((1 - city) * lerp(wind, 0.22, chute), city * 0.16);
    // Let the canopy fold away before another snap, even if the scroll jitters.
    if (dusk < 0.52) this.canopy = false;
    if (dusk < 1.3) this.fluttered = false;
    if (dusk < 0.68 || this.fluttered) return;
    const audible = !fall.jumping && !fall.still && location.hash !== "#playground";
    if (!this.canopy) {
      this.canopy = true;
      if (audible && dusk < 0.98) voice.open();
    }
    if (dusk >= 1.54) {
      this.fluttered = true;
      if (audible && dusk < 1.84) voice.flutter();
    }
  }

  step(fall: Fall, dt: number, t: number) {
    const { flow } = fall, { from, h, tv } = this, screens = (since: number) => (flow - since) / h;
    const dawn = screens(0), sky = screens(from.sky), dusk = screens(from.dusk), night = screens(from.night);

    // It loses the cat, goes after it, looks about, and ends up looking across the roof. Behind a cloud nobody can see it turn round.
    const end = smoothstep(night, 0.25, 1.4), turn = (f: number, pitch: number, to: number) => lerp(pitch, to, smoothstep(f, -TURN, TURN));
    let pitch = lerp(0.6, fall.portrait ? -31 : -35, smoothstep(dawn, 0.06, 0.95));
    pitch = turn(sky, pitch, lerp(7, -5, smoothstep(sky, 0, 2.7)));
    pitch = turn(dusk, pitch, lerp(3, 6, smoothstep(dusk, 0, 1.8)));
    pitch = turn(night, pitch, lerp(24, DOWN, end));
    fall.give = night > 1.36 ? 0 : 1 - end * 0.6;
    fall.look(pitch, t, Math.max(0, fall.scroll - this.pinned) * end);

    this.talk.group.visible = sky > -0.1 && dusk < 0.1;
    let rush = 0;
    if (this.talk.group.visible) this.talk.update(fall, (i) => {
      const past = sky - wordAt(i);
      rush = Math.max(rush, 1 - smoothstep(Math.abs(past), 0, 0.15));
      return past / 0.54;
    }, t);
    this.ask?.update(fall, dt, t);
    // Going all the way back to the start lets the visitor watch it again.
    if (!this.welcoming && dawn < 0.05 && !fall.still && !this.roof?.querySelector("[data-running=true]")) this.welcoming = true;
    if (this.welcoming && night > 0 && (fall.still || fall.jumping || location.hash === "#playground")) this.interrupt();
    this.sound(fall, rush, dusk, night);
    this.moveCat(fall, dawn, sky, dusk, night, dt, t);
    this.dropCrates(fall, dusk, dt, t);

    // The set is below the frame once the camera has finished turning up through the clouds.
    tv.group.visible = night >= TURN;
    const ready = night > 1.32;
    const powered = ready && (!this.welcoming || (this.state === "down" && t - this.struck >= SWITCH));
    tv.update(fall, powered, dt, t);
    this.roof?.toggleAttribute("data-on", ready);
    this.roof?.toggleAttribute("data-warming", ready && this.welcoming && tv.on < 0.5);
  }

  /** The box has stopped. Its passenger takes a little longer. */
  private welcome(fall: Fall, since: number) {
    const { cat, stage } = fall;
    if (since >= SIGN) return this.interrupt();
    cat.welcome = since - SWITCH;
    cat.mood = since < 0.28 ? "startled" : since < 2.12 ? "interested" : "unbothered";
    if (since < 1.55) {
      const side = since < 0.88 ? -1 : 1;
      cat.look = this.glance.set(side * 2, 0.8, 1.6).multiplyScalar(cat.size).add(cat.at);
    } else cat.look = since < 1.97 ? this.glass : stage.camera.position;
    if (this.previous < SWITCH && since >= SWITCH && since < SWITCH + 0.25) voice.power();
    if (this.previous < HELLO && since >= HELLO && since < HELLO + 0.25) {
      cat.do("mew");
      voice.hello();
    }
    this.previous = since;
  }

  private moveCat(fall: Fall, dawn: number, sky: number, dusk: number, night: number, dt: number, t: number) {
    const { cat, stage, portrait } = fall, { width, height } = stage, { ways, ride, to } = this, sway = fall.still ? 0 : 1;
    const way = dusk > 0 ? ways.dusk : sky > 0 ? ways.sky : ways.dawn;
    way.go(dusk > 0 ? dusk : sky > 0 ? sky : dawn);
    way.hold(cat, 6);
    // Draw the paws in before the flaps come up around them.
    const caught = smoothstep(dusk, 0.44, 0.62);
    if (dusk > 0.37 && caught < 1) cat.hold("perch", 14);
    if (cat.asleep) cat.hold(dusk > 0.6 ? "doze" : "loll", 2.6);
    fall.screen = night > 1 ? this.glass : null;
    const whole = portrait ? Math.min(width * 0.62, height * 0.34) : clamp(width * 0.29, 280, Math.min(460, height * 0.52));
    const k = fall.unit(NEAR), air = (whole * k) / 2.9;
    cat.size = air * way.now.size;
    // It falls a bit faster than you do.
    const lag = clamp(fall.drop * 0.016, -0.06, 0.06) * sway;
    fall.point(way.now.x * width, (way.now.y + lag) * height, NEAR, cat.at);
    cat.at.y += Math.sin(t * 1.15) * 0.07 * sway;
    cat.at.x += Math.sin(t * 0.73) * 0.05 * sway;

    // Down here there is somewhere to be.
    if (night > 0) {
      const near = smoothstep(night, 0.55, 1.36);
      cat.size = lerp(cat.size, this.spotSize, near);
      if (fall.jumping) {
        this.state = night > LAND ? "down" : "air";
        this.struck = t - 9;
      }
      const page = 1.5 + 9 * (1 - smoothstep(night, 0.5, 1.4));
      if (this.state !== "air" && night < LAND - 0.12) this.state = "air";
      else if (this.state === "air" && night > LAND) {
        this.state = "drop";
        this.fell = 3;
      }
      if (this.state === "air") this.high += (page - this.high) * (fall.jumping ? 1 : 1 - Math.exp(-dt * 7));
      else if (this.state === "drop") {
        this.fell += 24 * dt;
        this.high -= this.fell * dt;
        if (this.high <= 0) {
          this.state = "down";
          this.struck = t;
          this.previous = -1;
          this.onLand?.();
        }
      }
      if (this.state === "down") this.high = 0;
      to.copy(this.spot);
      to.y += this.high * this.spotSize + SEAT * cat.size;
      cat.at.lerp(to, near);
    }
    cat.at.x += fall.pushed.x;
    cat.at.y = Math.max(cat.at.y + fall.pushed.y, night > 1.2 ? this.spot.y + SEAT * cat.size : -99);

    // There is no wind down here.
    if (this.state === "down") cat.rush = Math.max(0.1, cat.rush - 0.75 * (1 - Math.exp(-(t - this.struck) * 5)));

    // The box is under it, then round it, and only then is there a parachute.
    const { group, swing, hung, box, chute, shade } = ride, down = this.state === "down" && night > LAND - 0.12, since = t - this.struck;
    group.visible = dusk > 0.1;
    tub.uTubbed.value = 0;
    this.boxed = dusk > 0.6;
    shade.visible = night > 1;
    if (!group.visible) {
      this.show(false);
      return;
    }
    const open = clamp((dusk - 0.68) / 0.2, 0, 1);
    this.swinging.v += (-this.swinging.x * 9 - this.swinging.v * (down ? 6 : 1.1)) * dt;
    this.swinging.x += this.swinging.v * dt;
    const angle = (Math.sin(t * 0.8) * (portrait ? 0.045 : 0.09) * sway * open + this.swinging.x) * (down ? 0.35 : 1);
    group.scale.setScalar(cat.size);
    group.position.copy(cat.at);
    if (caught < 1) {
      // It comes up to meet the cat, straight underneath.
      fall.point(way.now.x * width, height * lerp(1.62, way.now.y, smoothstep(dusk, 0.12, 0.6)), NEAR, to);
      group.position.lerpVectors(to, cat.at, caught);
    }
    // It gives when it hits the ground, and so does whoever is in it.
    const hit = down && !fall.still ? Math.sin(Math.min(1, since / 0.34) * Math.PI) * Math.exp(-since * 5) : 0;
    box.scale.y = 0.96 * (1 - hit * 0.3);
    if (down && this.welcoming) this.welcome(fall, since);
    const dip = cat.welcome === null ? 0 : smoothstep(since, 0, 0.13) * (1 - smoothstep(since, 0.28, 0.76));
    this.duck += ((this.boxed ? smoothstep(fall.alarm, 0.25, 0.9) : 0) - this.duck) * (fall.still ? 1 : 1 - Math.exp(-dt * 9));
    cat.at.y += (-cat.doze * CHIN * (this.boxed ? 1 : 0) - hit * 0.2 - this.duck * DUCK - dip * 0.91) * cat.size;
    cat.at.z -= (this.duck + dip) * 0.25 * cat.size;
    swing.rotation.set(0.05 * Math.sin(t * 0.55) * sway * open * (down ? 0 : 1), lerp(0.3 + 0.12 * Math.sin(t * 0.3) * sway, -0.1, down ? 1 : smoothstep(night, 0.7, 1.35)), angle);
    if (!down) {
      cat.at.x += Math.sin(angle) * HANG * cat.size * caught;
      cat.at.y += (1 - Math.cos(angle)) * HANG * cat.size * caught;
    } else swing.rotation.z = 0;
    cat.roll = way.now.roll - (down ? 0 : angle * caught);

    // Out of nothing with a jerk, and off with the wind once nobody needs it.
    const pop = open < 1 ? 1 - Math.cos(open * Math.PI * 2.2) * (1 - open) ** 2 * 1 : 1;
    this.lost = down ? (fall.still ? 9 : since) : 0;
    const gone = Math.max(0, this.lost - 0.23);
    chute.visible = open > 0 && gone < 2.6;
    const u = chute.material.uniforms, full = clamp(pop, 0, 1.15) * (1 - 0.35 * smoothstep(gone, 0, 1.4));
    u.uSpread.value = Math.max(0.04, 1.15 * full);
    u.uReach.value = 0.25 + 1.75 * clamp(pop, 0, 1.08) - 0.5 * smoothstep(gone, 0, 1.2);
    chute.position.set(gone * gone * 2.1, 0.13 + gone * 0.5 + gone * gone * 0.35, -gone * 0.6);
    chute.rotation.z = -Math.min(1.25, gone * 0.75);
    chute.scale.set(1.02, 1 + Math.sin(t * 2.3) * 0.02 * sway, 1.3);
    hung.position.y = -HANG;

    shade.position.set(group.position.x, -EYE + 0.016, this.spot.z);
    shade.rotation.z = swing.rotation.y;
    shade.material.uniforms.uSize.value.setScalar(1.45 * this.spotSize);
    shade.material.uniforms.uDark.value = clamp(1 - this.high / 5, 0, 1) ** 2 * smoothstep(night, 0.9, 1.3);

    box.updateWorldMatrix(true, false);
    tub.uTub.value.copy(box.matrixWorld).invert();
    tub.uTubbed.value = dusk > 0.4 ? 1 : 0;
    tub.uDoze.value = cat.doze;
    this.show(true, down);
    const { uStamp, uHot } = box.material.uniforms, slow = fall.still ? 1 : 1 - Math.exp(-dt * 14);
    uStamp.value += ((down ? 1 : 0) - uStamp.value) * slow;
    uHot.value += ((this.stamp?.matches(":hover, :focus-visible") ? 1 : 0) - uHot.value) * slow;
    if (this.home) stick(fall, this.home, HOME.w, HOME.h, box, 0.74, [0.03, 1.25], 0.79);
  }

  /** What it says on the box, and whether there is a button on it yet. */
  private show(seen: boolean, landed = false) {
    if (!this.home) return;
    reveal(this.home, seen);
    this.home.toggleAttribute("data-landed", landed);
  }

  private dropCrates(fall: Fall, dusk: number, dt: number, t: number) {
    const { width, height } = fall.stage, sway = fall.still ? 0 : 1, wide = !fall.portrait, places = drops[wide ? "wide" : "tall"];
    this.crates.forEach((crate, i) => {
      const { el, group, swing, load, chute } = crate;
      const { x, at, speed, deep } = places[i % places.length], y = 0.5 - (dusk - at) * speed;
      const near = wide ? 9.2 : 10.2, w = (wide ? clamp(width * 0.205, 240, 340) : width * 0.39) * fall.unit(near), tall = w / 1.5, back = w * 0.72;
      // A box that is further away is the same box.
      group.visible = dusk > -0.1 && dusk < 2.2 && y > -0.35 && y < 2.1;
      const px = (w / fall.unit(deep) / height) * 0.5;
      const seen = group.visible && y > -px && y < 1 + px;
      reveal(el, seen);
      if (!group.visible) return;
      crate.warm += ((crate.hot ? 1 : 0) - crate.warm) * (fall.still ? 1 : 1 - Math.exp(-dt * 12));
      load.material.uniforms.uInk.value.copy(ink).lerp(hotInk, crate.warm);
      fall.point(x * width, y * height, deep - crate.warm * 0.45, group.position);
      load.scale.set(w, tall, back);
      chute.position.y = tall / 2;
      chute.scale.set(w / 1.5, (w / 1.5) * (1 + Math.sin(t * 2.3 + i) * 0.02 * sway), w / 1.5);
      const hang = tall / 2 + w * 1.1;
      swing.position.y = hang;
      load.position.y = -hang;
      chute.position.y -= hang;
      swing.rotation.set(Math.sin(t * 0.61 + i * 2.2) * 0.03 * sway, (x < 0.5 ? 0.3 : -0.3) + Math.sin(t * 0.33 + i) * 0.08 * sway, Math.sin(t * 0.85 + i * 1.7) * 0.05 * sway);
      if (seen) stick(fall, el, LABEL.w, LABEL.h, load, 0.5, [-0.5, 0.5], 0.502);
    });
  }
}
