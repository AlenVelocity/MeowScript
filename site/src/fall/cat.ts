import { MathUtils, Object3D, Vector3 } from "three";
import type { CatModel } from "./cat-model";
import type { Hat } from "./hat";

const { clamp, lerp } = MathUtils;
type Angles = Partial<Record<string, [x: number, y: number, z: number]>>;

/**
 * How the cat can hold itself. Angles are for the left side and mirrored for the right. Around x, a
 * positive angle swings a leg back, lifts the tail and lowers the head. Around z it spreads a leg.
 */
const poses = {
  stand: {
    tail: [0.5, 0, 0], "tail.01": [0.35, 0, 0], "tail.02": [0.3, 0, 0], "tail.03": [-0.2, 0, 0], "tail.end": [-0.35, 0, 0],
  },
  /** Belly to the ground, everything out, like someone who has done this before. */
  spread: {
    "spine.01": [-0.16, 0, 0], "spine.02": [-0.18, 0, 0], neck: [-0.22, 0, 0], head: [0.1, 0, 0],
    "leg.upper.F": [-0.95, 0, 0.95], "leg.lower.F": [-0.3, 0, 0.15], "foot.F": [0.25, 0, 0],
    "thigh.B": [0.75, 0, 0.8], "leg.upper.B": [0.25, 0, 0.1], "leg.lower.B": [0.35, 0, 0.1], "foot.B": [0.75, 0, 0],
    tail: [0.55, 0, 0], "tail.01": [0.35, 0, 0], "tail.02": [0.3, 0, 0], "tail.03": [0.2, 0, 0], ear: [-0.25, 0, -0.1],
  },
  /** On its back, paws loose. */
  loll: {
    "spine.01": [0.18, 0, 0], "spine.02": [0.16, 0, 0], neck: [0.1, 0, 0],
    "leg.upper.F": [-0.75, 0, 0.28], "leg.lower.F": [1.25, 0, 0], "foot.F": [0.9, 0, 0],
    "thigh.B": [-0.5, 0, 0.42], "leg.upper.B": [0.35, 0, 0], "leg.lower.B": [-0.45, 0, 0], "foot.B": [0.9, 0, 0],
    tail: [-0.35, 0, 0], "tail.01": [-0.3, 0, 0], "tail.02": [-0.25, 0, 0], "tail.03": [-0.2, 0, 0],
  },
  /** Folded up to spin faster. */
  tuck: {
    "spine.01": [0.35, 0, 0], "spine.02": [0.35, 0, 0], neck: [0.15, 0, 0],
    "leg.upper.F": [0.35, 0, 0.1], "leg.lower.F": [-1.5, 0, 0], "foot.F": [0.6, 0, 0],
    "thigh.B": [-0.85, 0, 0.15], "leg.upper.B": [0.9, 0, 0], "leg.lower.B": [-0.7, 0, 0], "foot.B": [0.4, 0, 0],
    tail: [0.2, 0, 0], "tail.01": [0.3, 0, 0], "tail.02": [0.3, 0, 0],
  },
  /** Legs down and stiff, just before the ground. */
  reach: {
    "spine.01": [-0.05, 0, 0], neck: [0.22, 0, 0], head: [0.12, 0, 0],
    "leg.upper.F": [-0.35, 0, 0.14], "leg.lower.F": [-0.12, 0, 0], "foot.F": [-0.15, 0, 0],
    "thigh.B": [0.2, 0, 0.14], "leg.upper.B": [-0.15, 0, 0], "leg.lower.B": [0.1, 0, 0], "foot.B": [0.25, 0, 0],
    tail: [0.9, 0, 0], "tail.01": [0.4, 0, 0], "tail.02": [0.2, 0, 0], ear: [-0.1, 0, 0],
  },
  /** Taking the weight. */
  crouch: {
    "spine.01": [0.12, 0, 0], "spine.02": [0.05, 0, 0], neck: [-0.1, 0, 0],
    "leg.upper.F": [0.75, 0, 0.12], "leg.lower.F": [-1.25, 0, 0], "foot.F": [0.5, 0, 0],
    "thigh.B": [-0.85, 0, 0.2], "leg.upper.B": [1.0, 0, 0], "leg.lower.B": [-0.75, 0, 0], "foot.B": [0.6, 0, 0],
    tail: [0.55, 0, 0], "tail.01": [0.4, 0, 0], "tail.02": [0.3, 0, 0],
  },
  sit: {
    torso: [-0.6, 0, 0], "spine.01": [-0.12, 0, 0], "spine.02": [0.18, 0, 0], neck: [0.3, 0, 0], head: [0.32, 0, 0],
    "leg.upper.F": [0.56, 0, 0.02], "leg.lower.F": [-0.04, 0, 0], "foot.F": [0, 0, 0],
    "thigh.B": [-1.25, 0, 0.35], "leg.upper.B": [1.95, 0, 0], "leg.lower.B": [-1.2, 0, 0], "foot.B": [0.7, 0, 0],
    tail: [0.66, 0.35, 0], "tail.01": [0.05, 0.6, 0], "tail.02": [0, 0.6, 0], "tail.03": [0, 0.55, 0], "tail.end": [0, 0.4, 0],
  },
  loaf: {
    neck: [-0.12, 0, 0], head: [0.05, 0, 0],
    "leg.upper.F": [1.0, 0, 0.05], "leg.lower.F": [-2.35, 0, 0], "foot.F": [0.6, 0, 0],
    "thigh.B": [-1.0, 0, 0.2], "leg.upper.B": [1.5, 0, 0], "leg.lower.B": [-1.45, 0, 0], "foot.B": [0.95, 0, 0],
    tail: [-0.12, 0.5, 0], "tail.01": [0.02, 0.6, 0], "tail.02": [0, 0.65, 0], "tail.03": [0, 0.6, 0], "tail.end": [0, 0.5, 0],
  },
  /** In a box, with the tail up behind it where there is room. */
  perch: {
    torso: [-0.6, 0, 0], "spine.01": [-0.12, 0, 0], "spine.02": [0.18, 0, 0], neck: [0.3, 0, 0], head: [0.32, 0, 0],
    "leg.upper.F": [0.56, 0, 0.02], "leg.lower.F": [-0.04, 0, 0], "foot.F": [0, 0, 0],
    "thigh.B": [-1.25, 0, 0.35], "leg.upper.B": [1.95, 0, 0], "leg.lower.B": [-1.2, 0, 0], "foot.B": [0.7, 0, 0],
    tail: [1.5, 0.3, 0], "tail.01": [0.5, 0.2, 0], "tail.02": [0.35, 0.1, 0], "tail.03": [-0.2, 0, 0], "tail.end": [-0.5, 0, 0],
  },
  /** Asleep in the same box, with its chin and its paws on the edge of it. */
  doze: {
    torso: [-0.6, 0, 0], "spine.01": [-0.02, 0, 0], "spine.02": [0.3, 0, 0], neck: [0.5, 0, 0], head: [0.34, 0, 0],
    "leg.upper.F": [-1.3, 0, 0.16], "leg.lower.F": [0.1, 0, 0], "foot.F": [1.0, 0, 0],
    "thigh.B": [-1.25, 0, 0.35], "leg.upper.B": [1.95, 0, 0], "leg.lower.B": [-1.2, 0, 0], "foot.B": [0.7, 0, 0],
    tail: [0.2, 0.1, 0], "tail.01": [0.3, 0.1, 0], "tail.02": [0.3, 0, 0], "tail.03": [0.2, 0, 0],
    ear: [0.12, 0, 0.12],
  },
} satisfies Record<string, Angles>;

