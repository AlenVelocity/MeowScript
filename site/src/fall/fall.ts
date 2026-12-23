import { Color, DirectionalLight, Group, HemisphereLight, MathUtils, PCFShadowMap, Texture, Vector3 } from "three";
import { Cat, type MoodName, type PoseName } from "./cat";
import { loadCat } from "./cat-model";
import { loadTexture } from "./dome";
import { Letters, type Face } from "./letters";
import { lamps, Paper } from "./paper";
import { light } from "./light";
import { scenes, type SceneName } from "./scenes";
import { Stage } from "./stage";
import { Weather } from "./weather";

const { clamp, lerp, smoothstep } = MathUtils;
const NAME = "MeowScript";

/** How the cat holds itself on the way down the side of a page. */
const PASSING: Record<SceneName, DOMStringMap> = {
  dawn: { pose: "spread", heading: "-0.6", tilt: "0.6", roll: "0.2", follow: "1" },
  sky: { pose: "loll", heading: "-0.4", tilt: "0.1", roll: "2.9", follow: "1" },
  dusk: { pose: "sit", heading: "-0.35", tilt: "0", roll: "0", follow: "1" },
  night: { pose: "spread", follow: "1" },
  space: { pose: "spread", follow: "1" },
};

/** What the rest of the site can tell the sky about a program. */
export type News =
  | { type: "start"; from?: Element | null }
  | { type: "say"; text: string }
  | { type: "done"; quiet: boolean }
  | { type: "error"; cry: string }
  | { type: "stopped" }
  | { type: "typing"; x: number; y: number }
  | { type: "edited" }
  /** This much of the foot of the screen is behind the playground. */
  | { type: "cover"; height: number };

interface Section {
  name: SceneName;
  top: number;
  height: number;
}

interface Perch {
  x: number;
  y: number;
  size: number;
  data: DOMStringMap;
}

export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Something on the page that can say what a program prints, if it was the one that ran it. */
export interface Speaker {
  el: HTMLElement;
  /** What it says when nothing is running. */
  own: string;
  saying: string;
  next: string | null;
}

interface Word extends Speaker {
  group: Group;
  /** When it last began to turn over. */
  turned: number;
  width: number;
  box: Place;
  seed: number;
}

/** Something that belongs to one part of the sky, and looks after itself. */
export interface Prop {
  scene: SceneName;
  group: Group;
  speakers?: Speaker[];
  /** Gives back what it took off the page, so that it can be measured. */
  settle?(): void;
  /** The page has changed shape. */
  measure?(fall: Fall): void;
  /** Says where the cat is, instead of the page. */
  direct?(fall: Fall, dt: number, t: number): boolean;
  /** Where the camera looks, in degrees above the horizon. */
  pitch?(fall: Fall): number;
  /** What throwing the cat does here, if it isn't the usual. */
  fling?(roll: number): void;
  update(fall: Fall, dt: number, t: number): void;
}

export class Fall {
  readonly stage: Stage;
  readonly small: boolean;
  still: boolean;
  cat!: Cat;
  letters!: Letters;
  weather!: Weather;
  paper!: Paper;
  scene: SceneName = "dawn";
  /** How far through the section on screen, 0 to 1. */
  through = 0;
  /** Extra speed, from scrolling or from a loop that will not end. */
  speed = 0;
  scroll = 0;
  readonly pointer = { x: 0, y: 0, seen: false };
  private sections: Section[] = [];
  private perches: Perch[] = [];
  private words: Word[] = [];
  private readonly wordGroup = new Group();
  private props: Prop[] = [];
  private plates = new Map<string, Texture | Promise<Texture | null>>();
  private readonly sun = new DirectionalLight(0xffffff, 1);
  private readonly dome = new HemisphereLight(0xffffff, 0xffffff, 1);
  private frame = 0;
  private last = 0;
  private lastScroll = 0;
  private started = 0;
  private slow = { frames: 0, time: 0 };
  private readonly aim = new Vector3();
  private readonly to = new Vector3();
  private endless = 0;
  private running = false;
  private hissing = 0;
  private spoke = -99;
  private typing = { at: -99, x: 0, y: 0 };
  private held: { id: number; x: number; y: number; vx: number; vy: number; at: number; far: number } | null = null;
  private pushed = new Vector3();
  private push = new Vector3();
  private jumpTo = true;
  /** The one scene of a page that is not a fall. */
  private rest: SceneName | null = null;
  private speaker: Speaker | null = null;
  private readonly frameAt = { x: 0, y: 0 };
  private gone = false;
  private sign: string | null = null;
  /** Something on the page that a cat could sit on. */
  ledge: Place | null = null;
  private descent = false;
  /** How much of the left of the sky is behind the edge of the page. */
  private edge = 0;
  private cover = 0;
  /** Where paper as wide as the screen begins, on pages that have it. */
  private sheet = Infinity;
  /** Nothing of the sky can be seen, so none of it is drawn. */
  hidden = false;

