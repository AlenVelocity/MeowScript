import { Bone, BufferAttribute, BufferGeometry, Matrix4, Quaternion, SkinnedMesh, Skeleton, Vector3 } from "three";
import type { CatModel } from "./cat-model";
import { coatMaterial } from "./coat";
import { unpack } from "./unpack";

interface Header {
  /** Down the middle of the tip, from where it leaves the hat to the bobble. */
  joints: [number, number, number][];
  scale: number;
  parts: Record<string, [offset: number, length: number]>;
}
type Packed = Awaited<ReturnType<typeof unpack<Header>>>;

export const loadHat = (url: string): Promise<Packed> => unpack<Header>(url);

const STEP = 1 / 120;
/** All of these are for a cat that is 1 big. */
const WEIGHT = 20, DRAG = 6, WIND = 9;
/** What the tip can't go through, measured from the middle of the head: the hat itself, and the cat. */
const LUMPS = [{ at: new Vector3(0, 0.56, 0.165), r: 0.2 }, { at: new Vector3(0, 0.24, 0.26), r: 0.4 }];

/** A hat, for some of the year. It is dyed and lit like the cat is, and the tip goes wherever the air does. */
export class Hat {
  private readonly links: Bone[] = [];
  private readonly rest: Vector3[];
  private readonly along: Vector3[] = [];
  private readonly at: Vector3[];
  private readonly was: Vector3[];
  private readonly home: Vector3[];
  private readonly from = new Vector3();
  private readonly lumps = [...LUMPS, { at: new Vector3(), r: 0.1 }].map(({ at, r }) => ({ at, r, now: new Vector3() }));
  private worn = false;

  constructor(private readonly model: CatModel, { head, attribute }: Packed) {
    const { bones, rest, root } = model;
    this.rest = head.joints.map((joint) => new Vector3(...joint).sub(rest.head));
    this.at = this.rest.map(() => new Vector3());
    this.was = this.rest.map(() => new Vector3());
    this.home = this.rest.map(() => new Vector3());
    const base = new Bone(), inverses = [new Matrix4().makeTranslation(rest.head.clone().negate())];
    bones.head.add(base);
    let parent = base;
    this.rest.slice(0, -1).forEach((joint, i) => {
      const link = new Bone();
      link.position.copy(joint).sub(this.rest[i - 1] ?? this.from);
      this.along.push(this.rest[i + 1].clone().sub(joint));
      inverses.push(new Matrix4().makeTranslation(joint.clone().add(rest.head).negate()));
      parent.add(link);
      this.links.push((parent = link));
    });

    const shape = new BufferGeometry(), stored = attribute("position", Int16Array, 4, true), points = new Float32Array(stored.count * 3);
    for (let i = 0; i < stored.count; i++) points.set([stored.getX(i) * head.scale, stored.getY(i) * head.scale, stored.getZ(i) * head.scale], i * 3);
    shape.setAttribute("position", new BufferAttribute(points, 3));
    shape.setAttribute("normal", attribute("normal", Int8Array, 4, true));
    shape.setAttribute("coat", attribute("coat", Uint8Array, 4, true));
    shape.setAttribute("skinIndex", attribute("skinIndex", Uint8Array, 4));
    shape.setAttribute("skinWeight", attribute("skinWeight", Uint8Array, 4, true));
    shape.setIndex(attribute("index", Uint16Array, 1));
    const mesh = new SkinnedMesh(shape, coatMaterial({ value: 0 }, { value: 0 }));
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.bind(new Skeleton([base, ...this.links], inverses), new Matrix4());
    root.add(mesh);
  }

  private readonly turn = new Quaternion();
  private readonly bent = new Quaternion();
  private readonly swing = new Quaternion();
  private readonly a = new Vector3();
  private readonly b = new Vector3();

  /** Once the cat has its head where it wants it. */
  hang(dt: number, t: number, size: number, rush: number, still: boolean) {
    const { head } = this.model.bones, { at, was, home, rest, along, from, a, b } = this;
    head.updateWorldMatrix(true, false);
    head.getWorldQuaternion(this.turn);
    rest.forEach((joint, i) => head.localToWorld(home[i].copy(joint)));
    // A cat that has been put somewhere else didn't fly there.
    if (!this.worn || still || home[0].distanceTo(at[0]) > size) at.forEach((p, i) => was[i].copy(p.copy(home[i])));
    this.worn = true;
    const ear = this.lumps[2], side = this.model.bones[rest[rest.length - 1].x > 0 ? "ear.L" : "ear.R"];
    side.updateWorldMatrix(true, false);
    for (const lump of this.lumps) (lump === ear ? side : head).localToWorld(lump.now.copy(lump.at));

    from.copy(at[0]);
    const steps = still ? 180 : Math.max(1, Math.ceil(dt / STEP)), h = still ? STEP : dt / steps;
    for (let s = 1; s <= steps; s++) {
      const now = still ? 0 : t + s * h;
      for (let i = 1; i < at.length; i++) {
        a.copy(at[i]).sub(was[i]).divideScalar(Math.max(h, 1e-4));
        was[i].copy(at[i]);
        b.set(
          Math.sin(now * 7.3 + i * 0.9) * 2.6, WIND * (1 + 0.22 * Math.sin(now * 11.9 - i * 1.3)), Math.sin(now * 5.9 + i * 1.1 + 2) * 2.2,
        ).multiplyScalar(size * rush).sub(a).multiplyScalar(DRAG);
        b.y -= WEIGHT * size;
        at[i].addScaledVector(a, h).addScaledVector(b, h * h);
      }
      at[0].lerpVectors(from, home[0], s / steps);
      for (let k = 0; k < 4; k++) {
        for (let i = 1; i < at.length; i++) {
          // It is sewn on at one end, and gets softer towards the other.
          a.copy(home[i]).sub(home[i - 1]).add(at[i - 1]);
          at[i].lerp(a, 0.3 / (i * i * i));
          for (const { now: middle, r } of this.lumps) {
            const far = at[i].distanceTo(middle), least = (r + 0.035) * size;
            if (far < least) at[i].sub(middle).multiplyScalar(least / Math.max(far, 1e-4)).add(middle);
          }
          a.copy(at[i]).sub(at[i - 1]);
          at[i].copy(at[i - 1]).addScaledVector(a, (along[i - 1].length() * size) / Math.max(a.length(), 1e-5));
        }
      }
    }

    const back = this.turn.invert();
    const before = this.bent.identity();
    this.links.forEach((link, i) => {
      a.copy(along[i]).normalize().applyQuaternion(before);
      b.copy(at[i + 1]).sub(at[i]).applyQuaternion(back).normalize();
      this.swing.setFromUnitVectors(a, b);
      // As seen from the link before this one, which has turned as well.
      link.quaternion.copy(before).invert().multiply(this.swing).multiply(before);
      before.premultiply(this.swing);
    });
  }
}
