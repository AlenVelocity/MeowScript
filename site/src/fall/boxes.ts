import { BufferGeometry, Color, DoubleSide, FrontSide, Group, MathUtils, Mesh, PlaneGeometry, ShaderMaterial, Texture, Vector2, Vector3, Vector4, type Object3D } from "three";
import { loadTexture } from "./dome";
import type { Fall, Place } from "./fall";
import { glslLight, lightUniforms } from "./light";
import { thing, unpack } from "./unpack";

/** How much cardboard shows on each side of a label, for how wide the label is. */
const BORDER = 0.055;
export const INK = "#2b1409";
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
uniform sampler2D uMap; uniform vec2 uSize; uniform float uBorder; uniform float uLabel,uInside,uSeed,uPaws,uCalm; uniform sampler2D uPrint; uniform vec4 uPrintOn; uniform float uPrintAt,uStamp,uHot; uniform vec3 uInk;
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
  if(vP.z>uPrintAt){
    // Printed straight on it, so the card shows through a little where the ink is thin.
    vec2 q=(vP.xy-uPrintOn.xy)/uPrintOn.zw; vec3 ink=texture2D(uPrint,q).rgb*step(max(abs(q.x-.5),abs(q.y-.5)),.5); float thin=n2(q*vec2(210.,140.));
    c=mix(c,uInk*(.8+.5*c),ink.r*(.86+.12*thin));
    // The red is a stamp, and nobody ever inks one evenly.
    float worn=smoothstep(.02,.30,thin*.55+n2(q*vec2(46.,38.))*.45), bare=c.r*1.6;
    c=mix(c,mix(vec3(.34,.020,.005),vec3(.54,.034,.007),uHot)*(.80+.30*bare),ink.g*uStamp*(.80+.20*worn)); c=mix(c,vec3(1.12,1.01,.86)*(.92+.10*bare),ink.b*uStamp);
  }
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

export type Card = Mesh<BufferGeometry, ShaderMaterial>;

/** Something made of cardboard. `label` gives it a sheet of paper on the front, `calm` keeps what is on it readable at night. */
export function cardboard(goods: Goods, shape: BufferGeometry, { label = false, open = false, calm = 0, seed = 0 } = {}): Card {
  return new Mesh(
    shape,
    new ShaderMaterial({
      vertexShader: vertex, fragmentShader: card, side: open ? DoubleSide : FrontSide,
      uniforms: { ...lightUniforms(), uMap: { value: goods.cardboard }, uSize: { value: new Vector2(400, 260) }, uBorder: { value: 20 }, uLabel: { value: label ? 1 : 0 }, uInside: { value: open ? 1 : 0 }, uSeed: { value: (seed * 0.618) % 1 }, uPaws: { value: 0 }, uCalm: { value: calm }, uPrint: { value: null }, uPrintOn: { value: new Vector4(-0.5, -0.5, 1, 1) }, uPrintAt: { value: 99 }, uInk: { value: new Color(INK) }, uStamp: { value: 0 }, uHot: { value: 0 }, uSpread: { value: 0 }, uReach: { value: 1 } },
    }),
  );
}

export function parachute(goods: Goods, dye: string): Card {
  return new Mesh(
    goods.chute,
    new ShaderMaterial({
      vertexShader: vertex, fragmentShader: silk, side: DoubleSide,
      uniforms: { ...lightUniforms(), uMap: { value: goods.weave }, uA: { value: new Color(dye) }, uB: { value: new Color("#ffe9d2") }, uSpread: { value: 0.86 }, uReach: { value: 1 } },
    }),
  );
}

const corner = new Vector3(), corners = [new Vector2(), new Vector2(), new Vector2(), new Vector2()];
/** Puts something flat from the page on the front of something in the picture. `x`, `y` and `z` are where its corners go on that. */
export function stick(fall: Fall, el: HTMLElement, w: number, h: number, on: Object3D, x: number, [low, high]: [number, number], z: number) {
  const { width, height, camera } = fall.stage;
  on.updateWorldMatrix(true, false);
  corners.forEach((out, i) => {
    const p = corner.set(i === 1 || i === 2 ? x : -x, i < 2 ? high : low, z).applyMatrix4(on.matrixWorld).project(camera);
    out.set(((p.x + 1) / 2) * width + fall.left, ((1 - p.y) / 2) * height + fall.top);
  });
  el.style.transform = onto(w, h, corners);
}

interface Crate {
  el: HTMLElement;
  /** The label itself. */
  slip: HTMLElement;
  group: Group;
  load: Card;
  place: Place;
  seed: number;
  free: boolean;
}

/** How far away the front of a pile of boxes is, if it stands on the roof where the page has the bottom of it. */
export function footing(fall: Fall, bottom: number) {
  const ray = fall.point(0, bottom, 1, at).sub(fall.stage.camera.position);
  return MathUtils.clamp(ray.y < -0.02 ? EYE / -ray.y : 99, 5, 13);
}
const at = new Vector3();

/** The top of a box that something could sit on. */
export function top(fall: Fall, place: Place, out: Vector3) {
  const border = place.w * BORDER, y = place.y - fall.scroll;
  const far = footing(fall, y + place.h / 2 + border);
  fall.point(place.x, y - place.h / 2 - border, far, out);
  out.z -= (place.w + border * 2) * fall.unit(far) * DEEP * 0.45;
  return out;
}
/** How far back a box goes, for how wide it is. */
const DEEP = 0.6;

export interface Goods {
  box: BufferGeometry;
  open: BufferGeometry;
  chute: BufferGeometry;
  tv: Record<"wide" | "wideglass" | "tall" | "tallglass" | "knob" | "push", BufferGeometry> & { paint: Texture };
  cardboard: Texture;
  weave: Texture;
}

