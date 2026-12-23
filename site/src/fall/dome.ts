import { BackSide, BufferAttribute, BufferGeometry, Color, LinearMipmapLinearFilter, Mesh, ShaderMaterial, SRGBColorSpace, Texture, Vector3, Vector4 } from "three";
import { light } from "./light";

/** Colours of the sky from straight up to the horizon, and what the sun does to it. */
export interface Air {
  top: Color;
  high: Color;
  low: Color;
  edge: Color;
  glow: Color;
  below: Color;
  /** Size and strength of the sun's halo. */
  halo: number;
  disc: number;
  stars: number;
}

export const air = (top: string, high: string, low: string, edge: string, glow: string, below: string, halo = 1, disc = 1, stars = 0): Air => ({
  top: new Color(top), high: new Color(high), low: new Color(low), edge: new Color(edge), glow: new Color(glow), below: new Color(below), halo, disc, stars,
});

/** A picture of clouds wrapped round the inside of the sky. Angles in degrees. */
export interface Plate {
  texture: Texture;
  lon: [number, number];
  lat: [number, number];
}

const fragment = /* glsl */ `
varying vec2 vUv;
uniform mat4 uToWorld; uniform vec2 uTan;
uniform vec4 uMoon; uniform vec3 uTop,uHigh,uLow,uEdge,uGlow,uBelow,uSunDir; uniform vec3 uSunLook; uniform float uTime,uShift; uniform vec3 uMist,uDeck;
uniform sampler2D uPlate; uniform vec4 uRange; uniform float uShow; uniform vec4 uHaze;
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float soft(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
vec4 plate(sampler2D t, vec4 r, float lon, float lat, vec4 haze){
  vec2 uv=vec2((lon-r.x)/(r.y-r.x),(lat-r.z)/(r.w-r.z));
  // The air is never quite still.
  uv+=vec2(sin(uv.y*26.+uTime*.11+sin(uv.x*13.)*2.),cos(uv.x*22.-uTime*.09+sin(uv.y*17.)*2.))*.00035;
  uv.x=clamp(uv.x,.001,.999);
  vec4 c=texture2D(t,clamp(uv,.001,.999));
  if(uv.y>.999) c=vec4(0.);
  float far=haze.w>0.?smoothstep(-haze.w,0.,lat):0.;
  c.rgb=mix(c.rgb,haze.rgb,far*far*.85);
  return c;
}
void main(){
  vec3 d=normalize((uToWorld*vec4((vUv*2.-1.)*uTan-vec2(0.,uShift),-1.,0.)).xyz);
  float y=d.y;
  float s=max(0.,dot(d,uSunDir));
  vec3 col=mix(uEdge,uLow,smoothstep(0.,.13,y)); col=mix(col,uHigh,smoothstep(.06,.36,y)); col=mix(col,uTop,smoothstep(.25,.85,y));
  col=mix(col,uBelow,smoothstep(.0,-.12,y));
  float side=dot(normalize(d.xz+1e-5),normalize(uSunDir.xz+1e-5))*.5+.5;
  col+=uGlow*(pow(side,3.)*exp(-abs(y)*7.)*.42+pow(s,7.)*.22+pow(s,60.)*.35+pow(s,420.)*.5)*uSunLook.x;
  col+=uGlow*vec3(1.,1.02,1.05)*smoothstep(.99955,.99985,s)*5.*uSunLook.y;
  if(uSunLook.z>.001){
    vec2 g=vec2(atan(d.x,-d.z),asin(clamp(d.y,-1.,1.)))*78.; vec2 c=floor(g); float h=hash(c); vec2 o=vec2(hash(c+7.),hash(c+13.))*.7+.15;
    float tw=.65+.35*sin(uTime*(1.+h*3.)+h*40.);
    col+=vec3(.85,.92,1.)*smoothstep(.14*h,.0,length(fract(g)-o))*step(.80,h)*uSunLook.z*tw*smoothstep(-.02,.35,y)*1.2;
  }
  if(uMoon.w>.0){
    vec3 r=normalize(cross(vec3(0.,1.,0.),uMoon.xyz)), u=cross(uMoon.xyz,r); vec2 q=vec2(dot(d,r),dot(d,u))/uMoon.w; float k=length(q)*step(0.,dot(d,uMoon.xyz))+step(dot(d,uMoon.xyz),0.)*9.;
    float seas=soft(q*2.1+3.)*.55+soft(q*4.7+9.)*.3+soft(q*11.)*.15; float pits=soft(q*24.)*.10+soft(q*46.)*.06;
    vec3 rock=mix(vec3(.80,.66,.55),vec3(1.22,1.10,.94),smoothstep(.36,.62,seas))+pits-.08; rock*=1.-.42*pow(min(k,1.),5.);
    col+=vec3(.30,.24,.40)*exp(-max(0.,k-1.)*1.7)*.42*step(1.,k);
    col=mix(col,rock,smoothstep(1.,1.-fwidth(k)*1.5-.004,k));
  }
  float lon=degrees(atan(d.x,-d.z)), lat=degrees(asin(clamp(d.y,-1.,1.)));
  if(uShow>.5){ vec4 a=plate(uPlate,uRange,lon,lat,uHaze); col=mix(col,a.rgb,a.a); }
  // Inside a cloud there is only cloud. This is the part of it that nobody can see through.
  if(uDeck.y>.0){
    vec2 q=vUv*2.-1.; q.x*=uDeck.z; float up=q.y-uDeck.x;
    float edge=uDeck.y-abs(up+(soft(vec2(q.x*1.7+3.,up*.7))-.5)*.42+(soft(vec2(q.x*4.4,up*1.6+9.))-.5)*.16);
    float billow=soft(vec2(q.x*.9+5.,up*1.5))*.62+soft(vec2(q.x*2.3,up*3.3+2.))*.38;
    col=mix(col,uMist*(.84+.26*billow+.05*up),smoothstep(0.,.5,edge));
  }
  gl_FragColor=vec4(col,1.);
}`;

