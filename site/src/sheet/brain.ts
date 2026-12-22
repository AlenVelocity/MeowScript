// What the cat does. It has a place to lie on each part of the page, and moves to the next one as
// you scroll. A pointer that lingers on open sheet gets hunted. A program that never ends makes it
// run laps. Everything else it ignores.

import type { Cat, PoseName } from "./cat";

export interface Spot {
  x: number;
  y: number;
  pose: PoseName;
  /** At the end of the sheet, with its tail over the edge. */
  hang?: boolean;
  /** Its head has to be on the right, because there is something else on that side. */
  right?: boolean;
}

export interface View {
  top: number;
  height: number;
  width: number;
}

export interface World {
  view: View;
  spots: Spot[];
  /** How far across it keeps you company where there is no spot, or null to stay put. */
  roam: number | null;
  /** Page position of a pointer over open sheet, or null. */
  pointer: { x: number; y: number; still: number } | null;
  /** Page position of the text cursor while someone is typing. */
  caret: { x: number; y: number } | null;
}

type Mood = "going" | "winding" | "resting" | "stalking" | "aiming" | "leaping" | "landed" | "laps" | "hissing";

/** Walking straight down the page the cat is a blob, so it goes down in zigzags. */
const STEEPEST_WALK = 0.7;
const STEEPEST_RUN = 0.92;

export class Brain {
  mood: Mood = "going";
  private clock = 0;
  private lane = 1;
  private spot: Spot | null = null;
  private wound = 0;
  private leap = { fromX: 0, fromY: 0, toX: 0, toY: 0, t: 0 };
  private rested = 0;
  /** Which way it will be facing when it gets to its spot. */
  private side = 0;
  /** Places to pass through on the way to its spot. */
  private route: { x: number; y: number }[] = [];
  private lap = 0;
  /** On a page it hasn't been on yet. */
  private fresh = false;
  /** It was left behind and is making up for it. */
  private hurry = false;
  private gazeDrift = 0;
  /** Seconds of purring left. */
  private pleased = 0;
  /** Called when it lands, with where and how hard. */
  onLand: ((x: number, y: number, force: number) => void) | null = null;

  constructor(private readonly cat: Cat) {}

  /** Only breathing. */
  get idle(): boolean {
    return this.mood === "resting" && this.clock > 1.5 && this.cat.speed === 0 && this.cat.purr < 0.02;
  }

  private become(mood: Mood, pose?: PoseName): void {
    this.mood = mood;
    this.clock = 0;
    if (mood === "going") this.side = 0;
    else this.hurry = false;
    if (pose) this.cat.pose = pose;
  }

  /** Walks on from the left, the long way round. */
  enter(...through: { x: number; y: number }[]): void {
    const { cat } = this;
    cat.place(-60 * cat.size, through[0].y, 0);
    cat.speed = 170 * cat.size;
    this.route = through;
    this.become("going", "walk");
  }

  startLaps(): void {
    this.lap = 0;
    this.become("laps", "walk");
  }

  /** Whatever it was doing is over. */
  calm(): void {
    if (this.mood === "laps") this.become("going", "walk");
    if (this.mood === "hissing") this.become("resting", "sit");
  }

  hiss(): void {
    this.cat.speed = 0;
    this.become("hissing", "arch");
  }

  /** Something was purred at it, or it is being petted. */
  please(seconds: number): void {
    this.pleased = Math.max(this.pleased, seconds);
  }

  /** Someone tapped the sheet. It stops pretending not to have noticed. */
  tease(): void {
    this.rested = 99;
    if (this.mood === "resting" && this.cat.pose === "curl") this.become("resting", "sit");
  }

  /** Another page. It comes in from the side, next to wherever it is going to lie. */
  arrive(): void {
    this.route = [];
    this.fresh = true;
    this.become("going", "walk");
  }

