import { Color, Matrix4, Vector3 } from "three";

/** One set of lights for everything in the sky, so the cat, the letters and the boxes agree. */
export const light = {
  sunDir: { value: new Vector3(0.5, 0.2, -0.8).normalize() },
  sun: { value: new Color(1.0, 0.72, 0.5) },
  sky: { value: new Color(0.45, 0.6, 0.85) },
  ground: { value: new Color(0.6, 0.6, 0.78) },
  /** A soft light from beside the camera, so a cat with the sun behind it still has a face. */
  fill: { value: new Color(0.4, 0.38, 0.42) },
  fillDir: { value: new Vector3(-0.4, 0.35, 0.85).normalize() },
  haze: { value: new Color(0.95, 0.8, 0.72) },
};

export const glslLight = /* glsl */ `
uniform vec3 uSunDir, uSun, uSky, uGround, uFill, uFillDir, uHaze;
vec3 ambient(vec3 n){ return mix(uGround, uSky, n.y*.5+.5); }
`;

export const lightUniforms = () => ({
  uSunDir: light.sunDir,
  uSun: light.sun,
  uSky: light.sky,
  uGround: light.ground,
  uFill: light.fill,
  uFillDir: light.fillDir,
  uHaze: light.haze,
});

/** How bright a cloud is where it is lit from the side, by the sky and from behind. */
export const lamps = { uSide: { value: new Color() }, uSky: { value: new Color() }, uBehind: { value: new Color() } };

/** The box the cat is sitting in, if it is in one. Nothing of the cat comes out through the card, however it moves its legs. */
export const tub = { uTub: { value: new Matrix4() }, uTubbed: { value: 0 }, uDoze: { value: 0 } };
export const glslTub = /* glsl */ `
uniform mat4 uTub; uniform float uTubbed,uDoze;
bool stuck(vec3 w){
  if(uTubbed<.5) return false;
  vec3 b=(uTub*vec4(w,1.)).xyz;
  // Clip just inside the flap hinges (art/blender/boxes.py). Sleeping paws hang over the front.
  const float rim=1.26;
  if(b.y>=rim) return false;
  return abs(b.x)>.72||(b.z>.70&&b.y<rim-.10*uDoze)||b.z<-.74||b.y<.01;
}
`;
