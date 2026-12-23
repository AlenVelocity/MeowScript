import { Color, Group, MathUtils, Mesh, PlaneGeometry, ShaderMaterial, Texture, Vector2 } from "three";
import type { Fall, Place } from "./fall";
import type { CloudLook } from "./scenes";

const { clamp } = MathUtils;
const plane = new PlaneGeometry(1, 1);

const vertex = "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }";

/** The picture has four rows for each cloud: lit from the side, from the sky and from behind, and how solid it is. */
const fragment = /* glsl */ `
varying vec2 vUv; uniform sampler2D uMap; uniform float uCell,uFlip,uShow,uTime; uniform vec2 uCore; uniform vec3 uSide,uSky,uBehind,uPaper;
float row(vec2 q, float n){ return texture2D(uMap,vec2(q.x,1.-(uCell*4.+n+clamp(1.-q.y,.004,.996))/8.)).r; }
void main(){
  vec2 q=vUv; if(uFlip>.5) q.x=1.-q.x;
  q+=vec2(sin(q.y*9.+uTime*.23),cos(q.x*11.-uTime*.19))*.004;
  float a=row(q,3.)*uShow; if(a<.004) discard;
  vec3 l=pow(vec3(row(q,0.),row(q,1.),row(q,2.)),vec3(2.2));
  vec3 c=uSide*l.x+uSky*l.y+uBehind*l.z;
  // Where there is writing the cloud is smooth and bright.
  vec2 e=max(abs(vUv-.5)-uCore,0.)*vec2(1.6,1.); float calm=1.-smoothstep(0.,.20,length(e));
  gl_FragColor=vec4(mix(c,uPaper,calm*.86*step(0.,uCore.x)),a);
}`;

interface Note {
  el: HTMLElement;
  /** The part that leaves the page and goes along with the cloud. */
  slip: HTMLElement;
  place: Place;
  front: Mesh<PlaneGeometry, ShaderMaterial>;
  back: Mesh<PlaneGeometry, ShaderMaterial>;
  seed: number;
  free: boolean;
  /** How far it has drifted off, to leave the sky to whatever the playground has to say. */
  gone: number;
}

/** How bright a cloud is when lit from the side, by the sky, and from behind. */
export const lamps = { uSide: { value: new Color() }, uSky: { value: new Color() }, uBehind: { value: new Color() } };
export type Lamps = typeof lamps;

/** Whatever has to be read in the sky is written on a cloud. The writing is still the page's own. */
export class Paper {
  readonly group = new Group();
  private notes: Note[] = [];
  private readonly shared = { ...lamps, uMap: { value: new Texture() }, uTime: { value: 0 }, uPaper: { value: new Color() } };

  constructor(map: Texture) {
    this.shared.uMap.value = map;
  }

  tint(look: CloudLook) {
    this.shared.uSide.value.copy(look.side);
    this.shared.uSky.value.copy(look.sky);
    this.shared.uBehind.value.copy(look.behind);
    this.shared.uPaper.value.copy(look.paper);
  }

  private cloud(cell: number, flip: boolean, order: number) {
    const material = new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false,
      uniforms: { ...this.shared, uCell: { value: cell }, uFlip: { value: flip ? 1 : 0 }, uShow: { value: 1 }, uCore: { value: new Vector2(-1, -1) } },
    });
    const mesh = new Mesh(plane, material);
    mesh.renderOrder = order;
    mesh.visible = false;
    this.group.add(mesh);
    return mesh;
  }

  /** Puts everything back on the page, to see how big it wants to be. */
  settle() {
    for (const note of this.notes) this.land(note);
  }

  private land(note: Note) {
    if (!note.free) return;
    note.free = false;
    note.el.style.height = note.slip.style.cssText = "";
  }

  measure(fall: Fall) {
    const before = this.notes;
    this.notes = [...document.querySelectorAll<HTMLElement>("[data-written]")].map((el, i) => {
      const slip = el.firstElementChild as HTMLElement;
      const known = before.find((note) => note.el === el);
      if (known) return Object.assign(known, { place: fall.place(el), seed: i });
      return { el, slip, place: fall.place(el), seed: i, free: false, gone: 0, front: this.cloud(i % 2, i % 3 === 1, 6), back: this.cloud((i + 1) % 2, i % 3 !== 1, -6) };
    });
    for (const note of before)
      if (!this.notes.includes(note)) {
        this.group.remove(note.front, note.back);
        note.front.material.dispose();
        note.back.material.dispose();
      }
  }

  update(fall: Fall, t: number) {
    const passed = clamp(t - this.shared.uTime.value, 0, 0.1);
    this.shared.uTime.value = t;
    const { height, camera } = fall.stage, sway = fall.still ? 0 : 1;
    for (const note of this.notes) {
      const { place, front, back, slip, seed } = note;
      const y = place.y - fall.scroll, seen = y > -height * 0.3 - place.h && y < height * 1.3 + place.h;
      front.visible = back.visible = seen;
      // Down on the roof it lies in front of the boxes, and they stand at an angle.
      front.material.depthTest = fall.scene !== "night";
      if (!seen) {
        this.land(note);
        continue;
      }
      if (!note.free) {
        note.free = true;
        note.el.style.height = `${place.h}px`;
        slip.style.cssText = `position:fixed;left:0;top:0;width:${place.w}px;will-change:transform`;
      }
      if (note.el.dataset.written === "shy") {
        const away = fall.busy ? 1 : 0;
        note.gone = fall.still ? away : note.gone + (away - note.gone) * (1 - Math.exp(-passed * 6));
        front.material.uniforms.uShow.value = back.material.uniforms.uShow.value = 1 - note.gone;
        slip.style.opacity = (1 - note.gone).toFixed(3);
      }
      const bob = Math.sin(t * 0.8 + seed * 1.9) * 5 * sway - note.gone * height * 0.16, turn = Math.sin(t * 0.5 + seed * 2.3) * 0.006 * sway;
      slip.style.transform = `translate3d(${(place.x - place.w / 2 + fall.left).toFixed(2)}px,${(y - place.h / 2 + bob + fall.top).toFixed(2)}px,0) rotate(${turn.toFixed(5)}rad)`;
      const wide = place.w * 1.36 + 70, tall = place.h * 1.7 + (fall.portrait ? 46 : 80);
      const set = (mesh: Note["front"], depth: number, w: number, h: number, up: number) => {
        const k = fall.unit(depth);
        fall.point(place.x, y + bob - up, depth, mesh.position);
        mesh.quaternion.copy(camera.quaternion);
        mesh.rotateZ(-turn);
        mesh.scale.set(w * k, h * k, 1);
      };
      set(front, 11.7, wide, tall, tall * 0.06);
      front.material.uniforms.uCore.value.set((place.w * 0.43) / wide, (place.h * 0.36) / tall);
      set(back, 14.8, wide * 1.12, tall * 1.05, tall * (fall.portrait ? 0.2 : 0.34));
    }
  }
}
