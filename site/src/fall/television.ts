import { AdditiveBlending, Group, Mesh, PlaneGeometry, ShaderMaterial, Vector3, type BufferGeometry } from "three";
import { EYE, shadow, type Goods } from "./boxes";
import type { Fall } from "./fall";
import { glslLight, lightUniforms } from "./light";

/** How tall it is and where its controls are, for how wide it is. The CSS has the same numbers. */
const makes = {
  wide: { tall: 0.7613, dial: { x: 0.8535, y: 0.1935, r: 0.0665 }, run: { x: 0.8535, y: 0.3655, r: 0.0585 } },
  tall: { tall: 1.374, dial: { x: 0.182, y: 1.062, r: 0.112 }, run: { x: 0.8, y: 1.082, r: 0.128 } },
};
/** There are ten places on the dial. The last one has no number. */
const NOTCH = (Math.PI * 2) / 10;

const vertex = "varying vec3 vN,vW,vP; varying vec2 vUv; void main(){ vP=position; vUv=vec2(uv.x,1.-uv.y); vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }";

/** Wood, tin and plastic. The tin is whatever is bright, and it has the night in it. */
const cabinet = /* glsl */ `
varying vec3 vN,vW,vP; varying vec2 vUv; ${glslLight} uniform sampler2D uMap; uniform float uOn,uPoint; uniform vec4 uGlass; uniform vec3 uLamp;
float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f*=f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+1.),f.x),f.y); }
void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vW),c=texture2D(uMap,vUv).rgb; float grey=min(c.r,min(c.g,c.b)), tin=smoothstep(.16,.34,grey);
  float sun=clamp(dot(N,uSunDir)*.88+.12,0.,1.), face=clamp(dot(N,uFillDir)*.7+.3,0.,1.);
  vec3 lit=ambient(N)*.9+uFill*face*1.2+uSun*sun*1.3; lit=mix(lit,vec3(dot(lit,vec3(.35,.5,.15)))*vec3(1.06,1.,.93)*1.2,.55);
  vec3 o=mix(c*1.25,c*vec3(1.03,.97,.88)*1.02,tin)*lit;
  // The sign is across the street, over your head, and a brushed front smears it from side to side.
  vec3 R=reflect(-V,N); float brush=n2(vec2(vP.x*2.5,vP.y*330.))-.5, high=R.y+.16*brush; o*=1.+.05*brush*tin;
  o+=tin*(uSun*.07*smoothstep(-.5,.5,high)+vec3(.42,.13,.08)*.42*exp(-pow((high-.16)*5.5,2.)));
  o+=uSun*pow(max(0.,dot(R,uSunDir)),14.)*.10+uFill*pow(max(0.,dot(R,uFillDir)),24.)*.08;
  // What is on lights up what is round it.
  vec2 d=max(abs(vP.xy-uGlass.xy)-uGlass.zw,0.); o+=(c+.02)*vec3(.20,.30,.72)*exp(-dot(d,d)*900.)*uOn*step(-.2,vP.z)*1.5;
  float r=length(vP.xy-uLamp.xy)/uLamp.z; o+=(c+.02)*vec3(1.1,.20,.06)*exp(-max(0.,r-.8)*2.6)*uOn*step(-.02,vP.z)*step(uPoint,.5)*.9;
  if(uPoint>.5) o=mix(o,vec3(.98,.90,.76)*(.55+.35*uOn),smoothstep(.055,.035,abs(vP.x))*smoothstep(.10,.13,vP.y)*smoothstep(.60,.57,vP.y)*step(.25,vP.z));
  gl_FragColor=vec4(o,1.);
}`;

