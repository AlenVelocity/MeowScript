import { Color, DirectionalLight, HemisphereLight, MathUtils, PCFShadowMap, Texture, Vector3 } from "three";
import type { Cat, MoodName } from "./cat";
import { Cat as Falling, type Trick } from "./cat";
import type { Cue, Heard } from "@/lib/ears";
import { catFile, getBytes, HAT, LETTERS, plateFile, PUFFS } from "@/lib/early";
import { dressed } from "@/lib/season";
import { voice } from "@/lib/voice";
import { loadCat } from "./cat-model";
import { Deck } from "./deck";
import { loadTexture } from "./dome";
import { Hat, loadHat } from "./hat";
import { Letters, type Face } from "./letters";
import { lamps, light } from "./light";
import { Snore } from "./snore";
import { scenes, type SceneName } from "./scenes";
import { Stage } from "./stage";
import { Weather } from "./weather";

const { clamp, lerp, smoothstep } = MathUtils;

/** How much of a screen goes by between the first of a layer of cloud and the middle of it. */
const REACH = 0.44;

/** What the rest of the site can tell the sky about a program. */
export type News =
  | { type: "start" }
  | ({ type: "say" } & Heard)
  /** The program is asleep until then, on the clock of performance.now(). */
  | { type: "nap"; until: number }
  | { type: "done"; quiet: boolean }
  | { type: "error"; cry: string }
  | { type: "stopped" }
  | { type: "typing"; x: number; y: number }
  | { type: "edited" };

export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A part of the page, and how far the page has been scrolled when its sky takes over. */
export interface Section {
  name: SceneName;
  from: number;
}

/** What goes on behind one kind of page. There is one at a time, and everything in the picture is where it says. */
export interface Act {
  /** The skies the page goes through, from the top. */
  sections(fall: Fall): Section[];
  /** Reads where things are on the page. Never called while scrolling. */
  measure(fall: Fall): void;
  /** Gives back whatever it took off the page, so that it can be measured. */
  settle?(): void;
  /** Points the camera and puts the cat somewhere. */
  step(fall: Fall, dt: number, t: number): void;
  /** What the giant letters say here when nobody has asked for anything else. */
  title(fall: Fall): string;
  /** Puts the giant letters where they belong, and writes something with them. */
  write(fall: Fall, text: string, now: number, quick: boolean): void;
  /** How far down the page to go to see something that isn't where the page thinks it is. */
  best?(el: Element): number | null;
  /** What throwing the cat does here, if it isn't the usual. */
  fling?(roll: number): void;
  /** A visitor using the playground takes precedence over the landing. */
  interrupt?(): void;
  leave(fall: Fall): void;
}

export class Fall {
  readonly stage: Stage;
  readonly small: boolean;
  still: boolean;
  cat!: Cat;
  letters!: Letters;
  weather!: Weather;
  deck!: Deck;
  scene: SceneName = "dawn";
  /** Where the page is, and where the picture has got to. The picture is always a moment behind, so that a wheel doesn't make it jump. */
  scroll = 0;
  flow = 0;
  /** Extra speed, from scrolling or from a loop that will not end. */
  speed = 0;
  /** How alarming it is, from 0 to 1. */
  alarm = 0;
  /** How fast the page is going past, in screens a second. Down is more than 0. */
  drop = 0;
  /** Nothing should be seen to move there: it is there already. */
  jumping = true;
  readonly pointer = { x: 0, y: 0, seen: false };
  private act: Act | null = null;
  private sections: Section[] = [];
  private plates = new Map<string, Texture | Promise<Texture | null>>();
  private readonly sun = new DirectionalLight(0xffffff, 1);
  private readonly dome = new HemisphereLight(0xffffff, 0xffffff, 1);
  private frame = 0;
  private last = 0;
  private started = 0;
  private slow = { frames: 0, time: 0 };
  private endless = 0;
  private running = false;
  private hissing = 0;
  private spoke = -99;
  /** The last thing it reacted to. */
  private heard: { cue: Cue | "purr" | null; at: number } = { cue: null, at: -99 };
  private nap = { from: -99, until: -99 };
  private snore!: Snore;
  onSnore: (() => void) | null = null;
  /** Whatever could wait until there was a cat. */
  rest: Promise<void> = Promise.resolve();
  /** The television, or wherever else the program is. A cat looks at that when something starts to happen on it. */
  screen: Vector3 | null = null;
  private typing = { at: -99, x: 0, y: 0 };
  private held: {
    id: number; x: number; y: number; vx: number; vy: number; at: number;
    startX: number; startY: number; radius: number; readonly cheek: number;
    mode: "pending" | "pet" | "drag"; timer: number;
  } | null = null;
  private contented = 0;
  /** How far the cat has been dragged from where it belongs. */
  readonly pushed = new Vector3();
  readonly push = new Vector3();
  private readonly lean = { x: 0, y: 0 };
  private readonly frameAt = { x: 0, y: 0 };
  private gone = false;
  private short = 0;
  private lit: SceneName | null = null;
  /** Where paper as wide as the screen begins, on pages that have it. */
  private sheet = Infinity;
  /** Half way down the page, and whether it is past that. A phone shows a bit of what is behind the page at either end. */
  private middle = 0;
  private low = false;
  /** Nothing of the sky can be seen, so none of it is drawn. */
  hidden = false;