  private choose({ view, spots, roam }: World): Spot | null {
    const eye = view.top + view.height * 0.55;
    let best: Spot | null = null;
    let distance = Infinity;
    for (const spot of spots) {
      if (spot.y < view.top + 40 || spot.y > view.top + view.height + 30) continue;
      // Changing its mind has to be worth getting up for.
      const d = Math.abs(spot.y - eye) - (spot === this.spot ? view.height * 0.18 : 0);
      if (d < distance) {
        distance = d;
        best = spot;
      }
    }
    if (best || roam === null) return best;
    // Somewhere beside what is being read, until that has mostly gone by.
    const where = this.spot ? (this.spot.y - view.top) / view.height : -1;
    if (this.spot && this.spot.x === roam && where > 0.3 && where < 1) return this.spot;
    return { x: roam, y: view.top + view.height * (where > 1 ? 0.5 : 0.8), pose: "sit" };
  }

  /** Appears at the nearest edge of what is visible, if it has been left behind. */
  private keepUp({ view }: World, target: Spot): void {
    const { cat } = this;
    const far = 150 * cat.size;
    const above = cat.rump.y < view.top - far && cat.y < view.top - far;
    const below = cat.rump.y > view.top + view.height + far * 1.6 && cat.y > view.top + view.height + far * 1.6;
    if (!above && !below && !this.fresh) return;
    const side = target.x > view.width / 2 ? 1 : -1;
    const y = above ? view.top - far * 0.5 : view.top + view.height + far * 1.1;
    // From above or below only if that isn't most of the way across the screen.
    if (this.fresh || Math.abs(target.y - y) > view.height * 0.6) {
      const from = target.right ? -1 : side;
      cat.place(from < 0 ? -60 * cat.size : view.width + 60 * cat.size, target.y, from < 0 ? 0 : Math.PI);
    } else {
      cat.place(
        Math.min(view.width * 0.9, Math.max(view.width * 0.1, target.x - side * view.width * 0.24)),
        y,
        above ? Math.PI / 2 - side * 0.7 : -Math.PI / 2 + side * 0.7,
      );
    }
    cat.speed = 320 * cat.size;
    this.hurry = true;
    this.fresh = false;
    this.lane = side;
  }

  private go(dt: number, x: number, y: number, width: number, top: number): number {
    const { cat } = this;
    const dx = x - cat.x;
    const dy = y - cat.y;
    const distance = Math.hypot(dx, dy);
    let want = Math.atan2(dy, dx);
    const running = cat.speed > 260 * cat.size;
    const steepest = running ? STEEPEST_RUN : STEEPEST_WALK;
    if (distance > 130 * cat.size && Math.abs(Math.sin(want)) > Math.sin(steepest)) {
      const past = (cat.x - x) * this.lane;
      if (past > width * 0.22 || cat.x * this.lane > (this.lane > 0 ? width * 0.86 : -width * 0.14)) this.lane *= -1;
      want = Math.atan2(Math.sign(dy) * Math.sin(steepest), this.lane * Math.cos(steepest));
    } else {
      this.lane = Math.sign(dx) || this.lane;
    }
    const speed = Math.min(top, 40 * cat.size + distance * 1.7);
    const off = cat.steer(want, (Math.max(cat.speed, 60 * cat.size) / (50 * cat.size)) * dt);
    const goal = speed * (Math.abs(off) > 1.2 ? 0.55 : 1);
    cat.speed += (goal - cat.speed) * (1 - Math.exp(-dt * 5));
    return distance;
  }

  private stop(dt: number): void {
    this.cat.speed *= Math.exp(-dt * 9);
    if (this.cat.speed < 2) this.cat.speed = 0;
  }

  /** The face always turns somewhat towards you, which is also what makes both ears show. */
  private face(dt: number, x: number, y: number): void {
    const { cat } = this;
    const across = Math.max(-1, Math.min(1, (x - cat.x) / (260 * cat.size)));
    const away = y < cat.y - 120 * cat.size && Math.abs(across) < 0.7;
    cat.look(away ? -Math.PI / 2 + across * 0.7 : Math.PI / 2 - across * 0.75, dt * 4.5);
  }