export type PoseName = keyof typeof poses;

export interface Mood {
  lid: number;
  low: number;
  slant: number;
  pupil: number;
  /** How far the ears are back. */
  ears: number;
}

const moods = {
  unbothered: { lid: 0.36, low: 0.06, slant: 0.04, pupil: 0.5, ears: 0 },
  sleepy: { lid: 0.62, low: 0.12, slant: 0, pupil: 0.4, ears: 0.05 },
  pleased: { lid: 0.82, low: 0.27, slant: 0, pupil: 0.5, ears: 0 },
  interested: { lid: 0.12, low: 0.0, slant: 0, pupil: 0.95, ears: -0.25 },
  startled: { lid: -0.02, low: -0.02, slant: 0, pupil: 1.0, ears: 0.5 },
  /** Not angry. Disappointed. */
  sulky: { lid: 0.47, low: 0.12, slant: 0.24, pupil: 0.3, ears: 0.45 },
  asleep: { lid: 0.66, low: 0.51, slant: -0.02, pupil: 0.4, ears: 0.12 },
  cross: { lid: 0.34, low: 0.16, slant: 0.42, pupil: 0.12, ears: 1.0 },
} satisfies Record<string, Mood>;

export type MoodName = keyof typeof moods;

/** A value on a spring. */
class Spring {
  v = 0;
  constructor(public x: number, public stiffness: number, public damping: number) {}
  step(target: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.stiffness - this.v * this.damping) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

const TURN = Math.PI * 2;
const near = (angle: number, target: number) => target + Math.round((angle - target) / TURN) * TURN;
/** Up quickly, a while there, and down again: 0 at both ends and 1 in between. */
const there = (f: number, up: number, down: number) => (f <= 0 || f >= 1 ? 0 : MathUtils.smoothstep(f, 0, up) * (1 - MathUtils.smoothstep(f, 1 - down, 1)));
/** Things it does once, and how many seconds each takes. */
const TRICKS = { mew: 0.62, hiss: 1.25, yawn: 2.3, lick: 1.5, bat: 1.5 };
export type Trick = keyof typeof TRICKS;
/** One breath of a cat that is asleep. */
export const BREATH = 3.1;
const LIMBS = ["leg.upper.F", "leg.lower.F", "foot.F", "thigh.B", "leg.upper.B", "leg.lower.B", "foot.B", "ear"];

/**
 * Everything the cat does by itself. The stage says where it is and roughly what it is up to; it
 * works out how to hold its legs, and it always ends up the right way round.
 */
export class Cat {
  readonly at = new Vector3();
  /** Where it is facing: 0 is towards the camera's side of the world. */
  heading = 0;
  tilt = 0;
  /** The roll it is happy with. Half a turn is on its back. */
  roll = 0;
  size = 1;
  /** How fast the air is going past, 0 to 1. More than 1 is alarming. */
  rush = 1;
  /** What it is looking at, in the world, or nothing. */
  look: Vector3 | null = null;
  /** Time relative to the TV switch, in seconds. Negative while it is still dark. */
  welcome: number | null = null;
  attention = 1;
  mood: MoodName = "unbothered";
  still = false;
  readonly pose: Record<PoseName, number> = { stand: 0, spread: 1, loll: 0, tuck: 0, reach: 0, crouch: 0, sit: 0, loaf: 0, perch: 0, doze: 0 };
  private want: PoseName = "spread";
  private poseSpeed = 5;
  private readonly yaw = new Spring(0, 14, 5.5);
  private readonly pitch = new Spring(0, 16, 5.5);
  // The two halves of a cat turn separately. That is the whole trick.
  private readonly front = new Spring(0, 60, 11);
  private readonly rear = new Spring(0, 34, 8.2);
  private readonly face: Mood = { ...moods.unbothered };
  private readonly gaze = { x: 0, y: 0 };
  private readonly headTurn = { x: new Spring(0, 90, 16), y: new Spring(0, 90, 16) };
  private tumble = 0;
  private blink = { next: 2, at: -9, twice: false };
  private flick = { next: 3, at: -9, side: "L" };
  private readonly did: Record<Trick, number> = { mew: -9, hiss: -9, yawn: -9, lick: -9, bat: -9 };
  private paw: "L" | "R" = "R";
  asleep = false;
  /** How far it has nodded off, from 0 to 1. */
  doze = 0;
  /** How hard it is purring. You can see it. */
  purr = 0;
  /** Which cheek is being stroked, from screen left to right. */
  stroke: number | null = null;
  private nuzzle = 0;
  private cheek = 0;
  private clock = 0;
  private readonly holder = new Object3D();