/** The glass, and what is on it apart from the words, which are the page's. */
const tube = /* glsl */ `
varying vec3 vN,vW; varying vec2 vUv; ${glslLight} uniform float uOn,uSnow,uTime; uniform vec2 uSize;
float h(vec2 p){ return fract(sin(dot(mod(p,vec2(289.,311.)),vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 u=vec2(vUv.x,1.-vUv.y), q=u*2.-1.; float r=dot(q,q);
  // It bulges, and its corners are round.
  vec2 k=abs(q*(1.+.016*q.yx*q.yx))-vec2(.958-.15*uSize.y/uSize.x,.80); float rim=length(max(k,0.)*vec2(uSize.x/uSize.y,1.))-.15;
  // Off, it is a dark mirror with a street in it.
  vec3 o=vec3(.010,.011,.020)+uSky*.10*smoothstep(-.1,1.3,q.y);
  float open=smoothstep(0.,.55,uOn), line=smoothstep(.03,.0,abs(q.y)-open*1.05)*smoothstep(0.,.12,uOn);
  vec3 lit=mix(vec3(.022,.034,.090),vec3(.006,.009,.030),smoothstep(.0,1.7,r));
  lit*=1.+.13*sin(u.y*uSize.y*2.1)+.05*sin((u.y+uTime*.06)*7.);
  float tear=step(.93,h(vec2(floor(u.y*26.),floor(uTime*24.)))); vec2 g=floor(vec2(u.x+tear*.1,u.y)*uSize*.42); float snow=h(g+floor(uTime*30.)*vec2(17.,31.));
  lit=mix(lit,vec3(.30,.33,.40)*snow*snow*1.6+vec3(.02,.03,.06),uSnow); lit+=vec3(.6,.75,1.2)*smoothstep(.5,.1,uOn)*uOn*4.;
  o=mix(o,lit+o*.25,line);
  // A window behind you.
  vec2 w=(q-vec2(-.66,.60))*mat2(1.,.10,-.16,1.); float pane=smoothstep(.17,.13,abs(w.x))*smoothstep(.25,.20,abs(w.y))*smoothstep(.0,.014,abs(w.x-.01)-.004)*smoothstep(.0,.02,abs(w.y-.03)-.006); o+=vec3(.36,.24,.16)*.07*pane;
  o+=vec3(.5,.14,.08)*.16*exp(-pow((q.y-.93+q.x*q.x*.10)*9.,2.))*smoothstep(.95,.3,abs(q.x));
  o=mix(o*(1.-.75*smoothstep(-.06,.0,rim)),vec3(.012,.011,.016)+uSky*.02,smoothstep(-.004,.004,rim));
  gl_FragColor=vec4(o,1.);
}`;

/** A button with a bulb in it. */
const lamp = /* glsl */ `
varying vec3 vN,vW,vP; ${glslLight} uniform float uGlow;
void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vW); float r=length(vP.xy)/.82, top=smoothstep(.5,.95,N.z);
  vec3 c=vec3(.70,.085,.018); vec3 lit=ambient(N)*.55+uFill*clamp(dot(N,uFillDir)*.7+.3,0.,1.)*.7+uSun*clamp(dot(N,uSunDir),0.,1.)*.7;
  vec3 o=c*lit*.8+c*mix(.22,mix(.95,.62,r*r),top)*uGlow; vec3 R=reflect(-V,N); o+=vec3(1.,.75,.6)*pow(max(0.,dot(R,normalize(vec3(-.25,.75,.6)))),22.)*.20;
  gl_FragColor=vec4(o,1.);
}`;

type Part = Mesh<BufferGeometry, ShaderMaterial>;

/**
 * The playground is on this. It stands on the roof, exactly where the page has it, and it is square to you, so that the page fits on the glass.
 * The dial and the button are its own, and what presses them is on the page, in the same place.
 */
export class Television {
  readonly group = new Group();
  private readonly set = new Group();
  private readonly sets: Record<keyof typeof makes, { cabinet: Part; glass: Part }>;
  private readonly dial: Part;
  private readonly push: Part;
  private readonly glow: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly shade = shadow();
  private readonly at = { on: { value: 0 }, snow: { value: 0 }, time: { value: 0 }, glow: { value: 0 } };
  private make: keyof typeof makes = "wide";
  private flat = 1;
  private channel = NaN;
  private turned = { x: 0, v: 0, to: 0 };
  private pressed = 0;
  private readonly keys: { dial: HTMLElement | null; run: HTMLElement | null };
  on = 0;