  private constructor(
    readonly canvas: HTMLCanvasElement,
    /** Finds the act for the page that is in front of it now. */
    private readonly cast: (fall: Fall) => Act | null,
    options: { still: boolean; small: boolean },
  ) {
    this.still = options.still;
    this.small = options.small;
    this.stage = new Stage(canvas, options.small ? { ratio: 1.5, samples: 4, bloom: true } : { ratio: 1.75, samples: 4, bloom: true });
    this.stage.renderer.shadowMap.type = PCFShadowMap;
  }

  static async create(canvas: HTMLCanvasElement, first: SceneName, cast: (fall: Fall) => Act | null, options: { still: boolean; small: boolean }) {
    const fall = new Fall(canvas, cast, options);
    const look = scenes[first];
    const [model, hat, face, puffs] = await Promise.all([
      loadCat(catFile(options.small)),
      // It can fall without one.
      dressed() ? loadHat(HAT).catch(() => null) : null,
      getBytes(LETTERS).then((bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Face),
      loadTexture(PUFFS, false),
      fall.plate(look.plate),
      fall.plate(look.veil),
    ]);
    if (fall.gone) return fall;
    fall.cat = new Falling(model, hat && new Hat(model, hat));
    fall.cat.still = options.still;
    fall.letters = new Letters(face);
    fall.weather = new Weather(puffs, options.small ? 9 : 16, options.small ? 70 : 170);
    fall.snore = new Snore(fall.letters);
    const { scene, dome } = fall.stage;
    fall.deck = new Deck(puffs, dome.u.uDeck as { value: Vector3 }, dome.u.uMist, options.small);
    fall.sun.castShadow = true;
    fall.sun.shadow.mapSize.setScalar(options.small ? 512 : 1024);
    fall.sun.shadow.normalBias = 0.05;
    fall.sun.shadow.bias = -0.002;
    Object.assign(fall.sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 1, far: 16 });
    scene.add(fall.sun, fall.sun.target, fall.dome, model.root, fall.letters.group, fall.weather.clouds, fall.weather.ice, fall.deck.group, fall.snore.group);
    fall.enter(first);
    fall.arrive();
    fall.start();
    return fall;
  }

  /** A page has just been put in front of the sky. */
  arrive() {
    if (!this.cat || this.gone) return;
    this.cancelGrab();
    this.stopPetting();
    this.act?.settle?.();
    this.act?.leave(this);
    this.act = this.cast(this);
    this.jumping = true;
    this.running = false;
    this.hissing = 0;
    this.wake();
    this.heard.at = -99;
    this.screen = null;
    this.scroll = this.flow = Math.max(0, window.scrollY);
    this.letters.clear(-99);
    this.measure();
    this.home();
    // It drops in from above, on its back.
    if (!this.still && window.scrollY < 40) {
      // On a phone the wordmark and links fill the top edge. Tumble in below them.
      this.push.set(0, this.portrait && document.querySelector(".dawn") ? 0.45 : 6.5, 0);
      this.pushed.copy(this.push);
      this.short = 3.4;
    }
  }

