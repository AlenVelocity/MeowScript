import { Color, Vector3 } from "three";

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
