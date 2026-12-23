import { DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, Texture, Vector2 } from "three";
import { lamps, light } from "./light";

const quad = () => {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
};

function scatter(count: number) {
  let s = 3;
  const random = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  return Array.from({ length: count }, () => [random(), random(), random(), random()]);
}

/** Loose cloud going past, and ice in the air. Both only depend on how far has been fallen, so they run backwards too. */
export class Weather {
  readonly clouds: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly ice: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly travel = { value: 0 };
  readonly amount = { value: 0.5 };
  readonly stretch = { value: 0.2 };
  readonly iceAmount = { value: 0.5 };
  /** Between which heights of the screen the big letters are. A cloud in front of those would only look like a stain. */
  readonly keep = { value: new Vector2(2, 2) };
  /** How high the bottom of the menu is. The menu is white, and so is a cloud. */
  readonly menu = { value: 2 };

  constructor(puffs: Texture, clouds: number, flecks: number) {
    const cg = quad();
    // Far ones first, so near ones are drawn over them.
    const seeds = scatter(clouds).sort((a, b) => b[2] - a[2]);
    cg.setAttribute("seed", new InstancedBufferAttribute(new Float32Array(seeds.flat()), 4));
    cg.instanceCount = clouds;
    this.clouds = new Mesh(
      cg,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        uniforms: { uMap: { value: puffs }, uTravel: this.travel, uAmount: this.amount, uKeep: this.keep, uMenu: this.menu, ...lamps, uAspect: { value: 1.6 } },
        vertexShader: /* glsl */ `
attribute vec4 seed; uniform float uTravel,uAspect; varying vec2 vUv; varying float vA,vDeep,vCell,vHigh;
void main(){
  float deep=mix(3.2,46.,pow(seed.z,1.5)); float span=deep*1.05+3.;
  float y=mod(seed.x*2.*span+uTravel*(1.+.0*seed.w)*1.,2.*span)-span;
  float side=seed.y*2.-1.; float wide=deep*uAspect*.42+2.5;
  // The near ones keep to the sides. Nothing should cross the cat's face.
  float x=sign(side)*mix(mix(.62,.0,smoothstep(8.,22.,deep)),1.15,abs(side))*wide;
  float size=mix(1.5,8.5,smoothstep(3.,46.,deep))*(.7+seed.w*.9);
  vec2 q=position.xy*vec2(1.5,1.)*size; if(seed.w>.5) q.x=-q.x;
  vec4 v=viewMatrix*vec4(x,y,-deep,1.); v.xy+=q;
  vCell=floor(seed.x*3.999); vUv=position.xy*.5+.5;
  vA=smoothstep(1.,.72,abs(y)/span)*smoothstep(2.6,7.,deep)*step(fract(seed.x*17.3+seed.w),.999); vDeep=deep;
  gl_Position=projectionMatrix*v; vHigh=gl_Position.y/gl_Position.w;
}`,
        fragmentShader: /* glsl */ `
varying vec2 vUv; varying float vA,vDeep,vCell,vHigh; uniform sampler2D uMap; uniform vec2 uKeep; uniform float uAmount,uMenu; uniform vec3 uSide,uSky,uBehind;
float row(float n){ return texture2D(uMap,vec2(vUv.x,1.-(vCell*4.+n+clamp(1.-vUv.y,.01,.99))/16.)).r; }
void main(){
  float a=row(3.)*vA*clamp(uAmount*mix(.75,1.15,smoothstep(8.,40.,vDeep)),0.,1.);
  a*=1.-smoothstep(uKeep.x-.12,uKeep.x,vHigh)*(1.-smoothstep(uKeep.y,uKeep.y+.34,vHigh));
  a*=1.-smoothstep(uMenu-.16,uMenu,vHigh);
  if(a<.004) discard;
  vec3 l=pow(vec3(row(0.),row(1.),row(2.)),vec3(2.2));
  gl_FragColor=vec4(uSide*l.x+uSky*l.y+uBehind*l.z,a);
}`,
      }),
    );
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -20;

    const ig = quad();
    ig.setAttribute("seed", new InstancedBufferAttribute(new Float32Array(scatter(flecks).flat()), 4));
    ig.instanceCount = flecks;
    this.ice = new Mesh(
      ig,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        uniforms: { uTravel: this.travel, uStretch: this.stretch, uAmount: this.iceAmount, uSun: light.sun, uAspect: { value: 1.6 } },
        vertexShader: /* glsl */ `
attribute vec4 seed; uniform float uTravel,uStretch,uAspect; varying vec2 vQ; varying float vA;
void main(){
  float deep=mix(2.4,17.,seed.z); float span=deep*.62+1.5;
  float y=mod(seed.x*2.*span+uTravel*1.6,2.*span)-span; float x=(seed.y*2.-1.)*deep*uAspect*.5;
  x+=sin(uTravel*.2+seed.w*40.)*.12;
  vec4 v=viewMatrix*vec4(x,y,-deep,1.); vQ=position.xy;
  v.xy+=position.xy*vec2(.0075+.006*seed.w,.010+uStretch*(.5+seed.w));
  vA=smoothstep(1.,.8,abs(y)/span)*(.35+.65*seed.w)*smoothstep(2.,4.,deep);
  gl_Position=projectionMatrix*v;
}`,
        fragmentShader: /* glsl */ `
varying vec2 vQ; varying float vA; uniform float uAmount; uniform vec3 uSun;
void main(){ float a=(1.-abs(vQ.x))*pow(max(0.,1.-abs(vQ.y)),.7)*vA*uAmount; gl_FragColor=vec4(mix(vec3(1.),uSun,.35)*1.15,a); }`,
      }),
    );
    this.ice.frustumCulled = false;
    this.ice.renderOrder = 20;
  }

  resize(aspect: number) {
    this.clouds.material.uniforms.uAspect.value = aspect;
    this.ice.material.uniforms.uAspect.value = aspect;
  }
}