  private constructor(
    readonly canvas: HTMLCanvasElement,
    options: { still: boolean; small: boolean },
  ) {
    this.still = options.still;
    this.small = options.small;
    this.stage = new Stage(canvas, options.small ? { ratio: 1.5, samples: 4, bloom: true } : { ratio: 1.75, samples: 4, bloom: true });
    this.stage.renderer.shadowMap.type = PCFShadowMap;
  }

  static async create(canvas: HTMLCanvasElement, options: { still: boolean; small: boolean }) {
    const fall = new Fall(canvas, options);
    const first = fall.where();
    const look = scenes[first];
    const [model, face, puffs, written] = await Promise.all([
      loadCat(options.small ? "/fall/cat-small.bin" : "/fall/cat.bin"),
      fetch("/fall/letters.json").then((r) => r.json() as Promise<Face>),
      loadTexture("/fall/puffs.webp", false),
      loadTexture("/fall/paper.webp", false),
      fall.plate(look.plate),
      fall.plate(look.veil),
    ]);
    if (fall.gone) return fall;
    fall.cat = new Cat(model);
    fall.cat.still = options.still;
    fall.letters = new Letters(face, face.em * 0.22, face.em * 0.014);
    fall.letters.group.visible = true;
    fall.weather = new Weather(puffs, lamps, options.small ? 10 : 18, options.small ? 70 : 170);
    fall.paper = new Paper(written);
    const { scene } = fall.stage;
    fall.sun.castShadow = true;
    fall.sun.shadow.mapSize.setScalar(options.small ? 512 : 1024);
    fall.sun.shadow.normalBias = 0.05;
    fall.sun.shadow.bias = -0.002;
    Object.assign(fall.sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 1, far: 16 });
    scene.add(fall.sun, fall.sun.target, fall.dome, model.root, fall.letters.group, fall.wordGroup, fall.weather.clouds, fall.weather.ice, fall.paper.group);
    fall.scene = first;
    fall.enter(first);
    fall.arrive();
    fall.start();
    return fall;
  }

  /** The scene this page opens on. */
  private where(): SceneName {
    const el = document.querySelector<HTMLElement>("[data-rest], [data-scene]");
    return (el?.dataset.rest ?? el?.dataset.scene ?? "dawn") as SceneName;
  }

  /** A page has just been put in front of the sky. */
  arrive() {
    if (!this.cat || this.gone) return;
    this.jumpTo = true;
    this.speaker = null;
    this.running = false;
    this.hissing = 0;
    this.lastScroll = window.scrollY;
    this.measure();
    this.home();
    // It drops in from above, on its back.
    if (!this.still && window.scrollY < 40) {
      this.push.set(0, 6.5, 0);
      this.pushed.copy(this.push);
      this.short = 3.4;
    }
  }
  private short = 0;

  private plate(name: string | null): Promise<Texture | null> | Texture | null {
    if (!name) return null;
    const known = this.plates.get(name);
    if (known) return known;
    const load = loadTexture(`/fall/${name}${this.small && !name.includes("veil") ? "-small" : ""}.webp`, !name.includes("veil"))
      .then((texture) => {
        this.plates.set(name, texture);
        if (this.cat && (scenes[this.scene].plate === name || scenes[this.scene].veil === name)) this.enter(this.scene);
        return texture;
      })
      .catch(() => null);
    this.plates.set(name, load);
    return load;
  }

  add(prop: Prop) {
    this.props.push(prop);
    prop.group.visible = prop.scene === this.scene;
    this.stage.scene.add(prop.group);
    if (this.cat) this.measure();
  }

  // ————— where things are —————

  /** Reads the page. Called when its shape changes, never while scrolling. */
  measure() {
    if (!this.cat) return;
    const { canvas, stage, letters } = this;
    this.paper.settle();
    for (const prop of this.props) prop.settle?.();
    const frame = canvas.getBoundingClientRect();
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    if (width !== stage.width || height !== stage.height) stage.resize(width, height);
    this.frameAt.x = frame.left;
    this.frameAt.y = frame.top;
    const scrolled = window.scrollY;
    const rest = document.querySelector<HTMLElement>("[data-rest]");
    this.rest = (rest?.dataset.rest as SceneName | undefined) ?? null;
    this.sign = rest?.dataset.sign ?? null;
    const sheet = document.querySelector("[data-descent]");
    this.sheet = sheet && sheet.clientWidth >= document.documentElement.clientWidth ? sheet.getBoundingClientRect().top + scrolled : Infinity;
    this.descent = !!sheet;
    this.edge = sheet && frame.left > 0 ? 120 : 0;
    const ledge = document.querySelector("[data-ledge]");
    this.ledge = ledge && this.portrait ? this.place(ledge) : null;
    this.sections = [...document.querySelectorAll<HTMLElement>("[data-scene]")].map((el) => {
      const r = el.getBoundingClientRect();
      return { name: el.dataset.scene as SceneName, top: r.top + scrolled, height: r.height };
    });
    if (this.descent) {
      // Beside something long, it falls as far as you have read.
      const all: SceneName[] = ["dawn", "sky", "dusk", "night"], long = document.documentElement.scrollHeight;
      this.sections = all.map((name, i) => ({ name, top: (long * i) / 4, height: long / 4 }));
    }
    this.perches = [...document.querySelectorAll<HTMLElement>("[data-perch]")]
      .filter((el) => el.offsetParent !== null || getComputedStyle(el).position === "fixed")
      .map((el) => {
        const p = this.place(el);
        return { x: p.x, y: p.y, size: p.w, data: el.dataset };
      });
    const before = this.words;
    this.words = [...document.querySelectorAll<HTMLElement>("[data-letters]")].map((el, i) => {
      const own = el.dataset.letters!;
      const known = before.find((word) => word.el === el && word.own === own);
      if (known) return Object.assign(known, { box: this.place(el), seed: i });
      const { group, width: w } = letters.block(own);
      this.wordGroup.add(group);
      group.visible = false;
      return { el, group, own, saying: own, next: null, turned: -9, width: w, box: this.place(el), seed: i };
    });
    for (const word of before) if (!this.words.includes(word)) this.wordGroup.remove(word.group);
    this.paper.measure(this);
    for (const prop of this.props) prop.measure?.(this);
    this.weather.resize(stage.camera.aspect);
    this.lettering(performance.now() / 1000, true);
    this.draw();
  }

  /** Where an element is on the page, measured from the corner of the sky. */
  place(el: Element): Place {
    const r = el.getBoundingClientRect();
    return { x: r.left - this.frameAt.x + r.width / 2, y: r.top - this.frameAt.y + window.scrollY + r.height / 2, w: r.width, h: r.height };
  }

  /** How far the cat has been dragged from where it belongs. */
  pushing(grounded = false) {
    return grounded && this.pushed.y < 0 ? this.lift.set(this.pushed.x, 0, 0) : this.lift.set(this.pushed.x, this.pushed.y, 0);
  }
  private readonly lift = new Vector3();

  /** Where the sky begins, on pages that it does not fill. */
  get left() {
    return this.frameAt.x;
  }
  get top() {
    return this.frameAt.y;
  }

  /** Whether this page has one scene and stays in it. */
  get resting() {
    return this.rest !== null;
  }

  get jumping() {
    return this.jumpTo;
  }

  /** The one with a say in where the cat is and where the camera looks. */
  private get prop() {
    return this.props.find((prop) => prop.scene === this.scene && (prop.direct || prop.fling));
  }

  get portrait() {
    return this.stage.width < this.stage.height;
  }

  /** The point this many units away behind a spot on the screen. */
  point(x: number, y: number, depth: number, out = new Vector3()) {
    const { camera, width, height } = this.stage;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    out.set(((x / width) * 2 - 1) * tan * camera.aspect * depth, (1 - (y / height) * 2) * tan * depth, -depth);
    return out.applyQuaternion(camera.quaternion).add(camera.position);
  }

  /** World units to a CSS pixel at this depth. */
  unit(depth: number) {
    return (2 * depth * Math.tan((this.stage.camera.fov * Math.PI) / 360)) / this.stage.height;
  }

  // ————— scenes —————

  private enter(name: SceneName) {
    this.scene = name;
    const look = scenes[name];
    // The page is lit by the same sun.
    document.documentElement.dataset.light = name;
    this.paper.tint(look.paper);
    const { dome } = this.stage;
    dome.setAir(look.air);
    const plate = this.plate(look.plate);
    const ready = plate instanceof Texture ? plate : null;
    if (ready) dome.setPlate({ texture: ready, lon: look.lon, lat: look.lat });
    dome.u.uShow.value = ready ? 1 : 0;
    dome.u.uHaze.value.set(look.haze[0].r, look.haze[0].g, look.haze[0].b, look.haze[1]);
    (dome.u.uMist.value as Color).copy(look.mist);
    if (look.moon) dome.u.uMoon.value.set(...look.moon.at.toArray(), look.moon.size);
    else dome.u.uMoon.value.w = 0;
    light.sunDir.value.copy(look.sunDir);
    light.sun.value.copy(look.sun);
    light.sky.value.copy(look.sky);
    light.ground.value.copy(look.ground);
    light.fill.value.copy(look.fill);
    light.fillDir.value.copy(look.fillDir);
    light.haze.value.copy(look.haze[0]);
    this.sun.color.copy(look.sun).multiplyScalar(Math.PI);
    this.dome.color.copy(look.sky).multiplyScalar(Math.PI);
    this.dome.groundColor.copy(look.ground).multiplyScalar(Math.PI);
    const u = this.letters.material.uniforms;
    u.uColor.value.copy(look.letters);
    u.uShade.value.copy(look.letterShade);
    const veil = this.plate(look.veil);
    u.uVeil.value = veil instanceof Texture ? veil : (this.blank ??= new Texture());
    u.uVeilRange.value.set(look.lon[0], look.lon[1], look.lat[0], look.lat[1]);
    this.lettering(performance.now() / 1000, true);
    for (const prop of this.props) {
      prop.group.visible = prop.scene === name;
      // Somebody who jumped here has left things in the air back there.
      if (prop.scene !== name) prop.settle?.();
    }
  }
  private blank: Texture | null = null;

  /** Puts the giant letters where this scene keeps them. */
  private lettering(now: number, quick = false, text = this.letters.showing || this.title) {
    const { camera } = this.stage, { letters, portrait, scene } = this;
    camera.fov = portrait ? 56 : 40;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const depth = scene === "dawn" ? 60 : 42;
    const wide = 2 * depth * tan * camera.aspect - this.edge * this.unit(depth);
    letters.neon = scene === "night";
    letters.group.quaternion.identity();
    letters.group.scale.setScalar(1);
    if (scene === "dawn") {
      if (text) letters.write(text === NAME && portrait ? "Meow\nScript" : text, wide * (portrait ? 0.88 : 0.84), Math.min(portrait ? 30 : 21, this.room()), portrait ? 4 : 2, now, quick);
      // Anything low has to come further up to be seen over the cloud in front.
      letters.group.position.set(0, -15.4 + Math.max(0, 13 - letters.high) * 0.62, -depth);
    } else if (scene === "night") {
      // On the frame, on the roof across the street.
      letters.group.position.set(0, 2.3, -depth);
      if (text) letters.write(text, Math.min(wide * 0.84, 29), 5.4, 2, now, quick);
    } else if (scene === "space") {
      // Out here there is no up, so it goes round what it is looking at.
      const { quaternion } = letters.group.rotateX((scenes.space.pitch * Math.PI) / 180);
      if (text) letters.write(text, wide * (portrait ? 0.92 : 0.8), text === this.title ? 14 : portrait ? 13 : 11, portrait ? 4 : 2, now, quick);
      letters.group.position.set(0, tan * depth * 0.2 - (text === this.title ? letters.tall / 2 : 5), -depth).applyQuaternion(quaternion);
    } else {
      letters.group.position.set(0, portrait ? 4 : 1.5, -depth);
      if (text) letters.write(text, wide * (portrait ? 0.88 : 0.84), 13, portrait ? 4 : 2, now, quick);
    }
    if (this.edge) letters.group.position.x = (this.edge / 2) * this.unit(depth);
  }

  /** How high the giant letters can be, up there with a cat over them and the playground open under them. */
  private room() {
    if (!this.cover) return 99;
    return Math.max(2, (this.stage.height - this.cover - this.feet - 56) * (this.portrait ? 0.6 : 0.76) * this.unit(60));
  }
  /** How far above the top of the playground they stand. Its cloud starts lower than it does. */
  private get feet() {
    return this.portrait ? -24 : 30;
  }

  /** What the giant letters say when nobody has asked for anything else. */
  private get title() {
    if (this.descent) return "";
    if (this.scene === "dawn") return NAME;
    return this.sign ?? (this.scene === "night" ? "Take it home" : "");
  }

  say(text: string) {
    const now = performance.now() / 1000;
    this.spoke = now;
    if (this.speaker) this.speaker.next = text;
    else this.lettering(now, this.still, text);
    this.draw();
  }

  /** Turns a word over, and puts what it has to say on the other side. */
  private turnWord(word: Word, t: number) {
    const f = (t - word.turned) / 0.62;
    if (word.next !== null && f >= 1) {
      word.turned = t;
      return 0;
    }
    if (word.next !== null && (f >= 0.5 || this.still)) {
      const { group, width } = this.letters.block(word.next);
      word.group.clear();
      word.group.add(...group.children);
      word.width = width;
      word.saying = word.next;
      word.next = null;
    }
    if (f >= 1 || this.still) return 0;
    // Half a turn away, half a turn back in from the other side.
    const e = f < 0.5 ? 2 * f * f : 1 - 2 * (1 - f) * (1 - f);
    return (e < 0.5 ? e : e - 1) * Math.PI;
  }

  // ————— news —————

  tell(news: News) {
    const now = performance.now() / 1000;
    switch (news.type) {
      case "start":
        this.running = true;
        this.endless = 0;
        this.hissing = 0;
        if (this.speaker) this.speaker.next = this.speaker.own;
        this.speaker = (news.from && [...this.words, ...this.props.flatMap((prop) => prop.speakers ?? [])].find((s) => s.el === news.from)) || null;
        break;
      case "say":
        this.say(news.text);
        this.cat.mew();
        break;
      case "done":
        this.running = false;
        if (!this.held && this.scene !== "night") this.shoveSoftly();
        break;
      case "error":
        this.running = false;
        this.hissing = now;
        this.say(news.cry);
        break;
      case "stopped":
        this.running = false;
        this.home();
        break;
      case "typing":
        this.typing = { at: now, x: news.x, y: news.y };
        break;
      case "cover":
        this.cover = news.height;
        break;
      case "edited":
        this.hissing = 0;
        if (now - this.spoke > 0.6) this.home();
        break;
    }
    this.draw();
  }

  /** Back to the name of the language, where there is one. */
  home() {
    const now = performance.now() / 1000;
    if (this.speaker) {
      if (this.speaker.saying !== this.speaker.own || this.speaker.next !== null) this.speaker.next = this.speaker.own;
      this.speaker = null;
    }
    if (this.title) this.lettering(now, this.still, this.title);
    else this.letters.clear(now);
  }

  // ————— hands —————

  grab(event: PointerEvent) {
    this.held = { id: event.pointerId, x: event.clientX, y: event.clientY, vx: 0, vy: 0, at: performance.now(), far: 0 };
  }

  drag(event: PointerEvent) {
    const held = this.held;
    if (!held || held.id !== event.pointerId) return;
    const now = performance.now(), dt = Math.max(1, now - held.at) / 1000;
    const dx = event.clientX - held.x, dy = event.clientY - held.y;
    held.vx = lerp(held.vx, dx / dt, 0.45);
    held.vy = lerp(held.vy, dy / dt, 0.45);
    held.far += Math.abs(dx) + Math.abs(dy);
    held.x = event.clientX;
    held.y = event.clientY;
    held.at = now;
    this.cat.turn(-dx * 0.012, dy * 0.008);
    const k = this.unit(7.5);
    this.push.x += dx * k;
    this.push.y -= dy * k;
  }

  /** Lets go. If it was only touched, it gets a shove, so that there is something to see. */
  release(event?: PointerEvent) {
    const held = this.held;
    if (!held || (event && held.id !== event.pointerId)) return;
    this.held = null;
    if (held.far < 6) this.shove();
    else if (this.prop?.fling) this.prop.fling(clamp(held.vx * 0.013, -26, 26));
    else {
      const old = performance.now() - held.at > 90 ? 0 : 1;
      this.cat.fling(clamp(-held.vx * 0.013, -26, 26) * old, clamp(held.vy * 0.007, -11, 11) * old, clamp(held.vx * 0.002, -4, 4) * old);
    }
  }

  /** Turns it on its back, the way a keyboard can. */
  shove() {
    const way = Math.random() > 0.5 ? 1 : -1;
    if (this.prop?.fling) return this.prop.fling(way * 15);
    this.cat.fling(way * 15, (Math.random() - 0.5) * 7, way * 1.5);
  }

  private shoveSoftly() {
    const way = Math.random() > 0.5 ? 1 : -1;
    if (this.prop?.fling) this.prop.fling(way * 5);
    else this.cat.flip(way);
  }

  get holding() {
    return this.held !== null;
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
      const dt = (ms - this.last) / 1000;
      this.last = ms;
      if (this.covered()) return;
      this.pace(dt);
      this.step(Math.min(dt, 0.06), ms / 1000);
    };
    this.frame = requestAnimationFrame(loop);
  }

  /** Which part of the page this is in. */
  private section(y: number) {
    return Math.max(0, this.sections.findLastIndex((s) => s.top <= y));
  }

  /** Whether the playground has come up, and wants the sky for what it prints. */
  get busy() {
    return this.cover > 0;
  }

  /** Whether the page is over all of it. */
  private covered() {
    const hidden = window.scrollY > this.sheet + 24;
    if (hidden !== this.hidden) {
      this.hidden = hidden;
      document.documentElement.toggleAttribute("data-covered", hidden);
      this.onFrame?.();
    }
    // The page is still lit by it.
    if (hidden) document.documentElement.dataset.light = this.sections[this.section(window.scrollY + this.stage.height / 2)]?.name ?? this.scene;
    else document.documentElement.dataset.light = this.scene;
    return hidden;
  }

  pause() {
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
    if (this.still && this.cat && !this.gone && !this.covered()) {
      this.jumpTo = true;
      for (let i = 0; i < 12; i++) this.step(0.05, 1, i === 11);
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
    const { stage, cat, weather } = this;
    const { camera } = stage;
    const scroll = window.scrollY, height = stage.height;
    const moved = scroll - this.lastScroll;
    this.lastScroll = scroll;
    this.scroll = scroll;

    // Which part of the sky this is.
    const middle = scroll + height / 2;
    let name: SceneName = this.rest ?? "dawn", white = 0;
    if (!this.rest && this.sections.length) {
      const i = this.section(middle);
      const s = this.sections[i];
      name = s.name;
      this.through = clamp((middle - s.top) / s.height, 0, 1);
      const edges = [i > 0 ? middle - s.top : 1e9, i < this.sections.length - 1 ? s.top + s.height - middle : 1e9];
      white = 1 - smoothstep(Math.min(...edges), height * 0.1, height * 0.62);
      // Get the next sky ready before it is needed.
      const next = this.sections[i + 1];
      if (next) void this.plate(scenes[next.name].plate);
    }
    if (name !== this.scene) {
      this.letters.clear(t - 9);
      this.letters.update(t, true);
      this.enter(name);
      this.home();
      this.jumpTo = true;
    }
    const look = scenes[name];

    // Speed.
    if (this.running) this.endless += dt;
    const alarm = clamp((this.endless - 0.7) / 2.5, 0, 1) * (this.running ? 1 : 0);
    const wanted = clamp(Math.abs(moved) / Math.max(dt, 0.008) / 5200, 0, 0.8) + alarm * 1.3;
    this.speed += (wanted - this.speed) * (1 - Math.exp(-dt * (wanted > this.speed ? 7 : 2.4)));
    const fast = this.speed;
    if (!this.still) weather.travel.value += dt * (2.1 + alarm * 34) + moved * 0.011;
    else weather.travel.value = scroll * 0.011;
    weather.amount.value = clamp(look.clouds * (0.85 + alarm * 0.3) + white * 1.1, 0, 1);
    weather.iceAmount.value = look.ice * (0.55 + fast * 0.9);
    weather.stretch.value = 0.05 + fast * 0.75;
    stage.look.rush.value = this.still ? 0 : clamp(fast * 0.55, 0, 0.8);
    stage.dome.u.uWhite.value = white * white * 0.94;

    // Camera. In the first section it loses the cat, then goes after it.
    const sway = this.still ? 0 : 1;
    let pitch = this.prop?.pitch?.(this) ?? look.pitch;
    if (name === "dawn" && !this.rest) pitch -= smoothstep(this.through, 0.42, 0.95) * 36;
    // The big letters stand in the clouds, so to keep their feet clear of an open playground it all goes up.
    if (name === "dawn" && !this.descent && this.cover) {
      const feet = Math.atan2(-this.letters.group.position.y, -this.letters.group.position.z);
      const above = Math.atan((height / 2 - this.cover - this.feet) * this.unit(1));
      pitch = Math.min(pitch, ((above - feet) * 180) / Math.PI);
    }
    if (name === "dawn") {
      const { scale } = this.letters.group, size = Math.min(1, this.room() / (this.letters.high || 1));
      scale.setScalar(scale.x + (size - scale.x) * (this.jumpTo ? 1 : 1 - Math.exp(-dt * 5)));
    }
    const px = this.pointer.seen ? (this.pointer.x - this.frameAt.x) / stage.width - 0.5 : 0, py = this.pointer.seen ? (this.pointer.y - this.frameAt.y) / height - 0.5 : 0;
    this.aim.x += (pitch - py * 2.2 - this.aim.x) * (this.jumpTo ? 1 : 1 - Math.exp(-dt * 5));
    this.aim.y += (-px * 3.4 * Math.min(1, camera.aspect) * (1 - this.edge / stage.width) - this.aim.y) * (this.jumpTo ? 1 : 1 - Math.exp(-dt * 3.5));
    const shake = (alarm * 0.24 + (this.hissing && t - this.hissing < 0.5 ? 0.35 * (1 - (t - this.hissing) * 2) : 0)) * sway;
    camera.rotation.set(((this.aim.x + Math.sin(t * 43) * shake) * Math.PI) / 180, ((this.aim.y + Math.sin(t * 37 + 1) * shake) * Math.PI) / 180, Math.sin(t * 0.21) * 0.006 * sway, "YXZ");
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    this.moveCat(dt, t, alarm);
    for (const prop of this.props) if (prop.scene === name) prop.update(this, dt, t);
    cat.update(dt, t);

    // Words that are near enough to see.
    const depth = 13;
    for (const word of this.words) {
      const y = word.box.y - scroll;
      const seen = y > -word.box.h && y < height + word.box.h;
      word.group.visible = seen;
      if (!seen) continue;
      const k = this.unit(depth), off = (y - height / 2) / height;
      const scale = Math.min((word.box.w * k * 0.92) / word.width, word.box.h * k * 0.82);
      this.point(word.box.x, y, depth, word.group.position);
      word.group.position.y += Math.sin(t * 0.9 + word.seed * 1.9) * 0.05 * sway;
      word.group.scale.setScalar(scale);
      const lean = (word.seed % 2 ? 1 : -1) * 0.34;
      word.group.rotation.set(this.turnWord(word, t) + 0.1 + off * 0.75 + Math.sin(t * 0.7 + word.seed) * 0.03 * sway, lean + off * 0.5 * (word.seed % 2 ? -1 : 1) + Math.sin(t * 0.53 + word.seed * 2.1) * 0.05 * sway, Math.sin(t * 0.61 + word.seed * 1.3) * 0.025 * sway + off * 0.12 * (word.seed % 2 ? 1 : -1));
    }

    this.paper.update(this, t);

    this.letters.shake = alarm * 0.12 * sway;
    this.letters.update(t, this.still);
    this.clearLetters();
    this.sun.target.position.copy(cat.at);
    this.sun.position.copy(cat.at).addScaledVector(light.sunDir.value, 8);
    this.jumpTo = false;
    if (show) {
      stage.render(t);
      this.onFrame?.();
    }
  }

  private readonly mark = new Vector3();
  private clearLetters() {
    const { letters, stage, weather } = this, { position, quaternion, scale } = letters.group, at = (up: number) => this.mark.set(0, up * scale.x, 0).applyQuaternion(quaternion).add(position).project(stage.camera).y;
    if (letters.showing) weather.keep.value.set(at(-0.5), at(letters.high));
    else weather.keep.value.set(3, 3);
  }

  /** Called after each picture, for the few things on the page that keep up with it. */
  onFrame: (() => void) | null = null;

  private moveCat(dt: number, t: number, alarm: number) {
    const { cat, stage, scroll } = this;
    const height = stage.height;
    if (!this.held) this.push.multiplyScalar(Math.exp(-dt * 2.6));
    this.pushed.lerp(this.push, 1 - Math.exp(-dt * 22));

    cat.rush = 0.85 + alarm * 1.1 + this.speed * 0.4;
    cat.attention = 0.92;
    let mood: MoodName = "unbothered";
    if (this.hissing && t - this.hissing < 3.2) mood = "cross";
    else if (alarm > 0.12) mood = "startled";
    else if (this.held) mood = "interested";
    else if (t - this.spoke < 1.4) mood = "pleased";
    cat.mood = mood;
    let pose: PoseName = "spread";

    if (!this.prop?.direct?.(this, dt, t)) {
      // The nearest place on the page set aside for it.
      let best: Perch | null = null, gap = 1e9;
      for (const perch of this.perches) {
        const d = Math.abs(perch.y - scroll - height / 2);
        if (d < gap) {
          gap = d;
          best = perch;
        }
      }
      if (this.descent && best) {
        const read = clamp(scroll / Math.max(1, document.documentElement.scrollHeight - height), 0, 1);
        best = { ...best, x: (stage.width + this.edge) / 2, y: scroll + height * (0.2 + 0.55 * read), size: (stage.width - this.edge * 0.7) * (this.scene === "dusk" ? 0.72 : 0.8), data: PASSING[this.scene] };
      }
      if (best) {
        const { data } = best;
        const depth = 7.5;
        let y = best.y - scroll, wide = best.size;
        // It hangs in the air while its place goes past. A box with a parachute needs more room to get out of sight.
        const far = data.perch === "ride" ? 2.4 : 0.9;
        y = height / 2 + clamp(y - height / 2, -height * far, height * far) * Number(data.follow ?? 0.55);
        if (data.perch === "title" && !this.descent) {
          const f = this.through;
          y = best.y - scroll * 0.15 + smoothstep(f, 0.24, 0.5) * height * 1.15 - smoothstep(f, 0.52, 0.86) * height * 0.95;
          // With the playground open the letters are higher up, and they are what there is to read.
          const above = (1 - this.weather.keep.value.y) * 0.5 * height;
          if (this.busy && above > 0 && f < 0.24) {
            wide = clamp((above - 36) / 0.62, 110, best.size);
            y = Math.min(y, above - wide * 0.25);
          }
        }
        const size = (wide * this.unit(depth)) / 2.9;
        this.point(best.x, y, depth, this.to);
        cat.size += (size - cat.size) * (this.jumpTo ? 1 : 1 - Math.exp(-dt * 4));
        // If neither the last place nor this one can be seen, there is no need to fly past on the way.
        const away = best.y !== this.perched && gap > height * 0.8;
        this.perched = best.y;
        const ease = this.jumpTo || away ? 1 : 1 - Math.exp(-dt * (data.perch === "title" ? 9 : 3.6));
        this.spot.lerp(this.to, ease);
        cat.heading = Number(data.heading ?? -0.75);
        cat.tilt = Number(data.tilt ?? -0.12);
        cat.roll = Number(data.roll ?? 0.32) + (data.spin && !this.still ? t * Number(data.spin) : 0);
        pose = (data.pose as PoseName) ?? "spread";
        cat.at.copy(this.spot).add(this.pushed);
        cat.at.y += Math.sin(t * 1.15) * 0.07 * (this.still ? 0 : 1);
        cat.at.x += Math.sin(t * 0.73) * 0.05 * (this.still ? 0 : 1);
      }
      cat.hold(pose, this.jumpTo ? 90 : 5);
    }
    if (this.jumpTo) {
      cat.settle(this.short);
      this.short = 0;
    }

    // What it looks at: what is being typed, or the pointer, or you.
    const eye = stage.camera.position;
    if (t - this.typing.at < 2.2) cat.look = this.point(this.typing.x - this.frameAt.x, this.typing.y - this.frameAt.y, 3.6, this.seen);
    else if (this.pointer.seen && !this.still) cat.look = this.point(this.pointer.x - this.frameAt.x, this.pointer.y - this.frameAt.y, 3.4, this.seen);
    else cat.look = this.seen.copy(eye);
  }
  private readonly spot = new Vector3();
  /** Which place that was. */
  private perched = 0;
  private readonly seen = new Vector3();

  /** Where the cat is on the screen, for the button that lies over it. */
  outline(out = { x: 0, y: 0, r: 0 }) {
    const p = this.cat.at.clone().project(this.stage.camera);
    out.x = ((p.x + 1) / 2) * this.stage.width + this.frameAt.x;
    out.y = ((1 - p.y) / 2) * this.stage.height + this.frameAt.y;
    out.r = (this.cat.size * 1.35) / this.unit(this.cat.at.distanceTo(this.stage.camera.position));
    return out;
  }

  dispose() {
    this.gone = true;
    this.pause();
    this.stage.dispose();
  }
}