  private plate(name: string | null): Promise<Texture | null> | Texture | null {
    if (!name) return null;
    const known = this.plates.get(name);
    if (known) return known;
    const load = loadTexture(plateFile(name, this.small), !name.includes("veil"))
      .then((texture) => {
        this.plates.set(name, texture);
        if (this.cat && !this.gone && (scenes[this.scene].plate === name || scenes[this.scene].veil === name)) {
          this.enter(this.scene);
          this.draw();
        }
        return texture;
      })
      .catch(() => null);
    this.plates.set(name, load);
    return load;
  }

  // ————— where things are —————

  /** Reads the page. Called when its shape changes, never while scrolling. */
  measure() {
    if (!this.cat || !this.act) return;
    const { canvas, stage, act } = this;
    act.settle?.();
    const frame = canvas.getBoundingClientRect();
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    if (width !== stage.width || height !== stage.height) stage.resize(width, height);
    this.frameAt.x = frame.left;
    this.frameAt.y = frame.top;
    const sheet = document.querySelector("[data-sheet]");
    this.sheet = sheet && sheet.clientWidth >= document.documentElement.clientWidth ? sheet.getBoundingClientRect().top + window.scrollY : Infinity;
    this.middle = (document.documentElement.scrollHeight - window.innerHeight) / 2;
    stage.aim(this.lens, 0);
    act.measure(this);
    this.sections = act.sections(this);
    this.weather.resize(stage.camera.aspect);
    const now = performance.now() / 1000, text = this.letters.showing || act.title(this);
    if (text) act.write(this, text, now, true);
    this.draw();
  }

  /** Where an element is on the page, measured from the corner of the sky. */
  place(el: Element): Place {
    const r = el.getBoundingClientRect();
    return { x: r.left - this.frameAt.x + r.width / 2, y: r.top - this.frameAt.y + window.scrollY + r.height / 2, w: r.width, h: r.height };
  }

  /** Where the sky begins, on pages that it does not fill. */
  get left() {
    return this.frameAt.x;
  }
  get top() {
    return this.frameAt.y;
  }

  get portrait() {
    return this.stage.width < this.stage.height;
  }

  /** How wide the camera sees, from top to bottom, in degrees. */
  get lens() {
    return this.portrait ? 56 : 40;
  }

  /** The point this many units away behind a spot on the screen. */
  point(x: number, y: number, depth: number, out = new Vector3()) {
    const { camera, width, height, slide } = this.stage;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    out.set(((x / width) * 2 - 1) * tan * camera.aspect * depth, (1 - ((y + slide) / height) * 2) * tan * depth, -depth);
    return out.applyQuaternion(camera.quaternion).add(camera.position);
  }

  /** World units to a CSS pixel at this depth. */
  unit(depth: number) {
    return (2 * depth * Math.tan((this.stage.camera.fov * Math.PI) / 360)) / this.stage.height;
  }

  /** Points the camera this many degrees above the horizon. It always gives a little towards the pointer. */
  look(pitch: number, t: number, slide = 0) {
    const { stage } = this, { camera } = stage, sway = this.still ? 0 : 1;
    const shake = (this.alarm * 0.24 + (this.hissing && t - this.hissing < 0.5 ? 0.35 * (1 - (t - this.hissing) * 2) : 0)) * sway;
    camera.rotation.set(((pitch + this.lean.x + Math.sin(t * 43) * shake) * Math.PI) / 180, ((this.lean.y + Math.sin(t * 37 + 1) * shake) * Math.PI) / 180, Math.sin(t * 0.21) * 0.005 * sway * Math.min(1, this.give * 2), "YXZ");
    stage.aim(this.lens, slide);
  }
  /** How much of that it does. Nobody wants a thing they are typing on to move. */
  give = 1;

  // ————— skies —————

