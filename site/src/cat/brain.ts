// What the cat's face is doing. Moods are fixed poses; springs carry the face from one to the next.
// The loop runs only while something is still moving, so a settled cat costs nothing.

export type Mood =
  | "calm"
  | "watching"
  | "chewing"
  | "content"
  | "stuck"
  | "delirious"
  | "hiss"
  | "ouch"
  | "puzzled"
  | "forbidding"
  | "pawsOff"
  | "lost"
  | "scratched"
  | "petted"
  | "wet"
  | "grudge"
  | "asleep"
  | "bored";

interface Pose {
  /** 0 is a slit, 1 fills the eye. */
  pupil: number;
  /** Upper and lower lids, 0 open to 1 shut: [left, right]. */
  lid: [number, number];
  lower: [number, number];
  /** Slant of the upper lid; positive looks angry, negative looks sorry. */
  slant: number;
  /** Ear rotation in degrees outward: [left, right]. */
  ears: [number, number];
  /** Head tilt in degrees. */
  tilt: number;
  shiver?: number;
  /** Where to look instead of at the pointer, from -1 to 1. */
  look?: [number, number];
  /** Each eye wanders off on its own. */
  loose?: boolean;
}

const POSES: Record<Mood, Pose> = {
  calm: { pupil: 0.34, lid: [0.1, 0.1], lower: [0, 0], slant: 0, ears: [0, 0], tilt: 0 },
  watching: { pupil: 0.66, lid: [0, 0], lower: [0, 0], slant: 0, ears: [-4, -4], tilt: 0 },
  chewing: { pupil: 0.3, lid: [0.42, 0.42], lower: [0.22, 0.22], slant: 0, ears: [5, 5], tilt: 0, look: [0, 0.6] },
  content: { pupil: 0.5, lid: [0.3, 0.3], lower: [0.2, 0.2], slant: -0.1, ears: [-2, -2], tilt: 0 },
  stuck: { pupil: 0.95, lid: [0, 0], lower: [0, 0], slant: 0, ears: [10, 10], tilt: 0, shiver: 1.6, look: [0, 0] },
  delirious: { pupil: 1, lid: [0, 0], lower: [0, 0], slant: 0, ears: [16, 4], tilt: 0, shiver: 3.4, loose: true },
  hiss: { pupil: 0, lid: [0.2, 0.2], lower: [0.22, 0.22], slant: 1, ears: [44, 44], tilt: 0, look: [0, 0.1] },
  ouch: { pupil: 0.1, lid: [0.72, 0.05], lower: [0.5, 0], slant: 0.5, ears: [30, 8], tilt: -2.4, look: [0.1, 0.7] },
  puzzled: { pupil: 0.55, lid: [0, 0.46], lower: [0, 0], slant: 0, ears: [-6, 24], tilt: 3.4, look: [0.8, -0.8] },
  forbidding: { pupil: 0.16, lid: [0.5, 0.5], lower: [0.12, 0.12], slant: 0.3, ears: [12, 12], tilt: 0, look: [0, 0.15] },
  pawsOff: { pupil: 0.2, lid: [0.34, 0.34], lower: [0.1, 0.1], slant: 0.8, ears: [26, 26], tilt: 0, look: [0, 0.5] },
  lost: { pupil: 1, lid: [0.04, 0.04], lower: [0, 0], slant: -1, ears: [30, 30], tilt: 0, look: [0, 0.35] },
  scratched: { pupil: 0.04, lid: [0.16, 0.16], lower: [0.16, 0.16], slant: 0.9, ears: [38, 38], tilt: 2, look: [0, 0.2] },
  petted: { pupil: 0.5, lid: [0.96, 0.96], lower: [0.3, 0.3], slant: -0.2, ears: [8, 8], tilt: 0 },
  wet: { pupil: 0, lid: [0.94, 0.94], lower: [0.62, 0.62], slant: 0.9, ears: [46, 46], tilt: -3 },
  grudge: { pupil: 0.12, lid: [0.56, 0.56], lower: [0.16, 0.16], slant: 0.8, ears: [28, 28], tilt: 0, look: [0.7, 0.5] },
  asleep: { pupil: 0.4, lid: [1, 1], lower: [0.12, 0.12], slant: -0.2, ears: [12, 12], tilt: 0 },
  bored: { pupil: 0.24, lid: [0.5, 0.5], lower: [0.04, 0.04], slant: 0, ears: [6, 6], tilt: 0 },
};

