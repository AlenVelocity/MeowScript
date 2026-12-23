import { Group, MathUtils, Vector3 } from "three";
import type { Fall } from "./fall";
import type { Letters, Piece } from "./letters";

const { smoothstep } = MathUtils;
/** The noise a cat makes when it is asleep, in Ukrainian. */
const NOISE = "ХРРРР";
/** Seconds that a letter is there for, and how long the next one waits for it. */
const LIFE = 2.75;
const GAP = 0.2;

/** What comes out of a cat that is asleep. It is written from the nose, a letter at a time and louder and louder, and floats off. */
export class Snore {
  readonly group = new Group();
  private readonly pieces: (Piece & { x: number; y: number; size: number })[] = [];
  /** How long ago each of them left. There can still be some of the last one when the next begins. */
  private readonly ages = [99, 99];
  private round = 0;
  private breath = 1;
  private readonly nose = new Vector3();
  private readonly over = new Vector3();
  private readonly from = [new Vector3(), new Vector3()];

  constructor(letters: Letters) {
    const dye = letters.dye("#fff4e2", "#a79ad8");
    for (let round = 0; round < 2; round++) {
      let x = 0.66;
      letters.spell(NOISE, dye).pieces.forEach((piece, n) => {
        const size = 0.2 + n * 0.032;
        x += size * 0.4;
        this.pieces.push({ ...piece, x, y: 0.02 + n * 0.055, size });
        x += size * 0.46;
        this.group.add(piece.holder);
      });
    }
  }

  /** Whether it has just started on another one. */
  update(fall: Fall, dt: number) {
    const { cat, still } = fall, { breath } = cat, { ages, from } = this, { quaternion } = fall.stage.camera;
    const began = cat.doze > 0.6 && breath < 0.3 && this.breath > breath;
    this.breath = breath;
    cat.model.bones.head.localToWorld(this.nose.set(0, 0.1, 0.72));
    // Anywhere but in the box its back is where the word would go, so it goes over the top.
    this.nose.addScaledVector(this.over.set(-0.62, 0.78, 0).applyQuaternion(quaternion), cat.size * (1 - cat.pose.doze));
    if (began) {
      this.round = 1 - this.round;
      ages[this.round] = 0;
      from[this.round].copy(this.nose);
    }
    // There is one picture of it when nothing is allowed to move.
    const shown = still && cat.asleep;
    if (shown) from[0].copy(this.nose);
    ages.forEach((age, i) => (ages[i] = age + dt));
    this.pieces.forEach(({ holder, x, y, size }, i) => {
      const n = i % NOISE.length, round = Math.floor(i / NOISE.length), age = shown && !round ? 1.2 : ages[round] - n * GAP, f = age / LIFE;
      // It stops half way through one when it wakes up.
      holder.visible = f > 0 && f < 1 && (shown || !still);
      if (age < 0 && !cat.asleep) ages[round] = 99;
      if (!holder.visible) return;
      const up = f * f * 0.75, k = cat.size * (fall.portrait ? 0.82 : 1);
      holder.position.set((x - 0.16 * (1 - smoothstep(f, 0, 0.12)) + Math.sin(age * 1.9 + n * 0.7) * 0.02) * k, (y + up + Math.sin(age * 2.6 - n * 0.8) * 0.025) * k, 0).applyQuaternion(quaternion).add(from[round]);
      holder.quaternion.copy(quaternion);
      holder.rotateZ(Math.sin(age * 1.7 + n * 1.3) * 0.07 + 0.06);
      const pop = smoothstep(f, 0, 0.1) * (1 + 0.18 * Math.sin(Math.min(1, f / 0.16) * Math.PI));
      holder.scale.setScalar(Math.max(0.001, k * size * pop * (1 - smoothstep(f, 0.78, 1))));
    });
    return began && !still;
  }
}
