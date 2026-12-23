import { Group, MathUtils, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from "three";
import { EYE, Pile, top, type Goods } from "./boxes";
import type { Act, Fall, Place, Section } from "./fall";

const { clamp, lerp, smoothstep } = MathUtils;

/** The roof again, with a pile of boxes to look through. Nobody scrolled the cat here, so it drops in, and it lands on its feet. */
export class Roof implements Act {
  private readonly group = new Group();
  private readonly pile: Pile;
  private ledge: Place | null = null;
  private readonly shade: Mesh<PlaneGeometry, ShaderMaterial>;
  private state: "drop" | "down" = "drop";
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
  private moon: Vector3 | null = null;
  onLand: (() => void) | null = null;

  constructor(fall: Fall, goods: Goods) {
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
    this.pile = new Pile(goods);
    this.group.add(this.shade, this.pile.group);
    fall.stage.scene.add(this.group);
  }

  leave(fall: Fall) {
    this.pile.settle();
    fall.stage.scene.remove(this.group);
  }

  sections(): Section[] {
    return [{ name: "night", from: -1 }];
  }

  settle() {
    this.pile.settle();
  }

  measure(fall: Fall) {
    // Standing up, the moon would be behind the menu.
    const tan = Math.tan((fall.lens * Math.PI) / 360);
    this.moon = fall.portrait ? new Vector3(0.56 * tan * fall.stage.camera.aspect, 0.46 * tan, -1).applyAxisAngle(new Vector3(1, 0, 0), (-5 * Math.PI) / 180).normalize() : null;
    const ledge = document.querySelector("[data-ledge]");
    this.ledge = ledge && fall.portrait ? fall.place(ledge) : null;
    this.pile.measure(fall);
  }

  title() {
    return "Download";
  }

  write(fall: Fall, text: string, now: number, quick: boolean) {
    const { letters, stage } = fall, depth = 42;
    letters.neon = true;
    letters.group.position.set(0, 2.5, -depth);
    letters.write(text, Math.min(2 * depth * Math.tan((fall.lens * Math.PI) / 360) * stage.camera.aspect * 0.86, 29), 5, 1, now, quick);
  }

  private pitch(fall: Fall) {
    const down = fall.portrait ? -5 : -4, { ledge } = this;
    if (!ledge) return down;
    // The sign has to stay above the box that is coming up. Once that has gone past, it looks straight at the ones below.
    const up = 1 - (ledge.y - ledge.h / 2 - fall.scroll) / fall.stage.height;
    return down - 13 * smoothstep(up, 0.35, 0.66) * (1 - smoothstep(up, 0.86, 1.4));
  }

  step(fall: Fall, dt: number, t: number) {
    const { cat } = fall, { ledge } = this;
    fall.give = 0.5;
    if (this.moon) Object.assign(fall.stage.dome.u.uMoon.value, { x: this.moon.x, y: this.moon.y, z: this.moon.z });
    fall.look(this.pitch(fall), t);
    const across = fall.portrait ? 0.02 : 0.17;
    const depth = fall.portrait ? 11.5 : 10.4;
    this.spot.set(Math.sin(across) * depth, -EYE, -Math.cos(across) * depth);
    this.floor = -EYE;
    this.near = 1;
    if (ledge) {
      // On a phone the box comes up over the roof, and the cat gets on it. It is as big on the screen as it was.
      top(fall, ledge, this.lid);
      const on = smoothstep(this.lid.y, -EYE - 1.2, -EYE + 0.2);
      this.near = lerp(1, -this.lid.z / -this.spot.z, on);
      this.spot.multiplyScalar(this.near);
      this.floor = Math.max(-EYE * this.near, this.lid.y);
    }
    cat.size = (fall.portrait ? 0.9 : 1) * this.near;
    if (fall.jumping) {
      this.state = fall.still ? "down" : "drop";
      this.height = fall.still ? 0 : 13;
      this.speed = 0;
      this.since = t - 9;
    }
    if (this.state === "drop") {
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
    cat.heading = -0.42;
    cat.roll = 0;
    cat.at.set(this.spot.x + fall.pushed.x, Math.max(this.floor, this.floor + this.height * this.near + fall.pushed.y), this.spot.z);
    cat.at.y += this.stand;
    this.pile.update(fall);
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