  private enter(name: SceneName) {
    this.scene = name;
    const look = scenes[name], { dome } = this.stage;
    // The page is lit by the same sun.
    document.documentElement.dataset.light = name;
    dome.setAir(look.air);
    const plate = this.plate(look.plate);
    const ready = plate instanceof Texture ? plate : null;
    if (ready) dome.setPlate({ texture: ready, lon: look.lon, lat: look.lat });
    dome.u.uShow.value = ready ? 1 : 0;
    dome.u.uHaze.value.set(look.haze[0].r, look.haze[0].g, look.haze[0].b, look.haze[1]);
    if (look.moon) dome.u.uMoon.value.set(...look.moon.at.toArray(), look.moon.size);
    else dome.u.uMoon.value.w = 0;
    const veil = this.plate(look.veil), u = this.letters.uniforms;
    u.uVeil.value = veil instanceof Texture ? veil : (this.blank ??= new Texture());
    u.uVeilRange.value.set(look.lon[0], look.lon[1], look.lat[0], look.lat[1]);
    this.lit = null;
  }
  private blank: Texture | null = null;

  /** Everything is lit by one sky, or on the way from one to the next. */
  private shine(from: SceneName, to: SceneName, f: number) {
    if (from === to && this.lit === to) return;
    this.lit = from === to ? to : null;
    const a = scenes[from], b = scenes[to], mix = (out: Color, x: Color, y: Color) => out.copy(x).lerp(y, f);
    light.sunDir.value.copy(a.sunDir).lerp(b.sunDir, f).normalize();
    light.fillDir.value.copy(a.fillDir).lerp(b.fillDir, f).normalize();
    for (const name of ["sun", "sky", "ground", "fill"] as const) mix(light[name].value, a[name], b[name]);
    mix(light.haze.value, a.haze[0], b.haze[0]);
    mix(lamps.uSide.value, a.cloud.side, b.cloud.side);
    mix(lamps.uSky.value, a.cloud.sky, b.cloud.sky);
    mix(lamps.uBehind.value, a.cloud.behind, b.cloud.behind);
    mix(this.stage.dome.u.uMist.value as Color, a.mist, b.mist);
    this.sun.color.copy(light.sun.value).multiplyScalar(Math.PI);
    this.dome.color.copy(light.sky.value).multiplyScalar(Math.PI);
    this.dome.groundColor.copy(light.ground.value).multiplyScalar(Math.PI);
    mix(this.letters.uniforms.uColor.value, a.letters, b.letters);
    mix(this.letters.uniforms.uShade.value, a.letterShade, b.letterShade);
    this.weather.amount.value = lerp(a.clouds, b.clouds, f) * 0.85;
    this.ice = lerp(a.ice, b.ice, f);
  }
  private ice = 0;

  /** However fast the page goes, it takes a moment to get through a layer of cloud. Otherwise you would see the sky behind it change. */
  private through(to: number, dt: number) {
    const { flow, stage, sections } = this, way = Math.sign(to - flow), reach = REACH * stage.height;
    const ahead = sections.slice(1).filter(({ from }) => (from + way * reach - flow) * way > 0).map(({ from }) => from - way * reach);
    if (!way || !ahead.length) return to;
    const first = way > 0 ? Math.min(...ahead) : Math.max(...ahead);
    if ((to - first) * way <= 0) return to;
    const start = (first - flow) * way > 0 ? first : flow;
    return start + way * Math.min(Math.abs(to - start), dt * 6 * stage.height);
  }

  /** Which part of the page this is in. */
  private section(y: number) {
    return Math.max(0, this.sections.findLastIndex((s) => s.from <= y));
  }

  private cross() {
    const { sections, flow, stage } = this;
    const i = this.section(flow), here = sections[i] ?? { name: this.scene, from: 0 }, next = sections[i + 1];
    const since = i > 0 ? (flow - here.from) / stage.height : 9, left = next ? (next.from - flow) / stage.height : 9;
    if (here.name !== this.scene) {
      this.enter(here.name);
      this.letters.clear(-99);
      this.home();
    }
    const at = since < left ? since / REACH : -left / REACH;
    this.deck.set(at, stage.camera.aspect);
    if (at >= 1 || at <= -1) this.shine(here.name, here.name, 0);
    else this.shine(at < 0 ? here.name : sections[i - 1].name, at < 0 ? next.name : here.name, smoothstep(at, -0.7, 0.7));
    // Get the next sky ready before it is needed.
    if (next) void this.plate(scenes[next.name].plate);
  }

