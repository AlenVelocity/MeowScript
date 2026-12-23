import { Color, Vector3 } from "three";
import { air, type Air } from "./dome";

export type SceneName = "dawn" | "sky" | "dusk" | "night" | "space";

const rgb = (hex: string, times = 1) => new Color(hex).multiplyScalar(times);
/** Which way the light comes from: degrees round from straight ahead, and up. */
const from = (around: number, up: number) => {
  const a = (around * Math.PI) / 180, e = (up * Math.PI) / 180;
  return new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
};

/** What each lamp does to a cloud, and the colour of one that is being written on. */
export interface CloudLook {
  side: Color;
  sky: Color;
  behind: Color;
  paper: Color;
}
const cloud = (side: Color, sky: Color, behind: Color, paper: string): CloudLook => ({ side, sky, behind, paper: new Color(paper) });

export interface SceneLook {
  paper: CloudLook;
  air: Air;
  plate: string | null;
  veil: string | null;
  lon: [number, number];
  lat: [number, number];
  haze: [colour: Color, degrees: number];
  sunDir: Vector3;
  sun: Color;
  sky: Color;
  ground: Color;
  fill: Color;
  fillDir: Vector3;
  /** What it goes white with on the way in. */
  mist: Color;
  clouds: number;
  ice: number;
  letters: Color;
  letterShade: Color;
  pitch: number;
  moon?: { at: Vector3; size: number };
}

export const scenes: Record<SceneName, SceneLook> = {
  dawn: {
    paper: cloud(rgb("#ffd2b0", 0.6), rgb("#93aee8", 0.62), rgb("#ff9f62", 0.7), "#ffefe6"),
    air: air("#0f3f8c", "#3f80cf", "#e6a0ac", "#ffbd80", "#ff8a40", "#8499c8", 0.9, 0),
    plate: "dawn", veil: "dawn-veil", lon: [-52, 52], lat: [-60, 12],
    haze: [new Color("#ffc3a0"), 5],
    sunDir: from(52, 11), sun: rgb("#ffab6b", 1.35), sky: rgb("#86b0ea", 0.92), ground: rgb("#c4a9cb", 0.8), fill: rgb("#ffe2cd", 0.6), fillDir: new Vector3(-0.35, 0.3, 0.9).normalize(),
    mist: new Color("#f3dcd8"), clouds: 0.5, ice: 0.5,
    letters: new Color("#ee5230"), letterShade: new Color("#e8b9c4"), pitch: 0.6,
  },
  sky: {
    paper: cloud(rgb("#fff4e0", 0.72), rgb("#9cc6f8", 0.62), rgb("#ffffff", 0.3), "#ffffff"),
    air: air("#0f4b9e", "#2f7bd0", "#8cc0ee", "#cfe6f7", "#fff0d0", "#2d69a6", 0.55, 0),
    plate: "sky", veil: null, lon: [-52, 52], lat: [-60, 12],
    haze: [new Color("#cfe4f5"), 6],
    sunDir: from(70, 40), sun: rgb("#fff0d6", 1.35), sky: rgb("#7fb4f2", 0.95), ground: rgb("#9fc0e2", 0.75), fill: rgb("#fff4e6", 0.55), fillDir: new Vector3(-0.35, 0.3, 0.9).normalize(),
    mist: new Color("#eaf2fa"), clouds: 0.6, ice: 0.35,
    letters: new Color("#ff5a34"), letterShade: new Color("#f3a58f"), pitch: 0,
  },
  dusk: {
    paper: cloud(rgb("#ffab8a", 0.42), rgb("#8471c6", 0.6), rgb("#ff7c40", 1.1), "#ffdccb"),
    air: air("#242a78", "#5f52b4", "#e8688e", "#ffab5a", "#ff7a2e", "#51407e", 0.6, 1),
    plate: "dusk", veil: null, lon: [-52, 52], lat: [-60, 12],
    haze: [new Color("#ff9d6a"), 7],
    sunDir: from(-24, 5), sun: rgb("#ff8a4a", 1.25), sky: rgb("#8f8ad8", 0.62), ground: rgb("#c08a94", 0.55), fill: rgb("#ffe2cc", 0.78), fillDir: new Vector3(0.4, 0.25, 0.9).normalize(),
    mist: new Color("#f7b2a0"), clouds: 0.45, ice: 0.4,
    letters: new Color("#2a30a0"), letterShade: new Color("#8a5a9c"), pitch: 1,
  },
  night: {
    paper: cloud(rgb("#ff8a5a", 0.06), rgb("#363c86", 0.4), rgb("#ff6a3c", 0.25), "#161a3c"),
    air: air("#070b24", "#121b48", "#2c2f6c", "#6a4a7e", "#ff9a60", "#0c1030", 0.25, 0, 1),
    plate: "night", veil: null, lon: [-52, 52], lat: [-46, 32],
    haze: [new Color("#4a3f72"), 0],
    sunDir: from(6, 22), sun: rgb("#ff6a3c", 1.25), sky: rgb("#5a62c0", 0.42), ground: rgb("#7a3f48", 0.4), fill: rgb("#ffb878", 0.78), fillDir: new Vector3(0.72, 0.16, 0.68).normalize(),
    mist: new Color("#2b2b5a"), clouds: 0, ice: 0,
    letters: new Color("#ff4a26"), letterShade: new Color("#6a4a7e"), pitch: -4, moon: { at: from(9, 27), size: 0.125 },
  },
  space: {
    paper: cloud(rgb("#8fc4ff", 0.1), rgb("#24488f", 0.4), rgb("#8fd0ff", 0.4), "#0c1a3c"),
    air: air("#02030a", "#050817", "#0a1636", "#24589f", "#7ab4ea", "#0d2f66", 0.5, 0, 1.5),
    plate: null, veil: null, lon: [-52, 52], lat: [-60, 34],
    haze: [new Color("#8fd0ff"), 3],
    sunDir: from(48, 20), sun: rgb("#fff2e0", 1.5), sky: rgb("#4a68b8", 0.45), ground: rgb("#4f8fe0", 0.7), fill: rgb("#dfe8ff", 0.45), fillDir: new Vector3(-0.35, 0.3, 0.9).normalize(),
    mist: new Color("#02030a"), clouds: 0, ice: 0.25,
    letters: new Color("#ff5a34"), letterShade: new Color("#5a8fe0"), pitch: 14,
  },
};
