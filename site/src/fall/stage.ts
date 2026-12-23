import {
  BufferAttribute,
  BufferGeometry,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
  type Texture,
} from "three";
import { Dome } from "./dome";

const COPY = "varying vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }";

const down = /* glsl */ `
varying vec2 vUv; uniform sampler2D uMap; uniform vec2 uPixel; uniform float uCut;
vec3 take(vec2 o){ vec3 c=min(texture2D(uMap,vUv+o*uPixel).rgb,vec3(6.)); float l=max(c.r,max(c.g,c.b)); return c*(uCut>0.?smoothstep(uCut,uCut+.45,l):1.); }
void main(){
  vec3 c=take(vec2(0.))*.25;
  c+=(take(vec2(-1.,-1.))+take(vec2(1.,-1.))+take(vec2(-1.,1.))+take(vec2(1.,1.)))*.125;
  c+=(take(vec2(-2.,0.))+take(vec2(2.,0.))+take(vec2(0.,-2.))+take(vec2(0.,2.)))*.0625;
  gl_FragColor=vec4(c,1.);
}`;

const up = /* glsl */ `
varying vec2 vUv; uniform sampler2D uMap,uBase; uniform vec2 uPixel; uniform float uMix;
void main(){
  vec3 c=texture2D(uMap,vUv).rgb*.25;
  c+=(texture2D(uMap,vUv+vec2(-1.,0.)*uPixel).rgb+texture2D(uMap,vUv+vec2(1.,0.)*uPixel).rgb+texture2D(uMap,vUv+vec2(0.,-1.)*uPixel).rgb+texture2D(uMap,vUv+vec2(0.,1.)*uPixel).rgb)*.125;
  c+=(texture2D(uMap,vUv+vec2(-1.,-1.)*uPixel).rgb+texture2D(uMap,vUv+vec2(1.,-1.)*uPixel).rgb+texture2D(uMap,vUv+vec2(-1.,1.)*uPixel).rgb+texture2D(uMap,vUv+vec2(1.,1.)*uPixel).rgb)*.0625;
  gl_FragColor=vec4(texture2D(uBase,vUv).rgb+c*uMix,1.);
}`;

const finish = /* glsl */ `
varying vec2 vUv; uniform sampler2D uMap,uBloom; uniform float uTime,uBloomGain,uAspect,uRush,uVignette; uniform vec2 uSize;
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){
  vec2 q=vUv-.5; 
  vec3 c=texture2D(uMap,vUv).rgb;
  // At speed the edges of the picture smear upwards.
  if(uRush>.01){
    float e=smoothstep(.18,.62,length(q*vec2(1.,.8)))*uRush; vec3 s=c; float n=1.; float j=hash(gl_FragCoord.xy+uTime)*.5;
    for(int i=1;i<7;i++){ vec2 o=vec2(0.,(float(i)+j-3.5)*.011*e); s+=texture2D(uMap,vUv+o).rgb; n+=1.; }
    c=mix(c,s/n,step(.001,e));
  }
  c+=texture2D(uBloom,vUv).rgb*uBloomGain;
  c*=1.-uVignette*smoothstep(.35,.95,length(q*vec2(min(1.,uAspect*.75),1.)*1.25));
  // Everything up to .7 is left as it was made. Brighter than that rolls off.
  float m=max(c.r,max(c.g,c.b)); float r=m<.7?m:1.-.3*exp(-(m-.7)/.3); c*=r/max(m,1e-4);
  c=mix(c,vec3(r),smoothstep(1.,4.,m)*.55);
  vec3 s=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c));
  s+=(hash(gl_FragCoord.xy+fract(uTime)*517.)-.5)*.013;
  gl_FragColor=vec4(s,1.);
}`;

export interface Quality {
  /** Most device pixels per CSS pixel. */
  ratio: number;
  samples: number;
  bloom: boolean;
}

/** Owns the canvas: draws the scene, lets the bright parts glow, and develops the picture. */
export class Stage {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(42, 1, 0.1, 900);
  readonly dome = new Dome();
  readonly look = { bloom: { value: 0.32 }, rush: { value: 0 }, vignette: { value: 0.28 } };
  width = 1;
  height = 1;
  /** How far down the picture has been slid, in pixels. Nothing in it turns, the way it would if the camera did. */
  slide = 0;
  private ratio = 1;
  private readonly screen = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly time = { value: 0 };
  private picture!: WebGLRenderTarget;
  private downs: WebGLRenderTarget[] = [];
  private ups: WebGLRenderTarget[] = [];
  private readonly passes: Record<"down" | "up" | "finish", ShaderMaterial>;

