import { ShaderMaterial, UniformsLib, UniformsUtils } from "three";
import { glslLight, lightUniforms, glslTub, tub } from "./light";

const vertex = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
attribute vec4 coat; uniform float uOpen,uTongue; varying vec3 vN,vW,vCoat,vP; varying vec2 vMouth;
void main(){
  mat4 bone = bindMatrixInverse*(skinWeight.x*getBoneMatrix(skinIndex.x)+skinWeight.y*getBoneMatrix(skinIndex.y)+skinWeight.z*getBoneMatrix(skinIndex.z)+skinWeight.w*getBoneMatrix(skinIndex.w))*bindMatrix;
  mat4 toWorld = modelMatrix*bone;
  // The alpha says what is in the mouth. The floor of that is a tongue, and it comes up when the mouth is open.
  vMouth=vec2(1.-coat.a,smoothstep(-.1,.4,normal.y)); vP=position;
  float bulge=vMouth.x*vMouth.y*exp(-position.x*position.x*260.)*smoothstep(1.01,1.07,position.z);
  vec4 worldPosition = toWorld*vec4(position+(vec3(0.,.030,.012)*uOpen+vec3(0.,.035,.085)*uTongue)*bulge,1.);
  vN=normalize(mat3(toWorld)*normal); vW=worldPosition.xyz;
  vCoat=coat.rgb*coat.rgb*(coat.rgb*.305306+.682171)+coat.rgb*.012523;
  vec3 transformedNormal = normalize(mat3(viewMatrix)*vN);
  #include <shadowmap_vertex>
  gl_Position = projectionMatrix*viewMatrix*worldPosition;
}`;

const fragment = /* glsl */ `
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${glslLight}
varying vec3 vN,vW,vCoat,vP; varying vec2 vMouth; uniform float uOpen,uTongue;
${glslTub}
void main(){
  if(stuck(vW)) discard;
  vec3 N=normalize(vN), V=normalize(cameraPosition-vW);
  float nl=dot(N,uSunDir), nv=max(0.,dot(N,V)), shadow=getShadowMask();
  // Soft all over, like a toy: light wraps round it, and the edges are a little brighter than they should be.
  float sun=clamp((nl+.25)/1.25,0.,1.); sun*=sun*.35+.65;
  vec3 coat=vCoat;
  // The line from the nose down to the lip.
  coat*=1.-.55*smoothstep(.0056,.0010,abs(vP.x))*smoothstep(1.18,1.2,vP.z)*smoothstep(.330,.345,vP.y)*smoothstep(.425,.405,vP.y)*(1.-vMouth.x);
  float wet=smoothstep(.42,.62,vMouth.x), lip=smoothstep(.10,.30,vMouth.x)*(1.-wet);
  if(vMouth.x>.05){
    float tongue=vMouth.y*smoothstep(.074,.056,abs(vP.x))*smoothstep(1.03,1.06,vP.z)*smoothstep(1.176,1.158,vP.z+abs(vP.x)*.25);
    vec3 pink=vec3(.78,.24,.25)*(1.-.30*exp(-vP.x*vP.x*20400.));
    vec3 in_=mix(vec3(.20,.030,.040),pink,tongue)*mix(.35,1.,uOpen)*mix(.35,1.,smoothstep(1.00,1.14,vP.z));
    // The lips don't quite meet in the middle. Shut, whatever shows between them is lip and not a hole.
    in_=mix(coat*vec3(.50,.52,.60),in_,smoothstep(.01,.12,uOpen+uTongue));
    coat=mix(mix(coat,vec3(.085,.036,.034),lip*.92),in_,wet);
  }
  vec3 c=coat*(ambient(N)*.92+uFill*pow(clamp(dot(N,uFillDir)*.55+.45,0.,1.),1.4)*1.15+uSun*sun*mix(.2,1.,shadow));
  c+=(coat*.6+.10*(1.-wet))*uSun*pow(1.-nv,2.6)*smoothstep(-.35,.5,nl)*.75;
  c+=uSky*pow(1.-nv,3.)*.12;
  vec3 H=normalize(uFillDir+V); c+=uFill*pow(max(0.,dot(N,H)),26.)*.045;
  gl_FragColor=vec4(c,1.);
}`;

/** How far the mouth is open and the tongue is out, from 0 to 1. */
export const coatMaterial = (open: { value: number }, tongue: { value: number }) =>
  new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, lights: true, uniforms: { ...UniformsUtils.clone(UniformsLib.lights), ...lightUniforms(), ...tub, uOpen: open, uTongue: tongue } });
