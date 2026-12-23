import { Group, MathUtils, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from "three";
import { EYE, top } from "./boxes";
import type { Fall, Prop } from "./fall";

const { clamp, lerp, smoothstep } = MathUtils;

/** Where in the last part of the page it stops being the page that moves it. */
const DROP = 0.6;

/** The end of the fall. The page brings the cat down to just above the roof, and then it does the rest itself. */
export class Roof implements Prop {
  readonly scene = "night" as const;
  readonly group = new Group();
  private readonly shade: Mesh<PlaneGeometry, ShaderMaterial>;
  private state: "air" | "drop" | "down" = "air";
  private since = 0;
  private height = 30;
  private speed = 0;
  private struck = -99;
  private stand = 0.6;
  private readonly spot = new Vector3();
  private readonly lid = new Vector3();
  /** What it lands on, and how much nearer that is than the roof was. */
  private floor = -EYE;
  private near = 1;
  onLand: (() => void) | null = null;

  constructor() {
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uDark: { value: 0 }, uWide: { value: 1 }, uRing: { value: 9 } },
      vertexShader: "varying vec2 vQ; void main(){ vQ=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: /* glsl */ `
varying vec2 vQ; uniform float uDark,uWide,uRing;
void main(){
  float r=length(vQ*vec2(1.,1.35))/uWide; float a=uDark*(.80*exp(-r*r*3.2)+.35*exp(-r*r*.9));
  // The wet part of the roof notices.
  float ring=exp(-pow((length(vQ)-uRing)*5.,2.))*max(0.,1.-uRing/3.)*.5;
  gl_FragColor=vec4(vec3(1.,.42,.25)*ring,a*(1.-ring)); if(ring>a) gl_FragColor=vec4(1.,.42,.25,ring);
}`,
    });
    this.shade = new Mesh(new PlaneGeometry(7, 7), material);
    this.shade.rotation.x = -Math.PI / 2;
    this.shade.renderOrder = -10;
    this.group.add(this.shade);
  }

  /** The camera starts among the stars and ends up looking across the roof. */
  pitch(fall: Fall) {
    let down = fall.portrait ? -5 : -4;
    if (fall.ledge) {
      // The sign has to stay above the box that is coming up. Once that has gone past, it looks straight at the ones below.
      const { height } = fall.stage, up = 1 - (fall.ledge.y - fall.ledge.h / 2 - fall.scroll) / height;
      down -= 13 * smoothstep(up, 0.35, 0.66) * (1 - smoothstep(up, 0.86, 1.4));
    }
    return fall.resting ? down : lerp(26, down, smoothstep(fall.through, 0.12, 0.62));
  }

  direct(fall: Fall, dt: number, t: number) {
    const { cat } = fall, f = fall.resting ? 1 : fall.through;
    const across = fall.portrait ? 0.02 : 0.17;
    const depth = fall.portrait ? 11.5 : 10.4;
    this.spot.set(Math.sin(across) * depth, -EYE, -Math.cos(across) * depth);
    this.floor = -EYE;
    this.near = 1;
    if (fall.ledge) {
      // On a phone the box comes up over the roof, and the cat gets on it. It is as big on the screen as it was.
      top(fall, fall.ledge, this.lid);
      const on = smoothstep(this.lid.y, -EYE - 1.2, -EYE + 0.2);
      this.near = lerp(1, -this.lid.z / -this.spot.z, on);
      this.spot.multiplyScalar(this.near);
      this.floor = Math.max(-EYE * this.near, this.lid.y);
    }
    cat.size = (fall.portrait ? 0.9 : 1) * this.near;
    const page = 1.6 + 11 * (1 - smoothstep(f, 0.02, DROP)) * (1.12 - f);

    if (fall.jumping || fall.still) {
      this.state = f > DROP ? "down" : "air";
      this.height = this.state === "down" ? 0 : page;
      this.since = t - 9;
      this.speed = 0;
      if (fall.resting && !fall.still) {
        // Nobody scrolled it here, so it drops in.
        this.state = "drop";
        this.height = 13;
      }
    }
    if (this.state !== "air" && f < DROP - 0.06) {
      // Going back up. It does not explain how.
      this.state = "air";
      this.since = t;
    } else if (this.state === "air" && f > DROP) {
      this.state = "drop";
      this.speed = 4;
    }
    if (this.state === "air") {
      this.height += (page - this.height) * (1 - Math.exp(-dt * 7));
      cat.rush = 0.95;
      cat.hold("spread", 6);
      cat.tilt = 0.1;
    } else if (this.state === "drop") {
      this.speed += 26 * dt;
      this.height -= this.speed * dt;
      cat.hold("reach", 13);
      cat.tilt = 0.12;
      if (this.height <= 0) {
        this.height = 0;
        this.state = "down";
        this.since = t;
        this.struck = t;
        this.onLand?.();
      }
    } else {
      const s = t - this.since;
      cat.rush += (0 - cat.rush) * (1 - Math.exp(-dt * 9));
      cat.tilt = s < 1.5 ? 0 : 0.07;
      if (s < 0.24) cat.hold("crouch", 26);
      else if (s < 1.5) cat.hold("stand", 9);
      else cat.hold("sit", 3.4);
    }
    cat.heading = this.state === "down" ? -0.42 : -0.5;
    cat.roll = this.state === "air" ? 0.25 : 0;
    cat.at.set(this.spot.x, this.floor + this.height * this.near, this.spot.z).add(fall.pushing(this.state === "down"));
    if (cat.at.y < this.floor) cat.at.y = this.floor;
    cat.at.y += this.stand;
    return true;
  }

  update(fall: Fall, dt: number, t: number) {
    const { cat } = fall;
    // However it is holding its legs, the lowest paw is what touches the roof.
    this.stand += (cat.soles - this.stand) * (fall.jumping ? 1 : 1 - Math.exp(-dt * 24));
    const lift = Math.max(0, cat.at.y - this.floor - this.stand);
    this.shade.position.set(cat.at.x, this.floor + 0.02, cat.at.z);
    const u = this.shade.material.uniforms;
    u.uDark.value = 0.86 * clamp(1 - lift / 5, 0, 1) ** 2;
    u.uWide.value = 1.15 + lift * 0.4;
    u.uRing.value = fall.still ? 9 : (t - this.struck) * 3.4;
  }
}
