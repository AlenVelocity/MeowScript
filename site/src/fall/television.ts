import { AdditiveBlending, Group, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from "three";
import { EYE, shadow, type Goods } from "./boxes";
import type { Fall } from "./fall";
import { glslLight, lightUniforms } from "./light";

/** How much of the television is in front of the middle of it, and how tall it is, for how wide. */
const FRONT = 0.305;
const TALL = 1.0285;

const vertex = "varying vec3 vN,vW,vP; varying vec2 vUv; void main(){ vP=position; vUv=vec2(uv.x,1.-uv.y); vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }";
const fragment = /* glsl */ `
varying vec3 vN,vW,vP; varying vec2 vUv; ${glslLight} uniform sampler2D uMap; uniform float uOn,uTime;
void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vW); vec3 c=texture2D(uMap,vUv).rgb;
  float sun=clamp(dot(N,uSunDir)*.88+.12,0.,1.), face=clamp(dot(N,uFillDir)*.7+.3,0.,1.);
  if(vUv.x>.684&&vUv.y>.758){
    // The glass. The sign is behind it, so what it reflects is the sky over your head.
    vec2 q=vec2(vP.x/.396,(vP.y-.647)/.297); float r=dot(q,q);
    vec3 o=vec3(.012,.012,.022)+uSky*.10*smoothstep(-.2,1.1,q.y)+vec3(.30,.16,.13)*.22*smoothstep(.5,.0,length((q-vec2(-.55,.62))*vec2(1.,1.9)));
    float open=smoothstep(0.,.55,uOn), line=smoothstep(.03,.0,abs(q.y)-open*1.05)*smoothstep(0.,.12,uOn);
    vec3 lit=mix(vec3(.018,.024,.058),vec3(.007,.008,.024),smoothstep(.1,1.7,r))*(1.+.10*sin(vP.y*620.));
    lit+=vec3(.009,.013,.027)*exp(-pow(fract(q.y*.5-uTime*.09)*5.,2.)); lit+=vec3(.6,.75,1.2)*smoothstep(.5,.1,uOn)*uOn*4.;
    o=mix(o,lit+o*.18,line);
    gl_FragColor=vec4(o,1.); return;
  }
  vec3 lit=ambient(N)*.9+uFill*face*1.2+uSun*sun*1.3; lit=mix(lit,vec3(dot(lit,vec3(.35,.5,.15)))*vec3(1.06,1.,.92)*1.2,.5);
  // The frame catches a little of what is on it.
  float near=smoothstep(.62,.40,max(abs(vP.x),abs(vP.y-.647)*1.25))*step(.12,vP.z); lit+=vec3(.16,.22,.42)*near*uOn*.8;
  vec3 o=c*lit; vec3 R=reflect(-V,N); o+=uSun*pow(max(0.,dot(R,uSunDir)),14.)*.10+uFill*pow(max(0.,dot(R,uFillDir)),24.)*.07;
  gl_FragColor=vec4(o,1.);
}`;

/** The playground is on this. It stands on the roof, exactly where the page has it, and it is square to you, so that the page fits on the glass. */
export class Television {
  readonly group = new Group();
  private readonly set: Mesh<Goods["tv"], ShaderMaterial>;
  private readonly glow: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly shade = shadow();
  on = 0;

  constructor(goods: Goods) {
    this.set = new Mesh(goods.tv, new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { ...lightUniforms(), uMap: { value: goods.tin }, uOn: { value: 0 }, uTime: { value: 0 } } }));
    this.glow = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uOn: { value: 0 } },
        vertexShader: "varying vec2 vQ; void main(){ vQ=position.xy*2.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
        fragmentShader: "varying vec2 vQ; uniform float uOn; void main(){ float a=smoothstep(1.,0.,length(vQ)); gl_FragColor=vec4(vec3(.10,.14,.32)*a*a*uOn,1.); }",
      }),
    );
    this.glow.rotation.x = -Math.PI / 2;
    this.glow.renderOrder = -8;
    this.group.add(this.set, this.glow, this.shade);
  }

  /** Stands it at this spot, this wide and this tall, for a camera that looks this many radians up. */
  place(at: Vector3, w: number, h: number, pitch: number) {
    const { set, glow, shade } = this;
    set.rotation.x = pitch;
    set.scale.set(w, h / TALL, w);
    set.position.copy(at).add(this.back.set(0, 0, -FRONT * w).applyEuler(set.rotation));
    glow.position.set(at.x, -EYE + 0.02, at.z + w * 0.2);
    glow.scale.set(w * 1.9, w * 1.1, 1);
    shade.position.set(at.x, -EYE + 0.015, at.z - w * 0.42);
    shade.material.uniforms.uSize.value.set(w * 0.96, w * 0.7);
  }
  private readonly back = new Vector3();

  update(fall: Fall, on: boolean, dt: number, t: number) {
    this.on = fall.still ? (on ? 1 : 0) : Math.max(0, Math.min(1, this.on + (on ? dt / 0.7 : -dt / 0.25)));
    this.set.material.uniforms.uOn.value = this.glow.material.uniforms.uOn.value = this.on;
    this.set.material.uniforms.uTime.value = fall.still ? 0 : t;
  }
}