  constructor(readonly model: CatModel, private readonly hat: Hat | null = null) {}

  hold(pose: PoseName, speed = 5) {
    this.want = pose;
    this.poseSpeed = speed;
  }

  /** Throw it. It spends a moment falling any old way before it does something about it. */
  fling(roll: number, pitch: number, yaw: number) {
    this.front.v += roll;
    this.rear.v += roll * 0.9;
    this.pitch.v += pitch;
    this.yaw.v += yaw;
    if (Math.abs(roll) + Math.abs(pitch) > 5) this.tumble = 0.42;
  }

  /** Turned by hand while it is held. */
  turn(roll: number, pitch: number) {
    this.front.x += roll;
    this.rear.x += roll;
    this.pitch.x += pitch;
    this.tumble = Math.max(this.tumble, 0.12);
  }

  /** A full turn for its own amusement. */
  flip(way = 1) {
    this.front.v += way * 17;
    this.rear.v += way * 13;
    this.tumble = Math.max(this.tumble, 0.2);
  }

  /** Puts it straight where it is meant to be, or that many radians short of it. */
  settle(short = 0) {
    this.yaw.x = this.heading;
    this.pitch.x = this.tilt;
    this.front.x = this.rear.x = this.roll + short;
    this.yaw.v = this.pitch.v = this.front.v = this.rear.v = 0;
    this.tumble = 0;
  }

