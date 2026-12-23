import { Color, DoubleSide, Group, MathUtils, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, type BufferGeometry, type Texture } from "three";
import { loadTexture } from "./dome";
import type { Fall, Place, Prop, Speaker } from "./fall";
import type { SceneName } from "./scenes";
import { glslLight, lightUniforms } from "./light";
import { thing, unpack } from "./unpack";

/** How much cardboard shows on each side of a label, for how wide the label is. */
const BORDER = 0.055;
const WIDE = 1.5;
/** How far the eye is above the roof. */
export const EYE = 3.12;

const vertex = /* glsl */ `
varying vec3 vN,vW,vP; varying vec2 vUv; uniform float uSpread,uReach;
void main(){
  vec3 p=position; vP=p; vUv=vec2(uv.x,1.-uv.y);
  // A parachute can be drawn in or let out, and its cords made longer. They stay on the corners of the box.
  if(uSpread>0.){ p.xz*=mix(1.,uSpread,clamp(p.y/.95,0.,1.)); p.y=min(p.y,.95)*uReach+max(0.,p.y-.95)*uSpread; }
  vN=normalize(mat3(modelMatrix)*(normal/vec3(length(modelMatrix[0]),length(modelMatrix[1]),length(modelMatrix[2]))/vec3(length(modelMatrix[0]),length(modelMatrix[1]),length(modelMatrix[2]))));
  vec4 w=modelMatrix*vec4(p,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;

const noise = /* glsl */ `
float h2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float n2(vec2 x){ vec2 i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }`;

const card = /* glsl */ `
varying vec3 vN,vW,vP; varying vec2 vUv; ${glslLight} ${noise}
uniform sampler2D uMap; uniform vec2 uSize; uniform float uBorder; uniform float uLabel,uInside,uSeed,uPaws,uCalm;
float paw(vec2 p, vec2 at, float turn, float size){
  p-=at; float s=sin(turn),k=cos(turn); p=mat2(k,-s,s,k)*p/size;
  float d=length(p*vec2(1.,1.25)-vec2(0.,-.12))-.56;
  d=min(d,min(length((p-vec2(-.34,.82))*vec2(1.2,.9))-.25,length((p-vec2(.34,.82))*vec2(1.2,.9))-.25));
  return min(d,min(length((p-vec2(-.84,.38))*vec2(1.2,.95))-.23,length((p-vec2(.84,.38))*vec2(1.2,.95))-.23))*size;
}
void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vW); if(!gl_FrontFacing) N=-N;
  vec3 c=texture2D(uMap,vUv).rgb; float shade=1.;
  if(uLabel>.5&&vP.z>.499){
    // Paper, glued on by somebody in a hurry, with a strip of colour along the top.
    vec2 q=vP.xy*uSize, half_=uSize*.5-uBorder;
    q+=(vec2(n2(q.yx*.035),n2(q*.035+7.))-.5)*1.6;
    vec2 d=abs(q)-half_; float edge=max(d.x,d.y);
    c*=1.-.34*smoothstep(9.,0.,edge)*step(0.,edge);
    float fibre=n2(q*vec2(.9,.22))*.5+n2(q*vec2(.12,.5))*.5; float wave=n2(q*.014+3.)-.5;
    vec3 paper=vec3(.94,.83,.71)*(.97+.05*fibre)+wave*.05; paper=mix(paper,vec3(.88,.20,.08)*(.93+.12*fibre),step(half_.y-7.,q.y));
    c=mix(c,paper,smoothstep(.7,-.7,edge));
    // Somebody has walked over it.
    vec2 w=vP.xy*uSize+vec2(half_.x,half_.y); float way=uSeed*.5;
    float mud=min(paw(w,vec2(4.,14.),-.75-way,17.),min(paw(w,vec2(62.,20.),-1.2-way,17.),min(paw(w,vec2(104.,56.),-.8-way,17.),paw(w,vec2(166.,38.),-1.35-way,17.))));
    c*=1.-uPaws*vec3(.5,.62,.68)*smoothstep(1.2,-1.2,mud)*smoothstep(.12,.42,n2(w*.21+uSeed*9.)*.6+n2(w*.8)*.4);
  } else c*=.94+.12*n2(vUv*vec2(1900.,1300.));
  shade*=mix(1.,.55+.45*smoothstep(.05,1.2,vP.y),uInside);
  float sun=clamp(dot(N,uSunDir)*.88+.12,0.,1.), face=clamp(dot(N,uFillDir)*.7+.3,0.,1.);
  vec3 lit=ambient(N)*.85+uFill*face*1.35+uSun*sun*1.5; lit=mix(lit,vec3(dot(lit,vec3(.35,.5,.15)))*vec3(1.06,1.,.9)*1.25,uCalm);
  vec3 o=c*lit*shade;
  o+=uSun*pow(clamp(1.-dot(N,V),0.,1.),4.)*.18*smoothstep(-.2,.5,dot(N,uSunDir));
  gl_FragColor=vec4(o,1.);
}`;

const silk = /* glsl */ `
varying vec3 vN,vW,vP; varying vec2 vUv; ${glslLight} uniform sampler2D uMap; uniform vec3 uA,uB;
void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vW); bool outside=gl_FrontFacing; if(!outside) N=-N;
  float weave=texture2D(uMap,vUv).r, cloth=step(.945,vP.y);
  float strip=fract(atan(vP.x,vP.z)/6.2832*8.+.25); float odd=smoothstep(.49,.51,strip)-smoothstep(.99,1.,strip)+1.-smoothstep(.0,.01,strip);
  vec3 dye=mix(vec3(.98,.86,.74),mix(uA,uB,clamp(odd,0.,1.))*clamp(weave/.44,.55,1.3),cloth);
  float sun=clamp(dot(N,uSunDir)*.85+.15,0.,1.), through=clamp(dot(-N,uSunDir)*.8+.2,0.,1.)*cloth, face=clamp(dot(N,uFillDir)*.7+.3,0.,1.);
  vec3 c=dye*(ambient(N)*(outside?.8:.5)+uFill*face*(outside?.7:.4)+uSun*(sun*.8+through*.55*vec3(1.,.75,.62)));
  c+=uSun*pow(clamp(1.-dot(N,V),0.,1.),3.)*.1*cloth;
  gl_FragColor=vec4(c,1.);
}`;

/** The CSS that puts a flat thing this big on four points of the screen. */
export function onto(w: number, h: number, [a, b, c, d]: readonly Vector2[]) {
  const sx = a.x - b.x + c.x - d.x, sy = a.y - b.y + c.y - d.y;
  const ux = b.x - c.x, uy = b.y - c.y, vx = d.x - c.x, vy = d.y - c.y, k = ux * vy - vx * uy;
  const g = (sx * vy - vx * sy) / k, i = (ux * sy - sx * uy) / k;
  const m = [(b.x - a.x + g * b.x) / w, (b.y - a.y + g * b.y) / w, 0, g / w, (d.x - a.x + i * d.x) / h, (d.y - a.y + i * d.y) / h, 0, i / h, 0, 0, 1, 0, a.x, a.y, 0, 1];
  return `matrix3d(${m.map((x) => x.toFixed(7)).join()})`;
}

type Silk = Mesh<BufferGeometry, ShaderMaterial>;

interface Crate extends Speaker {
  group: Group;
  tilt: Group;
  load: Mesh<BufferGeometry, ShaderMaterial>;
  /** What it hangs from, unless it is standing on something. */
  chute: Silk | null;
  /** The label itself, and the part of it that says what a program printed. */
  slip: HTMLElement;
  print: HTMLElement | null;
  place: Place;
  seed: number;
  bump: number;
  free: boolean;
}

/** Where the front of a pile of boxes is, if it stands on the roof where the page has the bottom of it. */
export function footing(fall: Fall, bottom: number) {
  const ray = fall.point(0, bottom, 1, at).sub(fall.stage.camera.position);
  const far = ray.y < -0.02 ? (-ray.z * EYE) / -ray.y : 99;
  return MathUtils.clamp(far, 5, 13);
}
const at = new Vector3();

/** What is behind a spot on the screen, on a wall this far away. */
function wall(fall: Fall, x: number, y: number, far: number, out: Vector3) {
  const { position } = fall.stage.camera;
  fall.point(x, y, 1, out).sub(position);
  return out.multiplyScalar(far / Math.max(0.2, -out.z)).add(position);
}

/** The top of a box that something could sit on. */
export function top(fall: Fall, place: Place, out: Vector3) {
  const border = place.w * BORDER, y = place.y - fall.scroll;
  const far = footing(fall, y + place.h / 2 + border);
  wall(fall, place.x, y - place.h / 2 - border, far, out);
  out.z -= (place.w + border * 2) * fall.unit(far) * DEEP * 0.45;
  return out;
}
/** How far back a box goes, for how wide it is. */
const DEEP = 0.6;

export interface Goods {
  box: BufferGeometry;
  open: BufferGeometry;
  chute: BufferGeometry;
  cardboard: Texture;
  weave: Texture;
}

export async function loadGoods(): Promise<Goods> {
  const [{ attribute }, cardboard, weave] = await Promise.all([unpack("/fall/boxes.bin"), loadTexture("/fall/box.webp"), loadTexture("/fall/chute.webp", false)]);
  return { box: thing(attribute, "box"), open: thing(attribute, "open"), chute: thing(attribute, "chute"), cardboard, weave };
}

/** Everything that comes in a box. What is written on one is the page's own, and goes wherever its label does. */
export class Boxes implements Prop {
  readonly group = new Group();
  speakers: Crate[] = [];
  private readonly corners = [new Vector2(), new Vector2(), new Vector2(), new Vector2()];
  private readonly at = new Vector3();

  constructor(
    protected readonly goods: Goods,
    readonly scene: SceneName,
  ) {}

  protected cardboard(label: boolean, seed = 0) {
    return new ShaderMaterial({
      vertexShader: vertex, fragmentShader: card, side: label ? 0 : DoubleSide,
      uniforms: { ...lightUniforms(), uMap: { value: this.goods.cardboard }, uSize: { value: new Vector2(400, 260) }, uBorder: { value: 20 }, uLabel: { value: label ? 1 : 0 }, uInside: { value: label ? 0 : 1 }, uSeed: { value: (seed * 0.618) % 1 }, uPaws: { value: this.scene === "night" ? 0 : 1 }, uCalm: { value: this.scene === "night" ? 0.62 : 0 }, uSpread: { value: 0 }, uReach: { value: 1 } },
    });
  }

  /** A parachute and somewhere to put what it is carrying. */
  protected hang(seed: number) {
    const group = new Group(), tilt = new Group(), load = new Group();
    const chute: Silk = new Mesh(
      this.goods.chute,
      new ShaderMaterial({
        vertexShader: vertex, fragmentShader: silk, side: DoubleSide,
        uniforms: { ...lightUniforms(), uMap: { value: this.goods.weave }, uA: { value: new Color(seed % 2 ? "#f04c2c" : "#3158c6") }, uB: { value: new Color("#ffe9d2") }, uSpread: { value: window.innerWidth < 800 ? 0.72 : 0.86 }, uReach: { value: 1 } },
      }),
    );
    load.add(chute);
    tilt.add(load);
    group.add(tilt);
    return { group, tilt, chute };
  }

  settle() {
    for (const crate of this.speakers) this.land(crate);
  }

  private land(crate: Crate) {
    if (!crate.free) return;
    crate.free = false;
    crate.el.style.height = crate.slip.style.cssText = "";
  }

  measure(fall: Fall) {
    const before = this.speakers;
    const mine = [...document.querySelectorAll<HTMLElement>("[data-box]")].filter((el) => {
      const { scene, rest } = el.closest<HTMLElement>("[data-scene], [data-rest]")?.dataset ?? {};
      return (scene ?? rest) === this.scene;
    });
    this.speakers = mine.map((el, i) => {
      const known = before.find((crate) => crate.el === el);
      if (known) return Object.assign(known, { place: fall.place(el) });
      const hanging = this.scene === "night" ? null : this.hang(i);
      const group = hanging?.group ?? new Group(), tilt = hanging?.tilt ?? group;
      const load = new Mesh(this.goods.box, this.cardboard(true, i));
      (hanging ? tilt.children[0] : group).add(load);
      this.group.add(group);
      return { el, slip: el.firstElementChild as HTMLElement, print: el.querySelector<HTMLElement>("[data-print]"), own: "", saying: "", next: null, group, tilt, load, chute: hanging?.chute ?? null, place: fall.place(el), seed: i, bump: 0, free: false };
    });
    for (const crate of before) if (!this.speakers.includes(crate)) this.group.remove(crate.group);
  }

  /** Stamps something on the label, as big as it goes. */
  private stamp({ print, slip }: Crate, text: string) {
    slip.toggleAttribute("data-said", text !== "");
    if (!print || !text) return;
    const w = print.clientWidth, h = print.clientHeight;
    let size = 76;
    while (size > 18 && Math.ceil((text.length * size * 0.45) / w) * size * 1.12 > h) size -= 2;
    print.style.fontSize = `${size}px`;
    print.textContent = text;
  }

  protected breathe(chute: Mesh, t: number, seed: number) {
    chute.scale.setY(chute.scale.x * (1 + Math.sin(t * 2.3 + seed) * 0.02));
  }

  /** Puts the box where the page has its label. */
  protected stand(fall: Fall, crate: Crate, dt: number, t: number, far = 12) {
    const { place, load, chute, tilt, seed: s } = crate, depth = far || 12;
    const y = place.y - fall.scroll, sway = fall.still ? 0 : 1, k = fall.unit(depth), border = place.w * BORDER;
    const w = (place.w + border * 2) * k, h = (place.h + border * 2) * k, off = (y - fall.stage.height / 2) / fall.stage.height;
    load.scale.set(w, h, w * DEEP);
    // Turning on the side with the label keeps the label where the page has it.
    load.position.z = (-w * DEEP) / 2;
    fall.point(place.x, y, depth, crate.group.position);
    const hop = Math.sin(crate.bump * Math.PI) * crate.bump, hang = h / 2 + w * 1.1;
    if (chute) {
      chute.position.set(0, h / 2, load.position.z);
      chute.scale.setScalar(w / WIDE);
      this.breathe(chute, t * sway, s);
    }
    tilt.position.y = hang;
    tilt.children[0].position.y = -hang;
    crate.group.scale.setScalar(1 + hop * 0.06);
    // It turns enough to show it is a box, and not so much that it is hard to read.
    tilt.rotation.set(Math.sin(t * 0.61 + s * 2.2) * 0.03 * sway + off * 0.1, (s % 2 ? 0.2 : -0.2) + Math.sin(t * 0.33 + s) * 0.07 * sway, Math.sin(t * 0.85 + s * 1.7) * 0.03 * sway + hop * 0.05);
  }

  update(fall: Fall, dt: number, t: number) {
    const { height, width, camera } = fall.stage;
    const last = this.speakers.at(-1)?.place;
    const far = last && this.scene === "night" ? footing(fall, last.y + last.h / 2 + last.w * BORDER - fall.scroll) : 0;
    for (const crate of this.speakers) {
      if (crate.next !== null) {
        this.stamp(crate, crate.next);
        crate.saying = crate.next;
        crate.next = null;
        crate.bump = 1;
      }
      const { place, slip, load } = crate;
      const above = place.y - place.h / 2 - fall.scroll;
      const seen = above > -height * 0.3 - place.h && above < height * 1.4 + (crate.chute ? place.w * 1.7 : 0);
      crate.group.visible = seen;
      const near = seen && above < height * 1.3;
      if (near && !crate.free) {
        crate.free = true;
        crate.el.style.height = `${place.h}px`;
        slip.style.cssText = `position:fixed;left:0;top:0;width:${place.w}px;height:${place.h}px;transform-origin:0 0;will-change:transform`;
      } else if (!near) this.land(crate);
      if (!seen) continue;
      const border = place.w * BORDER;
      load.material.uniforms.uSize.value.set(place.w + border * 2, place.h + border * 2);
      load.material.uniforms.uBorder.value = border;
      crate.bump *= Math.exp(-dt * 7);
      this.stand(fall, crate, dt, t, far);
      if (!crate.free) continue;
      crate.group.updateMatrixWorld(true);
      const x = place.w / (place.w + border * 2) / 2, y = place.h / (place.h + border * 2) / 2;
      this.corners.forEach((corner, i) => {
        const p = this.at.set(i === 1 || i === 2 ? x : -x, i < 2 ? y : -y, 0.5).applyMatrix4(load.matrixWorld).project(camera);
        corner.set(((p.x + 1) / 2) * width + fall.left, ((1 - p.y) / 2) * height + fall.top);
      });
      slip.style.transform = onto(place.w, place.h, this.corners);
    }
  }
}

/** What the packages come in, and the box that somebody got into. */
export class Drop extends Boxes {
  private readonly ride: { group: Group; tilt: Group; chute: Mesh };
  private readonly swing = { x: 0, v: 0 };

  constructor(goods: Goods) {
    super(goods, "dusk");
    const { group, tilt, chute } = this.hang(1);
    const box = new Mesh(goods.open, this.cardboard(false));
    box.position.y = -1.05;
    box.scale.y = 0.94;
    tilt.children[0].add(box);
    chute.position.y = 0.13;
    chute.scale.set(1.02, 1, 1.3);
    // Room for its head.
    chute.material.uniforms.uReach.value = 2;
    chute.material.uniforms.uSpread.value = 1.15;
    this.ride = { group, tilt, chute };
    this.group.add(group);
  }

  /** The cat is in a box, so throwing it swings the box. */
  fling(roll: number) {
    this.swing.v += roll * 0.16;
  }

  update(fall: Fall, dt: number, t: number) {
    super.update(fall, dt, t);
    // The one with the cat in it goes wherever the cat does.
    const { cat } = fall, { group, tilt, chute } = this.ride, sway = fall.still ? 0 : 1;
    this.swing.v += (-this.swing.x * 9 - this.swing.v * 1.1) * dt;
    this.swing.x += this.swing.v * dt;
    const angle = Math.sin(t * 0.8) * 0.1 * sway + this.swing.x, hang = 2.9;
    group.scale.setScalar(cat.size * 1.02);
    group.position.copy(cat.at);
    tilt.position.y = hang;
    tilt.children[0].position.y = -hang;
    tilt.rotation.set(0.05 * Math.sin(t * 0.55) * sway, 0.3 + 0.12 * Math.sin(t * 0.3) * sway, angle);
    this.breathe(chute, t * sway, 9);
    cat.at.x += Math.sin(angle) * hang * cat.size;
    cat.at.y += (1 - Math.cos(angle)) * hang * cat.size;
    cat.roll = -angle;
  }
}

/** The ones that made it down. They are in a pile on the roof. */
export class Pile extends Boxes {
  private readonly shade: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly high = new Vector3();
  private readonly low = new Vector3();

  constructor(goods: Goods) {
    super(goods, "night");
    this.shade = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uSize: { value: new Vector2(1, 1) } },
        vertexShader: "varying vec2 vQ; uniform vec2 uSize; void main(){ vQ=position.xy*(uSize+2.4); gl_Position=projectionMatrix*modelViewMatrix*vec4(position.xy*(uSize+2.4),0.,1.); }",
        fragmentShader: "varying vec2 vQ; uniform vec2 uSize; void main(){ vec2 d=max(abs(vQ)-uSize*.5,0.); float r=length(d); gl_FragColor=vec4(.02,.01,.04,.9*exp(-r*r*5.)*smoothstep(1.2,.6,r)); }",
      }),
    );
    this.shade.rotation.x = -Math.PI / 2;
    this.shade.renderOrder = -9;
    this.group.add(this.shade);
  }

  protected stand(fall: Fall, crate: Crate, _dt: number, _t: number, far: number) {
    const { place, load, group, seed: s } = crate, border = place.w * BORDER, y = place.y - fall.scroll;
    wall(fall, place.x, y - place.h / 2 - border, far, this.high);
    wall(fall, place.x, y + place.h / 2 + border, far, this.low);
    const h = this.high.y - this.low.y, w = (place.w + border * 2) * fall.unit(far);
    load.scale.set(w, h, w * DEEP);
    load.position.z = (-w * DEEP) / 2;
    group.position.set(this.low.x, this.low.y + h / 2, -far);
    // Nobody was careful about it.
    group.rotation.y = [0.09, -0.05, 0.06, -0.07][s % 4];
    if (crate !== this.speakers.at(-1)) return;
    this.shade.visible = this.low.y > -EYE - 0.3;
    this.shade.position.set(this.low.x, -EYE + 0.015, -far - w * DEEP * 0.5 + 0.12);
    this.shade.rotation.z = group.rotation.y;
    this.shade.material.uniforms.uSize.value.set(w * 0.98, w * DEEP);
  }
}