  // ————— news —————

  say(text: string) {
    const now = performance.now() / 1000;
    this.spoke = now;
    this.act?.write(this, text, now, this.still);
    this.draw();
  }

  tell(news: News) {
    this.act?.interrupt?.();
    const now = performance.now() / 1000;
    switch (news.type) {
      case "start":
        this.cancelGrab();
        this.stopPetting();
        this.running = true;
        this.endless = 0;
        this.hissing = 0;
        this.wake();
        this.cat.drop();
        this.next = null;
        this.heard = { cue: null, at: -99 };
        // It looks up for a moment, and a still picture has none.
        this.began = this.still ? -99 : now;
        break;
      case "say":
        this.say(news.text);
        this.react(news, now);
        break;
      case "nap": {
        const until = news.until / 1000;
        if (until - now < 0.3) break;
        // One nap after another is one long one.
        if (!this.asleep(now)) this.nap.from = now;
        this.nap.until = until;
        break;
      }
      case "done":
        this.running = false;
        // It watched all of that for nothing.
        if (news.quiet) this.heard = { cue: "sulk", at: now };
        break;
      case "error":
        this.running = false;
        this.hissing = now;
        this.wake();
        this.cat.drop();
        this.next = null;
        this.cat.do("hiss");
        this.say(news.cry);
        break;
      case "stopped":
        this.running = false;
        this.wake();
        this.next = null;
        this.home();
        break;
      case "typing":
        this.typing = { at: now, x: news.x, y: news.y };
        break;
      case "edited":
        this.hissing = 0;
        if (now - this.spoke > 0.6) this.home();
        break;
    }
    this.draw();
  }

  private began = -99;

  private react({ loud, cue }: Heard, now: number) {
    // Talking in its sleep doesn't wake it. Meowing does.
    if (this.asleep(now) && !loud) return;
    const slept = now - this.nap.from;
    if (this.nap.until > 0 && slept > 1.5) this.cat.do("yawn");
    else if (loud) this.cat.do("mew");
    this.wake();
    this.heard = { cue: cue ?? (loud ? null : "purr"), at: now };
    if (cue === "treat") this.after("lick", 0.45);
    else if (cue === "play") this.cat.do("bat");
    else if (cue === "yawn") this.after("yawn", 0.5);
  }
  private next: { trick: Trick; at: number } | null = null;
  /** Something it does once it has shut its mouth. */
  private after(trick: Trick, seconds: number) {
    this.next = { trick, at: performance.now() / 1000 + seconds };
  }

  private asleep(now: number) {
    return now < this.nap.until + 0.6;
  }
  private wake() {
    this.nap = { from: -99, until: -99 };
  }

  /** Back to what the letters say by themselves, where they say anything. */
  home() {
    const now = performance.now() / 1000, title = this.act?.title(this);
    if (title) this.act!.write(this, title, now, this.still);
    else this.letters.clear(now);
  }

  // ————— hands —————

  /** A tap gets a purr, and staying there keeps the same breath going. */
  pet(side = 0) {
    window.clearTimeout(this.contented);
    const first = this.cat.stroke === null;
    this.cat.stroke = side;
    voice.purr();
    if (first) this.draw();
    this.contented = window.setTimeout(() => {
      this.stopPetting();
      this.draw();
    }, 1500);
  }

  private stopPetting() {
    window.clearTimeout(this.contented);
    this.cat.stroke = null;
  }

  grab(event: PointerEvent) {
    this.cancelGrab();
    const { clientX: x, clientY: y } = event;
    const { r } = this.outline();
    const head = this.mark.setFromMatrixPosition(this.cat.model.bones.head.matrixWorld).project(this.stage.camera);
    const faceX = this.frameAt.x + (head.x + 1) * this.stage.width / 2;
    this.held = {
      id: event.pointerId, x, y, vx: 0, vy: 0, at: performance.now(),
      startX: x, startY: y, radius: r, mode: "pending",
      get cheek() { return clamp((this.x - faceX) / (r * 0.45), -1, 1); },
      timer: window.setTimeout(this.stroke, 150),
    };
  }