  do(trick: Trick) {
    if (trick === "bat") this.paw = this.paw === "L" ? "R" : "L";
    this.did[trick] = this.clock;
  }

  /** Stops whatever it was in the middle of. */
  drop() {
    for (const trick of Object.keys(this.did) as Trick[]) this.did[trick] = -9;
  }

  /** How far through one of those it is. Less than 0 or more than 1 is not at all. */
  private doing(trick: Trick) {
    return this.still ? 9 : (this.clock - this.did[trick]) / TRICKS[trick];
  }

  /** How far through a breath it is, while it is asleep. */
  get breath() {
    return (this.clock / BREATH) % 1;
  }

  get wrongWayUp() {
    return Math.abs(this.front.x - near(this.front.x, this.roll)) > 0.7 || Math.abs(this.pitch.x - this.tilt) > 0.9;
  }

  update(dt: number, t: number) {
    dt = Math.min(dt, 0.05);
    this.clock = t;
    const { model } = this;
    const { bones } = model;
    this.tumble = Math.max(0, this.tumble - dt);
    const loose = this.tumble > 0;

    // Front first, then the back is brought round after it.
    const drift = this.still ? 0 : 1;
    this.doze += ((this.asleep ? 1 : 0) - this.doze) * (this.still ? 1 : 1 - Math.exp(-dt * (this.asleep ? 2.6 : 6)));
    const yawn = there(this.doing("yawn"), 0.3, 0.3), hiss = there(this.doing("hiss"), 0.1, 0.4), bat = this.doing("bat");
    const rollTo = near(this.front.x, this.roll) + drift * 0.09 * Math.sin(t * 0.83);
    const k = loose ? 0.04 : 1;
    this.front.stiffness = 60 * k;
    this.front.damping = loose ? 0.6 : 10.5;
    this.rear.stiffness = 40 * (loose ? 1.2 : 1);
    this.rear.damping = loose ? 3 : 8;
    const front = this.front.step(rollTo, dt);
    const rear = this.rear.step(loose ? front : lerp(front, rollTo, 0.35), dt);
    this.pitch.stiffness = 16 * k;
    this.pitch.damping = loose ? 0.7 : 5.2;
    const pitch = this.pitch.step(near(this.pitch.x, this.tilt) + drift * 0.07 * Math.sin(t * 0.61 + 1), dt);
    const yaw = this.yaw.step(this.heading + drift * 0.10 * Math.sin(t * 0.47 + 2), dt);

    const righting = clamp(Math.abs(front - rollTo) / 2.2 + Math.abs(front - rear) / 1.6, 0, 1);
    for (const name of Object.keys(this.pose) as PoseName[]) {
      let target = name === this.want ? 1 : 0;
      if (this.rush > 0.05) {
        if (name === "tuck") target = Math.max(target, righting * 0.9);
        else target *= 1 - righting * 0.9;
      }
      this.pose[name] += (target - this.pose[name]) * (1 - Math.exp(-dt * (name === "tuck" ? 11 : this.poseSpeed)));
    }

    this.holder.rotation.set(pitch, yaw, rear, "YXZ");
    model.root.position.copy(this.at);
    model.root.quaternion.copy(this.holder.quaternion);
    model.root.scale.setScalar(this.size);

    const total = Object.values(this.pose).reduce((a, b) => a + b, 0) || 1;
    const sum = (bone: string, axis: number) => {
      let value = 0;
      for (const name of Object.keys(this.pose) as PoseName[]) value += ((poses[name] as Angles)[bone]?.[axis] ?? 0) * this.pose[name];
      return value / total;
    };
    const air = this.rush * drift;
    const flutter = (seed: number, speed = 1) => (Math.sin(t * 9.1 * speed + seed) * 0.6 + Math.sin(t * 15.7 * speed + seed * 2.3) * 0.4) * air;
    LIMBS.forEach((limb, i) => {
      for (const side of ["L", "R"] as const) {
        const m = side === "L" ? 1 : -1;
        const loosen = limb.startsWith("foot") ? 0.13 : limb === "ear" ? 0.07 : 0.045;
        const s = i * 1.7 + (m > 0 ? 0 : 2.6);
        const slow = Math.sin(t * 1.3 + s) * 0.06 * air;
        bones[`${limb}.${side}`].rotation.set(
          sum(limb, 0) + flutter(s) * loosen + slow,
          m * sum(limb, 1),
          m * sum(limb, 2) + flutter(s + 4) * loosen * 0.6 + slow * m,
          "ZXY",
        );
      }
    });
    // A swipe or two at nothing.
    if (bat > 0 && bat < 1) {
      const up = there(bat, 0.18, 0.25), swing = Math.sin(bat * TURN * 2.2), m = this.paw === "L" ? 1 : -1;
      bones[`leg.upper.F.${this.paw}`].rotation.x += up * (-1.75 + swing * 0.3);
      bones[`leg.upper.F.${this.paw}`].rotation.z += up * m * (0.12 - swing * 0.3);
      bones[`leg.lower.F.${this.paw}`].rotation.x += up * (-0.55 - swing * 0.5);
      bones[`foot.F.${this.paw}`].rotation.x += up * (0.35 + swing * 0.7);
    }
    const twist = front - rear;
    bones["spine.01"].rotation.set(sum("spine.01", 0), 0, twist * 0.5, "ZXY");
    bones["spine.02"].rotation.set(sum("spine.02", 0), 0, twist * 0.5, "ZXY");
    // In through the nose. You only notice when nothing else is moving.
    const breathe = Math.sin((this.asleep ? this.breath : (t / 3.6) % 1) * TURN) * drift, hum = Math.sin(t * 150) * 0.004 * this.purr * drift;
    bones["spine.02"].rotation.x += breathe * (0.012 + 0.03 * this.doze) + hum;
    bones.torso.rotation.set(sum("torso", 0), 0, hum);

    ["tail", "tail.01", "tail.02", "tail.03", "tail.end"].forEach((name, i) => {
      const wave = Math.sin(t * (2.1 + air * 3.4) - i * 0.9) * (0.09 + 0.05 * i) * (0.6 + air * 0.8) * drift;
      const up = Math.sin(t * (1.4 + air * 5.2) - i * 1.1 + 1) * 0.05 * (0.4 + air) * drift;
      bones[name].rotation.set(sum(name, 0) + up, sum(name, 1) + wave, 0, "YXZ");
    });

    // Head: looks where it is looking, as far as a neck goes. Eyes get there first.
    const target = { x: 0, y: 0 };
    if (this.look && !loose && !this.asleep) {
      bones.neck.parent!.updateWorldMatrix(true, false);
      const local = bones.neck.parent!.worldToLocal(this.look.clone()).sub(bones.neck.position);
      local.y -= 0.45;
      target.y = clamp(Math.atan2(local.x, local.z), -1.35, 1.35) * this.attention;
      target.x = clamp(-Math.atan2(local.y, Math.hypot(local.x, local.z)), -1.0, 0.95) * this.attention;
    }
    // Lift the chin into the hand and follow a stroke with the cheek.
    const pleased = this.stroke !== null && !loose && !this.asleep && this.mood === "pleased";
    const ease = 1 - Math.exp(-dt * 16);
    this.nuzzle += ((pleased ? drift : 0) - this.nuzzle) * (this.still ? 1 : 1 - Math.exp(-dt * (pleased ? 9 : 5)));
    this.cheek += ((this.stroke ?? 0) - this.cheek) * ease;
    const rub = this.nuzzle * (this.cheek * 0.8 + 0.2 * Math.sin(t * 5));
    target.x -= this.nuzzle * 0.32;
    target.y += rub * 0.24;
    this.gaze.x += (target.x - this.gaze.x) * ease;
    this.gaze.y += (target.y - this.gaze.y) * ease;
    const hx = this.headTurn.x.step(target.x, dt), hy = this.headTurn.y.step(target.y, dt);
    const looking = this.look ? this.attention * (1 - this.doze) : 0;
    bones.neck.rotation.set(sum("neck", 0) * (1 - looking) + hx * 0.4, hy * 0.42, 0, "YXZ");
    bones.head.rotation.set(sum("head", 0) * (1 - looking) + hx * 0.55, hy * 0.52, Math.sin(t * 0.7) * 0.03 * drift * (1 - this.doze) + hy * -0.08 + this.doze * 0.09, "YXZ");
    bones.neck.rotation.z -= rub * 0.18;
    bones.head.rotation.z -= rub * 0.24;
    bones.head.rotation.x -= breathe * (0.006 + 0.03 * this.doze) + hum;

    // Face.
    const mood = moods[loose ? "startled" : this.asleep ? "asleep" : this.mood];
    for (const key of Object.keys(mood) as (keyof Mood)[]) this.face[key] += (mood[key] - this.face[key]) * (this.still ? 1 : 1 - Math.exp(-dt * (this.asleep ? 3 : 12)));
    const hello = this.welcome;
    if (hello !== null) {
      this.blink.next = t + 2;
      this.flick.next = t + 1;
    }
    if (!this.still && !this.asleep && t > this.blink.next) {
      this.blink.at = t;
      this.blink.next = t + (this.blink.twice ? 0.26 : 2.4 + ((t * 7.31) % 1) * 4);
      this.blink.twice = !this.blink.twice && (t * 3.7) % 1 > 0.75;
    }
    const b = this.still ? 9 : t - this.blink.at;
    const slow = hello === null ? 0 : there((hello - 0.67) / 0.58, 0.36, 0.46);
    const shut = Math.max(b < 0.18 ? Math.sin((b / 0.18) * Math.PI) : 0, yawn, slow);
    const eyes = model.eyes;
    eyes.lid.value = lerp(this.face.lid, Math.max(0.74, this.face.lid), shut);
    eyes.low.value = lerp(this.face.low, Math.max(0.4, this.face.low), shut);
    eyes.slant.value = this.face.slant;
    eyes.pupil.value = this.face.pupil;
    eyes.gaze.set(clamp((this.gaze.y - hy) * 0.9 + target.y * 0.08, -0.5, 0.5), clamp(-(this.gaze.x - hx) * 0.9 - target.x * 0.06, -0.4, 0.4), 1).normalize();
    if (!this.still && t > this.flick.next) {
      this.flick.at = t;
      this.flick.side = (t * 5.1) % 1 > 0.5 ? "L" : "R";
      this.flick.next = t + (this.asleep ? 4 : 1.8) + ((t * 9.7) % 1) * 4;
    }
    for (const side of ["L", "R"] as const) {
      const m = side === "L" ? 1 : -1;
      const f = t - this.flick.at;
      const twitch = this.flick.side === side && f < 0.22 ? Math.sin((f / 0.22) * TURN) * 0.35 : 0;
      const ear = bones[`ear.${side}`].rotation;
      // The near ear catches the switch a fraction before the head follows.
      const listen = hello === null ? 0 : there((hello - (m > 0 ? 0.05 : 0)) / 0.42, 0.25, 0.6);
      const back = Math.max(this.face.ears, yawn * 0.7);
      ear.x += -back * 0.75 + this.nuzzle * 0.14;
      ear.y += m * back * 0.5 - listen * 0.36;
      ear.z += m * (back > 0 ? -back * 0.55 : 0.05) + twitch + m * listen * 0.22;
    }
    // Mouth.
    const mewing = this.doing("mew"), mew = there(mewing, 0.28, 0.55) * 0.62, lick = this.doing("lick"), licking = there(lick, 0.15, 0.2);
    const tongue = licking * (0.5 + 0.5 * Math.sin(lick * TURN * 2 - 1.2));
    // A cat that is asleep lets some of the air out through its lips.
    const puff = this.doze * 0.05 * Math.max(0, Math.sin(this.breath * TURN)) * drift;
    model.gape(Math.max(mew, yawn, hiss * (0.62 + 0.05 * Math.sin(t * 60)), licking * 0.16, puff), Math.max(tongue, yawn * 0.35));
    bones.head.rotation.x -= mew * 0.28 + yawn * 0.42 - hiss * 0.12;
    bones["spine.02"].rotation.x -= yawn * 0.14 - hiss * 0.1;
    model.whiskerWind.value.set(0.06 * Math.sin(t * 1.9), Math.min(1.4, this.rush) * 0.85, 0.05 * Math.sin(t * 1.3)).multiplyScalar(0.34 * this.size);
    model.whiskerWind.value.y *= 1 + 0.25 * Math.sin(t * 21) * drift;
    this.hat?.hang(dt, t, this.size, this.rush, this.still);
  }

  /** How far its lowest paw is below the middle of it. */
  get soles() {
    let low = 0;
    this.model.root.updateMatrixWorld(true);
    for (const name of ["foot.F.L", "foot.F.R", "foot.B.L", "foot.B.R"]) low = Math.max(low, this.at.y - this.toe.setFromMatrixPosition(this.model.bones[name].matrixWorld).y);
    return low + 0.13 * this.size;
  }
  private readonly toe = new Vector3();
}