/** Everything out of the boxes. The cat is not going to wait for it, so it is all empty until somebody loads it. */
export function openGoods(): { goods: Goods; load: () => Promise<unknown> } {
  const shape = () => new BufferGeometry(), paint = () => new Texture();
  const goods: Goods = {
    box: shape(), open: shape(), chute: shape(), cardboard: paint(), weave: paint(),
    tv: { wide: shape(), wideglass: shape(), tall: shape(), tallglass: shape(), knob: shape(), push: shape(), paint: paint() },
  };
  const cover = (out: Texture, url: string, colour = true) =>
    loadTexture(url, colour).then((texture) => {
      out.copy(texture);
      out.needsUpdate = true;
    });
  const fill = (file: string, names: Record<string, BufferGeometry>) =>
    unpack(file).then(({ attribute }) => {
      for (const [name, out] of Object.entries(names)) out.copy(thing(attribute, name));
    });
  const { box, open, chute, tv: { paint: skin, ...tv } } = goods;
  const load = () =>
    Promise.all([
      fill("/fall/boxes.bin", { box, open, chute }),
      fill("/fall/tv.bin", tv),
      cover(goods.cardboard, "/fall/box.webp"),
      cover(goods.weave, "/fall/chute.webp", false),
      cover(skin, "/fall/tv.webp"),
    ]);
  return { goods, load };
}

/** The ones that made it down. They are in a pile on the roof, and each goes wherever the page has its label. */
export class Pile {
  readonly group = new Group();
  private crates: Crate[] = [];
  private readonly shade: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly low = new Vector3();

  constructor(private readonly goods: Goods) {
    this.shade = shadow();
    this.group.add(this.shade);
  }

  settle() {
    for (const crate of this.crates) this.land(crate);
  }

  private land(crate: Crate) {
    if (!crate.free) return;
    crate.free = false;
    crate.el.style.height = crate.slip.style.cssText = "";
  }

  measure(fall: Fall) {
    const before = this.crates;
    this.crates = [...document.querySelectorAll<HTMLElement>("[data-box]")].map((el, i) => {
      const known = before.find((crate) => crate.el === el);
      if (known) return Object.assign(known, { place: fall.place(el) });
      const group = new Group(), load = cardboard(this.goods, this.goods.box, { label: true, calm: 0.62, seed: i });
      group.add(load);
      this.group.add(group);
      return { el, slip: el.firstElementChild as HTMLElement, group, load, place: fall.place(el), seed: i, free: false };
    });
    for (const crate of before) if (!this.crates.includes(crate)) this.group.remove(crate.group);
  }

  update(fall: Fall) {
    const { height } = fall.stage, last = this.crates.at(-1);
    if (!last) return;
    const far = footing(fall, last.place.y + last.place.h / 2 + last.place.w * BORDER - fall.scroll);
    for (const crate of this.crates) {
      const { place, slip, load, group } = crate;
      const above = place.y - place.h / 2 - fall.scroll, seen = above > -height * 0.3 - place.h && above < height * 1.3;
      group.visible = seen;
      if (seen && !crate.free) {
        crate.free = true;
        crate.el.style.height = `${place.h}px`;
        slip.style.cssText = `position:fixed;left:0;top:0;width:${place.w}px;height:${place.h}px;transform-origin:0 0;will-change:transform`;
      } else if (!seen) this.land(crate);
      if (!seen) continue;
      const border = place.w * BORDER, y = place.y - fall.scroll, k = fall.unit(far);
      load.material.uniforms.uSize.value.set(place.w + border * 2, place.h + border * 2);
      load.material.uniforms.uBorder.value = border;
      const w = (place.w + border * 2) * k;
      load.scale.set(w, (place.h + border * 2) * k, w * DEEP);
      load.position.z = (-w * DEEP) / 2;
      // Square to you, like the television. What is on it is real text, and that is only sharp when it is flat. Some browsers
      // even cut bits off the letters when it isn't.
      fall.point(place.x, y, far, group.position);
      group.quaternion.copy(fall.stage.camera.quaternion);
      slip.style.transform = `translate(${snap(place.x - place.w / 2 + fall.left)}px,${snap(y - place.h / 2 + fall.top)}px)`;
      if (crate !== last) continue;
      fall.point(place.x, y + place.h / 2 + border, far, this.low);
      this.shade.visible = this.low.y > -EYE - 0.3;
      this.shade.position.set(this.low.x, -EYE + 0.015, this.low.z - w * DEEP * 0.5 + 0.12);
      this.shade.material.uniforms.uSize.value.set(w * 0.98, w * DEEP);
    }
  }
}

/** To the nearest pixel the screen really has. */
const snap = (x: number) => Math.round(x * window.devicePixelRatio) / window.devicePixelRatio;

/** What there is under a box that is standing on the roof. */
export function shadow() {
  const mesh = new Mesh(
    new PlaneGeometry(1, 1),
    new ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uSize: { value: new Vector2(1, 1) }, uDark: { value: 1 } },
      vertexShader: "varying vec2 vQ; uniform vec2 uSize; void main(){ vQ=position.xy*(uSize+2.4); gl_Position=projectionMatrix*modelViewMatrix*vec4(position.xy*(uSize+2.4),0.,1.); }",
      fragmentShader: "varying vec2 vQ; uniform vec2 uSize; uniform float uDark; void main(){ vec2 d=max(abs(vQ)-uSize*.5,0.); float r=length(d); gl_FragColor=vec4(.02,.01,.04,.9*uDark*exp(-r*r*5.)*smoothstep(1.2,.6,r)); }",
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -9;
  return mesh;
}