  private readonly stroke = () => {
    const hand = this.held;
    if (!hand || hand.mode === "drag") return;
    hand.mode = "pet";
    this.pet(hand.cheek);
    hand.timer = window.setTimeout(this.stroke, 850);
  };

  drag(event: PointerEvent) {
    const held = this.held;
    if (!held || held.id !== event.pointerId) return;
    const now = performance.now(), dt = Math.max(1, now - held.at) / 1000;
    let dx = event.clientX - held.x, dy = event.clientY - held.y;
    held.vx = lerp(held.vx, dx / dt, 0.45);
    held.vy = lerp(held.vy, dy / dt, 0.45);
    held.x = event.clientX;
    held.y = event.clientY;
    held.at = now;
    if (held.mode !== "drag") {
      // Measure from the first touch. Back and forth across the ears can go on indefinitely.
      dx = held.x - held.startX;
      dy = held.y - held.startY;
      const far = Math.hypot(dx, dy);
      const pastHead = Math.abs(held.cheek) === 1 || Math.abs(dy) > held.radius * 0.55;
      const flick = held.mode === "pending" && pastHead && Math.hypot(held.vx, held.vy) > 700;
      const reach = held.radius * (flick ? 0.55 : 1.15);
      if (this.still || far <= reach) {
        if (held.mode === "pet") this.cat.stroke = held.cheek;
        return;
      }
      // Only the part beyond the stroke moves the cat. Otherwise it jumps a whole head.
      dx *= 1 - reach / far;
      dy *= 1 - reach / far;
      held.mode = "drag";
      window.clearTimeout(held.timer);
      if (this.cat.stroke !== null) voice.quiet();
      this.stopPetting();
    }
    if (!this.act?.fling) this.cat.turn(-dx * 0.012, dy * 0.008);
    const k = this.unit(7.5);
    this.push.x += dx * k;
    this.push.y -= dy * k;
  }

  cancelGrab(id?: number) {
    if (!this.held || (id !== undefined && this.held.id !== id)) return;
    window.clearTimeout(this.held.timer);
    this.held = null;
  }

  release(event: PointerEvent) {
    const held = this.held;
    if (!held || held.id !== event.pointerId) return;
    this.cancelGrab();
    if (held.mode !== "drag") return this.pet(held.cheek);
    const old = performance.now() - held.at > 90 ? 0 : 1, roll = clamp(held.vx * 0.013, -26, 26) * old;
    if (this.act?.fling) this.act.fling(roll);
    else this.cat.fling(-roll, clamp(held.vy * 0.007, -11, 11) * old, clamp(held.vx * 0.002, -4, 4) * old);
  }

  /** Turns it on its back, the way a keyboard can. */
  shove() {
    if (this.still) return this.pet();
    this.stopPetting();
    const way = Math.random() > 0.5 ? 1 : -1;
    if (this.act?.fling) return this.act.fling(way * 15);
    this.cat.fling(way * 15, (Math.random() - 0.5) * 7, way * 1.5);
  }

  // ————— time —————

  private start() {
    if (this.frame || this.still) {
      this.draw();
      return;
    }
    this.last = performance.now();
    const loop = (ms: number) => {
      this.frame = requestAnimationFrame(loop);
      // The first of these can be from before it was asked for.
      const dt = Math.max(0, ms - this.last) / 1000;
      this.last = ms;
      if (this.covered()) return;
      this.pace(dt);
      this.step(Math.min(dt, 0.06), ms / 1000);
    };
    this.frame = requestAnimationFrame(loop);
  }