export class Dome {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  readonly u: ShaderMaterial["uniforms"];

  constructor() {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const c = () => ({ value: new Color() });
    this.u = {
      uToWorld: { value: null }, uTan: { value: null }, uTime: { value: 0 }, uShift: { value: 0 }, uMist: { value: new Color(1, 1, 1) }, uDeck: { value: new Vector3() },
      uMoon: { value: new Vector4() }, uTop: c(), uHigh: c(), uLow: c(), uEdge: c(), uGlow: c(), uBelow: c(),
      uSunDir: light.sunDir, uSunLook: { value: new Vector3(1, 1, 0) },
      uPlate: { value: new Texture() }, uRange: { value: new Vector4(-60, 60, -60, 30) }, uShow: { value: 0 }, uHaze: { value: new Vector4(1, 0.8, 0.7, 5) },
    };
    const material = new ShaderMaterial({
      vertexShader: "varying vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,1.,1.); }",
      fragmentShader: fragment,
      uniforms: this.u,
      depthTest: false,
      depthWrite: false,
      side: BackSide,
    });
    material.side = 2;
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }

  setAir(a: Air) {
    for (const [name, colour] of [["uTop", a.top], ["uHigh", a.high], ["uLow", a.low], ["uEdge", a.edge], ["uGlow", a.glow], ["uBelow", a.below]] as const)
      (this.u[name].value as Color).copy(colour);
    (this.u.uSunLook.value as Vector3).set(a.halo, a.disc, a.stars);
  }

  setPlate({ texture, lon, lat }: Plate) {
    this.u.uPlate.value = texture;
    (this.u.uRange.value as Vector4).set(lon[0], lon[1], lat[0], lat[1]);
  }
}

export async function loadTexture(url: string, colour = true): Promise<Texture> {
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await image.decode();
  const texture = new Texture(image);
  if (colour) texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
