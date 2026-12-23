import { ShaderMaterial, UniformsLib, UniformsUtils } from "three";
import { glslLight, lightUniforms, glslTub, tub } from "./light";

const vertex = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
attribute vec4 coat; varying vec3 vN,vW,vCoat;
void main(){
  mat4 bone = bindMatrixInverse*(skinWeight.x*getBoneMatrix(skinIndex.x)+skinWeight.y*getBoneMatrix(skinIndex.y)+skinWeight.z*getBoneMatrix(skinIndex.z)+skinWeight.w*getBoneMatrix(skinIndex.w))*bindMatrix;
  mat4 toWorld = modelMatrix*bone;
  vec4 worldPosition = toWorld*vec4(position,1.);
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
varying vec3 vN,vW,vCoat;
${glslTub}
void main(){
  if(stuck(vW)) discard;
  vec3 N=normalize(vN), V=normalize(cameraPosition-vW);
  float nl=dot(N,uSunDir), nv=max(0.,dot(N,V)), shadow=getShadowMask();
  // Soft all over, like a toy: light wraps round it, and the edges are a little brighter than they should be.
  float sun=clamp((nl+.25)/1.25,0.,1.); sun*=sun*.35+.65;
  vec3 c=vCoat*(ambient(N)*.92+uFill*pow(clamp(dot(N,uFillDir)*.55+.45,0.,1.),1.4)*1.15+uSun*sun*mix(.2,1.,shadow));
  c+=(vCoat*.6+.10)*uSun*pow(1.-nv,2.6)*smoothstep(-.35,.5,nl)*.75;
  c+=uSky*pow(1.-nv,3.)*.12;
  vec3 H=normalize(uFillDir+V); c+=uFill*pow(max(0.,dot(N,H)),26.)*.045;
  gl_FragColor=vec4(c,1.);
}`;

export const coatMaterial = () =>
  new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, lights: true, uniforms: { ...UniformsUtils.clone(UniformsLib.lights), ...lightUniforms(), ...tub } });