  /** Whether the page is over all of it. */
  private covered() {
    const low = window.scrollY > this.middle;
    if (low !== this.low) document.documentElement.toggleAttribute("data-low", (this.low = low));
    const hidden = window.scrollY > this.sheet + 24;
    if (hidden !== this.hidden) {
      this.hidden = hidden;
      document.documentElement.toggleAttribute("data-covered", hidden);
      this.onFrame?.();
    }
    // The page is still lit by it.
    document.documentElement.dataset.light = hidden ? (this.sections[this.section(window.scrollY)]?.name ?? this.scene) : this.scene;
    return hidden;
  }

  pause() {
    this.cancelGrab();
    this.stopPetting();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  resume() {
    if (!this.gone) this.start();
  }

  setStill(still: boolean) {
    this.still = still;
    this.cat.still = still;
    this.pause();
    this.resume();
  }

  /** One picture, when nothing is running to make the next. */
  draw() {
    if (this.still && this.cat && this.act && !this.gone && !this.covered()) {
      const now = performance.now() / 1000;
      this.jumping = true;
      for (let i = 0; i < 12; i++) {
        this.step(0.05, now, i === 11);
        this.jumping = i < 11;
      }
    }
  }

  /** If the pictures come too slowly, they get a little coarser until they don't. */
  private pace(dt: number) {
    if (dt > 0.2 || document.hidden) return;
    this.slow.frames++;
    this.slow.time += dt;
    if (this.slow.frames < 50) return;
    const average = this.slow.time / this.slow.frames;
    this.slow = { frames: 0, time: 0 };
    const { stage } = this;
    if (average > 0.0195 && ++this.started > 1 && stage.pixelRatio > 0.8) stage.resize(stage.width, stage.height, Math.max(0.75, stage.pixelRatio * 0.84));
  }

  private step(dt: number, t: number, show = true) {
    const { stage, cat, weather, act } = this;
    if (!act) return;
    const from = this.flow;
    this.scroll = Math.max(0, window.scrollY);
    this.flow = this.jumping ? this.scroll : this.through(this.flow + (this.scroll - this.flow) * (1 - Math.exp(-dt * 9)), dt);
    if (Math.abs(this.scroll - this.flow) < 0.2) this.flow = this.scroll;
    const moved = this.jumping ? 0 : this.flow - from;
    this.drop += (moved / Math.max(dt, 0.008) / stage.height - this.drop) * (1 - Math.exp(-dt * 9));

    this.cross();

    const now = performance.now() / 1000, asleep = this.asleep(now);
    // Only the cat can tell a long nap from a loop that never ends.
    if (this.running) this.endless = asleep || this.still ? 0 : this.endless + dt;
    if (this.next && now > this.next.at) {
      if (!asleep) cat.do(this.next.trick);
      this.next = null;
    }
    this.alarm = this.running ? clamp((this.endless - 0.7) / 2.5, 0, 1) : 0;
    const wanted = clamp(Math.abs(this.drop) / 5, 0, 0.8) + this.alarm * 1.3;
    this.speed += (wanted - this.speed) * (1 - Math.exp(-dt * (wanted > this.speed ? 7 : 2.4)));
    if (!this.still) weather.travel.value += dt * (2.1 + this.alarm * 34) + moved * 0.011;
    else weather.travel.value = this.flow * 0.011;
    weather.iceAmount.value = this.ice * (0.55 + this.speed * 0.9);
    weather.stretch.value = 0.05 + this.speed * 0.75;
    stage.look.rush.value = this.still ? 0 : clamp(this.speed * 0.5, 0, 0.8);

    const off = (at: number, whole: number) => (this.pointer.seen ? clamp(at / whole - 0.5, -0.5, 0.5) : 0);
    const px = off(this.pointer.x - this.frameAt.x, stage.width), py = off(this.pointer.y - this.frameAt.y, stage.height);
    const ease = this.jumping ? 1 : 1 - Math.exp(-dt * 3.5);
    this.lean.x += (-py * 2.2 * this.give - this.lean.x) * ease;
    this.lean.y += (-px * 3.4 * Math.min(1, stage.camera.aspect) * this.give - this.lean.y) * ease;

    if (this.held?.mode !== "drag") this.push.multiplyScalar(Math.exp(-dt * 2.6));
    this.pushed.lerp(this.push, 1 - Math.exp(-dt * 22));
    cat.rush = 0.85 + this.alarm * 1.1 + this.speed * 0.4;
    cat.attention = 0.92;
    cat.mood = this.mood(t);
    cat.asleep = asleep;

    cat.look = null;
    cat.welcome = null;
    act.step(this, dt, t);
    if (this.jumping) {
      cat.settle(this.short);
      this.short = 0;
    }
    if (this.screen && t - this.began < 0.55) cat.look = this.seen.copy(this.screen);
    else if (t - this.typing.at < 2.2) cat.look = this.point(this.typing.x - this.frameAt.x, this.typing.y - this.frameAt.y, 3.6, this.seen);
    // It says things to your face.
    else if (t - this.spoke < 1.1 || this.hissing > t - 1.4) cat.look = this.seen.copy(stage.camera.position);
    else if (!cat.look && this.pointer.seen && !this.still) cat.look = this.point(this.pointer.x - this.frameAt.x, this.pointer.y - this.frameAt.y, 3.4, this.seen);
    else cat.look ??= this.seen.copy(stage.camera.position);
    if (cat.stroke !== null && !asleep && this.alarm < 0.12) {
      cat.mood = "pleased";
      cat.look = stage.camera.position;
    }
    cat.purr += ((cat.mood === "pleased" || asleep ? 1 : 0) - cat.purr) * (1 - Math.exp(-dt * 5));
    cat.update(dt, t);
    if (this.snore.update(this, dt)) this.onSnore?.();

    this.letters.shake = this.still ? 0 : this.alarm * 0.12;
    this.letters.update(t, this.still);
    this.clearLetters();
    this.sun.target.position.copy(cat.at);
    this.sun.position.copy(cat.at).addScaledVector(light.sunDir.value, 8);
    this.jumping = false;
    if (show) {
      stage.render(t);
      this.onFrame?.();
    }
  }
  private readonly seen = new Vector3();

  private mood(t: number): MoodName {
    if (this.hissing && t - this.hissing < 3.2) return "cross";
    if (this.alarm > 0.12) return "startled";
    if (this.held || t - this.began < 0.55) return "interested";
    const { cue, at } = this.heard, since = t - at;
    if (since < 2.6)
      switch (cue) {
        case "sulk":
          return "sulky";
        case "wary":
          return since < 1.1 ? "startled" : "sulky";
        case "treat":
        case "play":
          return "interested";
        case "yawn":
          return "sleepy";
        case "purr":
          return "pleased";
      }
    return "unbothered";
  }

  private readonly mark = new Vector3();
  /** A small cloud in front of the big letters only looks like a stain. */
  private clearLetters() {
    const { letters, stage, weather } = this, { position, quaternion, scale } = letters.group, at = (up: number) => this.mark.set(0, up * scale.x, 0).applyQuaternion(quaternion).add(position).project(stage.camera).y;
    if (letters.showing) weather.keep.value.set(at(-0.5), at(letters.high));
    else weather.keep.value.set(3, 3);
    weather.menu.value = 1 - (2 * (64 - this.scroll)) / stage.height;
  }

  /** Called after each picture, for the few things on the page that keep up with it. */
  onFrame: (() => void) | null = null;

  best(el: Element) {
    return this.act?.best?.(el) ?? null;
  }

  /** Where the cat is on the screen, for the button that lies over it. */
  outline(out = { x: 0, y: 0, r: 0 }) {
    // The centre of a seated cat is inside the box. Keep its ears in reach.
    const { at, model, pose } = this.cat;
    const p = this.mark.setFromMatrixPosition(model.bones.head.matrixWorld).lerp(at, 1 - 0.56 * (pose.perch + pose.sit)).project(this.stage.camera);
    out.x = ((p.x + 1) / 2) * this.stage.width + this.frameAt.x;
    out.y = ((1 - p.y) / 2) * this.stage.height + this.frameAt.y;
    out.r = (this.cat.size * 1.35) / this.unit(this.cat.at.distanceTo(this.stage.camera.position));
    return out;
  }

  dispose() {
    this.gone = true;
    this.act?.settle?.();
    this.act?.leave(this);
    this.pause();
    this.stage.dispose();
  }
}