class Spring {
  velocity = 0;
  constructor(
    public value: number,
    public target = value,
    private stiffness = 190,
    private damping = 22,
  ) {}
  step(dt: number): boolean {
    const force = (this.target - this.value) * this.stiffness - this.velocity * this.damping;
    this.velocity += force * dt;
    this.value += this.velocity * dt;
    if (Math.abs(this.velocity) < 0.002 && Math.abs(this.target - this.value) < 0.0008) {
      this.value = this.target;
      this.velocity = 0;
      return false;
    }
    return true;
  }
  jump(): void {
    this.value = this.target;
    this.velocity = 0;
  }
}

interface EyeParts {
  root: SVGSVGElement;
  pupil: SVGElement;
  slit: SVGElement;
  shine: SVGElement;
  upper: SVGElement;
  lower: SVGElement;
  flip: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Brain {
  mood: Mood = "calm";
  private eyes: (EyeParts | null)[] = [];
  private ears: (HTMLElement | null)[] = [];
  private head: HTMLElement | null;
  private springs = {
    pupil: new Spring(0.34),
    slant: new Spring(0, 0, 160, 18),
    lid: [new Spring(0.1, 0.1, 420, 34), new Spring(0.1, 0.1, 420, 34)],
    lower: [new Spring(0, 0, 420, 34), new Spring(0, 0, 420, 34)],
    lookX: [new Spring(0, 0, 230, 26), new Spring(0, 0, 230, 26)],
    lookY: [new Spring(0, 0, 230, 26), new Spring(0, 0, 230, 26)],
    ear: [new Spring(0, 0, 240, 13), new Spring(0, 0, 240, 13)],
    tilt: new Spring(0, 0, 130, 14),
  };
  private focus: { x: number; y: number } | null = null;
  private blinkUntil = 0;
  private blinkTimer = 0;
  private frame = 0;
  private last = 0;
  private startle = 0;
  private startleTimer = 0;
  private visible = true;
  private level = false;
  /** A narrow screen shows less of the head, so it can't lean as far without showing its edge. */
  private lean = 1;
  private crooked = false;
  /** Called when a tilted head is straight again. */
  onStraight: (() => void) | null = null;
  private readonly observer: IntersectionObserver;

  constructor(
    root: HTMLElement,
    private readonly still: boolean,
  ) {
    this.head = root.querySelector<HTMLElement>("[data-head]");
    this.ears = [root.querySelector<HTMLElement>('[data-ear="left"]'), root.querySelector<HTMLElement>('[data-ear="right"]')];
    this.eyes = ["left", "right"].map((side) => {
      const svg = root.querySelector<SVGSVGElement>(`[data-eye="${side}"]`);
      if (!svg) return null;
      const part = (name: string) => svg.querySelector<SVGElement>(`[data-part="${name}"]`)!;
      return {
        root: svg,
        pupil: part("pupil"),
        slit: part("slit"),
        shine: part("shine"),
        upper: part("upper"),
        lower: part("lower"),
        flip: side === "right" ? -1 : 1,
      };
    });
    this.observer = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      if (this.visible) this.wake();
    });
    this.observer.observe(root);
    this.scheduleBlink();
    this.wake();
  }

  feel(mood: Mood): void {
    this.mood = mood;
    this.lean = Math.min(1, (this.head?.clientWidth ?? 900) / 900);
    this.wake();
  }

  /** Holds the head straight, whatever the mood, while someone works on the code in the mouth. */
  holdStraight(level: boolean, atOnce = false): void {
    this.level = level;
    if (level && atOnce) {
      this.springs.tilt.target = 0;
      this.springs.tilt.jump();
    }
    this.wake();
  }

  /** Look at a point in the viewport. */
  lookAt(x: number, y: number): void {
    this.focus = { x, y };
    this.wake();
  }

  lookAhead(): void {
    this.focus = null;
    this.wake();
  }

  /** A quick widening of the eyes, for sudden things. */
  startled(): void {
    this.startle = 1;
    window.clearTimeout(this.startleTimer);
    this.startleTimer = window.setTimeout(() => {
      this.startle = 0;
      this.wake();
    }, 260);
    this.wake();
  }

  flick(side: 0 | 1): void {
    if (this.still) return;
    this.springs.ear[side].velocity += 260;
    this.wake();
  }

  blink(): void {
    this.blinkUntil = performance.now() + 110;
    this.wake();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.blinkTimer);
    window.clearTimeout(this.startleTimer);
    this.observer.disconnect();
  }

  private scheduleBlink(): void {
    if (this.still) return;
    this.blinkTimer = window.setTimeout(
      () => {
        if (this.visible && !document.hidden) this.blink();
        this.scheduleBlink();
      },
      2400 + Math.random() * 4200,
    );
  }

  private wake(): void {
    if (this.frame !== 0) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private aim(now: number): void {
    const pose = POSES[this.mood];
    const s = this.springs;
    const blinking = now < this.blinkUntil;
    s.pupil.target = clamp(pose.pupil + this.startle * 0.5, 0, 1);
    s.slant.target = pose.slant;
    s.tilt.target = this.level ? 0 : pose.tilt * this.lean;
    for (const i of [0, 1] as const) {
      s.lid[i].target = blinking ? 1 : clamp(pose.lid[i] - this.startle * 0.4, 0, 1);
      s.lower[i].target = pose.lower[i];
      s.ear[i].target = pose.ears[i];
      const eye = this.eyes[i];
      if (pose.loose && !this.still) {
        const t = now / 1000;
        s.lookX[i].target = Math.sin(t * (2.1 + i * 1.3) + i * 2) * 0.95;
        s.lookY[i].target = Math.cos(t * (1.7 + i * 0.9) + i) * 0.95;
      } else if (pose.look) {
        s.lookX[i].target = pose.look[0];
        s.lookY[i].target = pose.look[1];
      } else if (this.focus && eye && !this.still) {
        const box = eye.root.getBoundingClientRect();
        const dx = this.focus.x - (box.left + box.width / 2);
        const dy = this.focus.y - (box.top + box.height / 2);
        const reach = Math.hypot(dx, dy) + box.width * 0.75;
        s.lookX[i].target = (dx / reach) * 1.05;
        s.lookY[i].target = (dy / reach) * 1.05;
      } else {
        s.lookX[i].target = 0;
        s.lookY[i].target = 0.1;
      }
    }
  }

  private tick = (now: number): void => {
    this.frame = 0;
    if (!this.visible) return;
    const dt = Math.min(0.032, (now - this.last) / 1000 || 0.016);
    this.last = now;
    this.aim(now);
    const s = this.springs;
    const all = [s.pupil, s.slant, s.tilt, ...s.lid, ...s.lower, ...s.lookX, ...s.lookY, ...s.ear];
    let moving = false;
    for (const spring of all) {
      if (this.still) spring.jump();
      else if (spring.step(dt)) moving = true;
    }
    this.draw(now);
    const crooked = s.tilt.value !== 0;
    if (this.crooked && !crooked) this.onStraight?.();
    this.crooked = crooked;
    const pose = POSES[this.mood];
    if (moving || now < this.blinkUntil || (!this.still && (pose.loose || pose.shiver))) {
      this.frame = requestAnimationFrame(this.tick);
    }
  };

  private draw(now: number): void {
    const s = this.springs;
    this.eyes.forEach((eye, i) => {
      if (!eye) return;
      const x = s.lookX[i].value * 30;
      const y = s.lookY[i].value * 17;
      const wide = clamp(s.pupil.value, 0, 1.1);
      // The right eye is the left one mirrored, so sideways movement flips with it.
      eye.pupil.setAttribute("transform", `translate(${(x * eye.flip).toFixed(2)} ${y.toFixed(2)})`);
      eye.slit.setAttribute("rx", (5 + wide * 39).toFixed(2));
      eye.slit.setAttribute("ry", (47 + wide * 2).toFixed(2));
      eye.shine.setAttribute("transform", `translate(${(x * eye.flip * 0.55).toFixed(2)} ${(y * 0.55).toFixed(2)})`);
      const lid = clamp(s.lid[i].value, -0.05, 1);
      eye.upper.setAttribute(
        "transform",
        `translate(0 ${(lid * 126).toFixed(2)}) rotate(${(s.slant.value * 15).toFixed(2)} 100 0)`,
      );
      eye.lower.setAttribute("transform", `translate(0 ${(-clamp(s.lower[i].value, 0, 1) * 62).toFixed(2)})`);
    });
    this.ears.forEach((ear, i) => {
      if (!ear) return;
      const turn = s.ear[i].value * (i === 0 ? -1 : 1);
      const flat = 1 - Math.min(0.42, Math.max(0, Math.abs(s.ear[i].value)) / 95);
      ear.style.transform = `rotate(${turn.toFixed(2)}deg) scaleY(${flat.toFixed(3)})`;
    });
    if (this.head) {
      const shake = this.still ? 0 : (POSES[this.mood].shiver ?? 0);
      const jx = shake ? Math.sin(now / 19) * shake : 0;
      const jy = shake ? Math.cos(now / 23) * shake * 0.6 : 0;
      this.head.style.transform = `translate(${jx.toFixed(2)}px, ${jy.toFixed(2)}px) rotate(${s.tilt.value.toFixed(3)}deg)`;
    }
  }
}
