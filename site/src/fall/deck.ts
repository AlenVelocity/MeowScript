import { Group, InstancedBufferAttribute, InstancedBufferGeometry, Float32BufferAttribute, MathUtils, Mesh, ShaderMaterial, Texture, Vector3 } from "three";
import { lamps } from "./light";

/** How far it is from the middle of a layer of cloud to the edge of it, where half the screen is 1. */
const THICK = 1.75;
/** How far from its middle the first of it can be seen. */
const FAR = THICK + 1.45;

const vertex = /* glsl */ `
attribute vec4 seed; uniform vec3 uDeck; uniform float uFar; varying vec2 vUv; varying float vCell;
void main(){
  // The nearer ones go past faster.
  vec2 at=vec2(seed.x*uDeck.z,uDeck.x*(1.+.3*fract(seed.w*3.7))+seed.y);
  vec2 q=position.xy*vec2(1.72,1.)*seed.z; if(fract(seed.w*9.1)>.5) q.x=-q.x;
  float tan_=uFar/projectionMatrix[1][1];
  gl_Position=projectionMatrix*vec4((at+q)*tan_,-uFar,1.); vUv=position.xy*.5+.5; vCell=floor(seed.w*3.999);
}`;
const fragment = /* glsl */ `
varying vec2 vUv; varying float vCell; uniform sampler2D uMap; uniform float uThin; uniform vec3 uSide,uSky,uBehind,uMist;
float row(float n){ return texture2D(uMap,vec2(vUv.x,1.-(vCell*4.+n+clamp(1.-vUv.y,.01,.99))/16.)).r; }
void main(){
  float a=smoothstep(.02,.9,row(3.))*uThin*smoothstep(0.,.45,vUv.y); if(a<.004) discard;
  vec3 l=pow(vec3(row(0.),row(1.),row(2.)),vec3(2.2)), c=uSide*l.x+uSky*l.y+uBehind*l.z;
  gl_FragColor=vec4(mix(c,uMist,.34+.4*smoothstep(.55,.1,vUv.y)),a);
}`;

/**
 * A layer of cloud between one sky and the next. It comes up from below, there is nothing but cloud for a moment, and it
 * leaves over the top. While there is nothing but cloud, nobody can see that the sky is being changed.
 */
export class Deck {
  readonly group = new Group();
  private readonly uniforms;

  constructor(puffs: Texture, uDeck: { value: Vector3 }, uMist: { value: unknown }, small: boolean) {
    this.uniforms = { uMap: { value: puffs }, uDeck, uMist, ...lamps };
    let s = 11;
    const random = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    const row = (count: number, y: number, spread: number, size: number) =>
      Array.from({ length: count }, (_, i) => [((i + 0.5 + (random() - 0.5) * 0.7) / count) * 2.3 - 1.15, y + (random() - 0.5) * spread, size * (0.8 + random() * 0.5), random()]);
    const edge = small ? 4 : 7;
    // From the top down, so each has the feet of the one above it behind it.
    this.layer([...row(edge, THICK - 0.1, 0.3, 0.42), ...row(edge, THICK - 0.5, 0.3, 0.58), ...row(edge - 2, 0.2, 1.2, 0.7), ...row(edge, 0.3 - THICK, 0.4, 0.56)], 24, 1, -18);
    // A little of it comes between the cat and you.
    this.layer([[-0.72, 0.9, 0.7, 0.1], [0.62, 0.1, 0.8, 0.6], [-0.35, -0.9, 0.75, 0.35]], 4.6, 0.5, 18);
  }

  private layer(seeds: number[][], far: number, thin: number, order: number) {
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.setAttribute("seed", new InstancedBufferAttribute(new Float32Array(seeds.flat()), 4));
    geometry.instanceCount = seeds.length;
    const mesh = new Mesh(geometry, new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, side: 2, uniforms: { ...this.uniforms, uFar: { value: far }, uThin: { value: thin } } }));
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    this.group.add(mesh);
  }

  /** `at` is -1 before it can be seen, 0 in the middle of it and 1 once it has gone. */
  set(at: number, aspect: number) {
    const there = Math.abs(at) < 1;
    this.group.visible = there;
    this.uniforms.uDeck.value.set(MathUtils.clamp(at, -1, 1) * FAR, there ? THICK : 0, aspect);
  }
}