  constructor(goods: Goods, private readonly page: HTMLElement | null) {
    const { at } = this, { tv } = goods;
    const wood = (shape: BufferGeometry, point: boolean, glass = [0, 0, 0, 0], lamp = [0, -9, 1]) =>
      new Mesh(shape, new ShaderMaterial({ vertexShader: vertex, fragmentShader: cabinet, uniforms: { ...lightUniforms(), uMap: { value: tv.paint }, uOn: at.on, uPoint: { value: point ? 1 : 0 }, uGlass: { value: glass }, uLamp: { value: lamp } } }));
    const pane = (shape: BufferGeometry, size: number[]) => new Mesh(shape, new ShaderMaterial({ vertexShader: vertex, fragmentShader: tube, uniforms: { ...lightUniforms(), uOn: at.on, uSnow: at.snow, uTime: at.time, uSize: { value: size } } }));
    const bulb = (make: keyof typeof makes) => [makes[make].run.x - 0.5, makes[make].tall - makes[make].run.y, makes[make].run.r];
    this.sets = {
      wide: { cabinet: wood(tv.wide, false, [-0.109, 0.4316, 0.306, 0.233], bulb("wide")), glass: pane(tv.wideglass, [470, 355]) },
      tall: { cabinet: wood(tv.tall, false, [0, 0.896, 0.408, 0.376], bulb("tall")), glass: pane(tv.tallglass, [360, 330]) },
    };
    this.dial = wood(tv.knob, true);
    this.push = new Mesh(tv.push, new ShaderMaterial({ vertexShader: vertex, fragmentShader: lamp, uniforms: { ...lightUniforms(), uGlow: at.glow } }));
    this.set.add(this.dial, this.push);
    for (const { cabinet, glass } of Object.values(this.sets)) {
      // It bulges, and only as far as the frame around it.
      glass.position.z = -0.008;
      this.set.add(cabinet, glass);
    }
    this.glow = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uOn: at.on },
        vertexShader: "varying vec2 vQ; void main(){ vQ=position.xy*2.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
        fragmentShader: "varying vec2 vQ; uniform float uOn; void main(){ float a=smoothstep(1.,0.,length(vQ)); gl_FragColor=vec4(vec3(.10,.14,.32)*a*a*uOn,1.); }",
      }),
    );
    this.glow.rotation.x = -Math.PI / 2;
    this.glow.renderOrder = -8;
    this.group.add(this.set, this.glow, this.shade);
    const key = (name: string) => page?.querySelector<HTMLElement>(`[data-key="${name}"]`) ?? null;
    this.keys = { dial: key("dial"), run: key("run") };
  }

  /** Stands it at this spot, this wide, for a camera that looks this many radians up. */
  place(at: Vector3, w: number, pitch: number, low: boolean) {
    const { set, glow, shade, dial, push } = this, make = (this.make = low ? "tall" : "wide"), { tall, dial: d, run: r } = makes[make];
    for (const [name, { cabinet, glass }] of Object.entries(this.sets)) cabinet.visible = glass.visible = name === make;
    set.rotation.x = pitch;
    set.scale.setScalar(w);
    set.position.copy(at);
    dial.position.set(d.x - 0.5, tall - d.y, 0.004);
    // Underneath, they are big and off to the side, and what stands out far would lean out of its ring.
    this.flat = low ? 0.45 : 1;
    push.position.set(r.x - 0.5, tall - r.y, 0);
    push.scale.set(r.r, r.r, r.r * (low ? 0.6 : 1));
    glow.position.set(at.x, -EYE + 0.02, at.z + w * 0.2);
    glow.scale.set(w * 1.9, w * 1.1, 1);
    shade.position.set(at.x, -EYE + 0.015, at.z - w * 0.36);
    shade.material.uniforms.uSize.value.set(w * 0.94, w * 0.66);
  }

  update(fall: Fall, on: boolean, dt: number, t: number) {
    const { at, turned, page } = this, { still } = fall, ease = (rate: number) => (still ? 1 : 1 - Math.exp(-dt * rate));
    this.on = still ? (on ? 1 : 0) : Math.max(0, Math.min(1, this.on + (on ? dt / 0.7 : -dt / 0.25)));
    at.on.value = this.on;
    at.time.value = still ? 0 : t % 1000;

    const channel = Number(page?.dataset.channel ?? 1);
    if (channel !== this.channel) {
      // The short way round, one click at a time.
      const to = -(channel - 1) * NOTCH, off = to - turned.to;
      turned.to += off - Math.round(off / (Math.PI * 2)) * Math.PI * 2;
      if (Number.isNaN(this.channel) || still) turned.x = turned.to;
      else at.snow.value = 1;
      this.channel = channel;
    }
    at.snow.value = still ? 0 : Math.max(0, at.snow.value - dt / 0.3);
    turned.v += ((turned.to - turned.x) * 420 - turned.v * 26) * dt;
    if (!still) turned.x += turned.v * dt;
    this.dial.rotation.z = turned.x;

    const { run, dial } = this.keys, running = page?.dataset.running === "true", hot = (el: HTMLElement | null) => !!el?.matches(":hover, :focus-visible");
    this.pressed += ((run?.matches(":active") ? 1 : running ? 0.55 : 0) - this.pressed) * ease(30);
    this.push.position.z = -this.pressed * (this.make === "tall" ? 0.05 : 0.2) * makes[this.make].run.r;
    const r = makes[this.make].dial.r * (hot(dial) ? 1.04 : 1);
    this.dial.scale.set(r, r, r * this.flat);
    const bright = running ? 1.25 + 0.2 * Math.sin(t * 9) * (still ? 0 : 1) : hot(run) ? 1.2 : 0.92;
    at.glow.value += (bright * this.on - at.glow.value) * ease(12);
  }
}