  constructor(canvas: HTMLCanvasElement, public quality: Quality) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: "high-performance" });
    this.renderer.autoClear = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.outputColorSpace = "srgb-linear";
    this.scene.add(this.dome.mesh);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const pass = (fragmentShader: string, uniforms: ShaderMaterial["uniforms"]) =>
      new ShaderMaterial({ vertexShader: COPY, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    this.passes = {
      down: pass(down, { uMap: { value: null }, uPixel: { value: new Vector2() }, uCut: { value: 0 } }),
      up: pass(up, { uMap: { value: null }, uBase: { value: null }, uPixel: { value: new Vector2() }, uMix: { value: 0.8 } }),
      finish: pass(finish, {
        uMap: { value: null }, uBloom: { value: null }, uTime: this.time, uBloomGain: this.look.bloom, uAspect: { value: 1 },
        uRush: this.look.rush, uVignette: this.look.vignette, uSize: { value: new Vector2() },
      }),
    };
    this.quad = new Mesh(geometry, this.passes.finish);
    this.quad.frustumCulled = false;
  }

  resize(width: number, height: number, ratio = Math.min(window.devicePixelRatio || 1, this.quality.ratio)) {
    this.width = width;
    this.height = height;
    this.ratio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    this.picture?.dispose();
    for (const target of [...this.downs, ...this.ups]) target.dispose();
    const options = { type: HalfFloatType, format: RGBAFormat, magFilter: LinearFilter, minFilter: LinearFilter, depthBuffer: false } as const;
    this.picture = new WebGLRenderTarget(w, h, { ...options, depthBuffer: true, samples: this.quality.samples });
    this.downs = [];
    this.ups = [];
    if (this.quality.bloom)
      for (let i = 0; i < 5; i++) {
        const bw = Math.max(2, w >> (i + 2)), bh = Math.max(2, h >> (i + 2));
        this.downs.push(new WebGLRenderTarget(bw, bh, options));
        if (i < 4) this.ups.push(new WebGLRenderTarget(bw, bh, options));
      }
    this.passes.finish.uniforms.uAspect.value = width / height;
    this.passes.finish.uniforms.uSize.value.set(w, h);
  }

  /** Gets the camera ready, for whatever has to know where things are on the screen before they are drawn. */
  aim(fov: number, slide: number) {
    const { camera, width, height } = this;
    this.slide = slide;
    camera.fov = fov;
    if (slide) camera.setViewOffset(width, height, 0, slide, width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  get pixelRatio() {
    return this.ratio;
  }

  private draw(material: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.screen);
  }

  render(seconds: number) {
    const { camera, dome } = this;
    this.time.value = seconds % 100;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    dome.u.uShift.value = (this.slide / this.height) * 2 * tan;
    dome.u.uToWorld.value = camera.matrixWorld;
    dome.u.uTan.value = new Vector2(tan * camera.aspect, tan);
    dome.u.uTime.value = seconds;
    this.renderer.setRenderTarget(this.picture);
    this.renderer.render(this.scene, camera);
    let bloom: Texture | null = null;
    if (this.downs.length) {
      let from = this.picture.texture;
      let fw = this.picture.width, fh = this.picture.height;
      this.downs.forEach((target, i) => {
        const u = this.passes.down.uniforms;
        u.uMap.value = from;
        u.uPixel.value.set(1 / fw, 1 / fh);
        u.uCut.value = i === 0 ? 0.98 : 0;
        this.draw(this.passes.down, target);
        from = target.texture;
        fw = target.width;
        fh = target.height;
      });
      for (let i = 3; i >= 0; i--) {
        const u = this.passes.up.uniforms;
        const coarse = i === 3 ? this.downs[4] : this.ups[i + 1];
        u.uMap.value = coarse.texture;
        u.uBase.value = this.downs[i].texture;
        u.uPixel.value.set(1 / coarse.width, 1 / coarse.height);
        this.draw(this.passes.up, this.ups[i]);
      }
      bloom = this.ups[0].texture;
    }
    const u = this.passes.finish.uniforms;
    u.uMap.value = this.picture.texture;
    u.uBloom.value = bloom ?? this.picture.texture;
    const gain = this.look.bloom.value;
    if (!bloom) this.look.bloom.value = 0;
    this.draw(this.passes.finish, null);
    this.look.bloom.value = gain;
  }

  dispose() {
    this.picture?.dispose();
    for (const target of [...this.downs, ...this.ups]) target.dispose();
    this.renderer.dispose();
  }
}