  update(dt: number, world: World): void {
    const { cat } = this;
    const { view, pointer, caret } = world;
    this.clock += dt;
    cat.bristle += ((this.mood === "hissing" ? 1 : 0) - cat.bristle) * (1 - Math.exp(-dt * 12));
    this.pleased = this.mood === "hissing" ? 0 : Math.max(0, this.pleased - dt);
    cat.purr += ((this.pleased > 0 ? 1 : 0) - cat.purr) * (1 - Math.exp(-dt * 7));
    cat.wiggle += ((this.mood === "aiming" ? 1 : 0) - cat.wiggle) * (1 - Math.exp(-dt * 10));

    // Lying down or making itself big, it turns side on.
    cat.straighten = this.mood === "hissing" ? 9 : this.mood === "resting" && cat.pose !== "curl" ? 1.6 : 0;

    const spot = this.choose(world);
    cat.hang += ((spot?.hang && this.mood === "resting" ? 1 : 0) - cat.hang) * (1 - Math.exp(-dt * 2.5));
    const elsewhere = spot !== this.spot;
    if (elsewhere) {
      this.spot = spot;
      this.side = 0;
    }

    switch (this.mood) {
      case "laps": {
        this.lap += dt;
        const pace = Math.min(1.9, 0.75 + this.lap * 0.13);
        const angle = this.lap * pace * 1.55 - 2.4;
        const cx = view.width / 2;
        const cy = view.top + view.height * 0.5;
        const x = cx + Math.cos(angle) * view.width * 0.4;
        const y = cy + Math.sin(angle) * view.height * 0.33;
        cat.pose = "walk";
        const d = Math.hypot(x - cat.x, y - cat.y);
        cat.steer(Math.atan2(y - cat.y, x - cat.x), dt * 9);
        cat.speed += (Math.min(1500, 160 + d * 3.4) - cat.speed) * (1 - Math.exp(-dt * 6));
        this.face(dt, cat.x + Math.cos(cat.heading) * 200, cat.y + 1);
        return;
      }
      case "hissing":
        this.stop(dt);
        cat.look(Math.PI / 2, dt * 9);
        // It backs away from what it has just done, which also keeps it off the word.
        if (spot && Math.abs(spot.y - cat.y) < 100 * cat.size) cat.y += (spot.y + 44 - cat.y) * (1 - Math.exp(-dt * 11));
        if (this.clock > 2.6) this.become("resting", "sit");
        return;
      case "going": {
        const [next] = this.route;
        if (next) {
          const missed = next.y < view.top - 80 || next.y > view.top + view.height + 80;
          if (missed || this.go(dt, next.x, next.y, view.width, 190 * cat.size) < 80 * cat.size) this.route.shift();
          this.face(dt, cat.x + Math.cos(cat.heading) * 200 * cat.size, cat.y + 1);
          return;
        }
        const target = spot;
        if (!target) {
          this.stop(dt);
          return;
        }
        this.keepUp(world, target);
        const urgent = this.hurry || Math.abs(target.y - cat.y) > view.height * 0.5;
        cat.pose = "walk";
        // Levels out before it gets there, so that it ends up side on.
        const near = 70 * cat.size;
        if (this.side === 0 && target.right) {
          this.side = 1;
          // Coming from the wrong side, it goes round.
          if (target.x - cat.x < 120 * cat.size) this.route = [{ x: target.x - 250 * cat.size, y: target.y }];
        }
        if (this.side === 0) this.side = Math.abs(target.x - cat.x) > near ? Math.sign(target.x - cat.x) : Math.sign(Math.cos(cat.heading)) || 1;
        const run = Math.min(130 * cat.size, Math.max(0, Math.abs(cat.y - target.y) - near * 0.5));
        const left = this.go(dt, target.x - this.side * run, target.y, view.width, (urgent ? 620 : 170) * cat.size) + run;
        this.face(dt, cat.x + Math.cos(cat.heading) * 200 * cat.size, cat.y + Math.sin(cat.heading) * 90);
        const circling = this.clock > 5 && left < 150 * cat.size;
        if (left < 26 * cat.size || circling) {
          this.wound = 0;
          this.become(target.pose === "curl" ? "winding" : "resting", target.pose === "curl" ? "walk" : target.pose);
        }
        return;
      }
      case "winding": {
        // Cats turn round before they lie down. Here it is also what curls the spine.
        if (elsewhere) return this.become("going", "walk");
        const speed = 105 * cat.size;
        const rate = (speed / (50 * cat.size)) * dt * (this.lane || 1);
        cat.heading += rate;
        this.wound += Math.abs(rate);
        cat.speed += (speed - cat.speed) * (1 - Math.exp(-dt * 6));
        this.face(dt, cat.x + Math.cos(cat.heading) * 200, cat.y + Math.sin(cat.heading) * 60);
        // Finish with the face towards the bottom of the page.
        const facing = Math.sin(cat.heading) > 0.75;
        if (this.wound > 7.4 && facing) {
          cat.coil = -(this.lane || 1);
          this.become("resting", "curl");
        }
        return;
      }
      case "resting": {
        this.stop(dt);
        this.rested += dt;
        if (elsewhere || (spot && Math.hypot(spot.x - cat.x, spot.y - cat.y) > 160 * cat.size && this.clock > 2.5)) {
          return this.become("going", "walk");
        }
        if (caret) {
          this.face(dt, caret.x, caret.y);
          return;
        }
        // Its back goes up the page, so a hand on it is somewhat above where it lies.
        const petted = pointer && cat.distance(pointer.x, pointer.y + 60 * cat.size) < 58 * cat.size;
        if (petted) {
          this.please(pointer.still < 0.4 ? 1.1 : 0);
          this.rested = Math.min(this.rested, 2);
          this.face(dt * 0.4, pointer.x, cat.y + 200);
        } else if (pointer && cat.pose !== "curl") {
          this.face(dt, pointer.x, pointer.y);
          const d = Math.hypot(pointer.x - cat.x, pointer.y - cat.y);
          if (this.rested > 3.5 && d < 620 * cat.size && d > 60 * cat.size) return this.become("stalking", "crouch");
        } else if (!pointer) {
          this.gazeDrift += dt;
          const drift = Math.sin(this.gazeDrift * 0.5) * 220 * cat.size;
          this.face(dt * 0.3, cat.x + drift, cat.y + 60);
        }
        return;
      }
      case "stalking": {
        if (!pointer || caret) return this.become("going", "walk");
        const d = Math.hypot(pointer.x - cat.x, pointer.y - cat.y);
        cat.pose = d < 430 * cat.size ? "crouch" : "walk";
        this.go(dt, pointer.x, pointer.y, view.width, (d < 430 * cat.size ? 95 : 260) * cat.size);
        this.face(dt, pointer.x, pointer.y);
        if (d < 230 * cat.size) return this.become("aiming", "crouch");
        if (this.clock > 7) {
          this.rested = 0;
          this.become("resting", "sit");
        }
        return;
      }
      case "aiming": {
        if (!pointer) return this.become("going", "walk");
        this.stop(dt);
        this.face(dt, pointer.x, pointer.y);
        const d = Math.hypot(pointer.x - cat.x, pointer.y - cat.y);
        if (d > 420 * cat.size) return this.become("stalking");
        if (this.clock > 0.85) {
          this.leap = { fromX: cat.x, fromY: cat.y, toX: pointer.x, toY: pointer.y + 10 * cat.size, t: 0 };
          this.become("leaping", "walk");
        }
        return;
      }
      case "leaping": {
        const { fromX, fromY, toX, toY } = this.leap;
        this.leap.t = Math.min(1, this.leap.t + dt / 0.36);
        const { t } = this.leap;
        cat.speed = 0;
        cat.steer(Math.atan2(toY - fromY, toX - fromX), dt * 14);
        cat.x = fromX + (toX - fromX) * t;
        cat.y = fromY + (toY - fromY) * t;
        cat.air = Math.sin(t * Math.PI) * 62;
        if (t === 1) {
          cat.air = 0;
          this.onLand?.(cat.x, cat.y, 1);
          this.become("landed", "crouch");
        }
        return;
      }
      case "landed":
        if (pointer) this.face(dt, pointer.x, pointer.y + 200);
        if (this.clock > 0.7) {
          this.rested = -2;
          this.become("resting", "sit");
        }
        return;
    }
  }
}
