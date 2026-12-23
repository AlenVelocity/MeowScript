import { MathUtils, Mesh, PlaneGeometry, ShaderMaterial } from "three";
import type { Fall } from "./fall";

const { clamp } = MathUtils;

/** The last bit of a fall: coming down, taking the weight, having a look round, and sitting. With whatever is under it getting darker. */
export class Landing {
  readonly shade: Mesh<PlaneGeometry, ShaderMaterial>;
  /** How far there is to go. It is measured in cats that are 1 big. */
  height = 0;
  down = false;
  private speed = 0;
  private since = -99;
  private struck = -99;
  /** How far the middle of the cat is over its paws. */
  private stand = 0.6;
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
  float near=(length(vQ)-uRing)*5., ring=exp(-near*near)*max(0.,1.-uRing/3.)*.5;
  gl_FragColor=vec4(vec3(1.,.42,.25)*ring,a*(1.-ring)); if(ring>a) gl_FragColor=vec4(1.,.42,.25,ring);
}`,
    });
    this.shade = new Mesh(new PlaneGeometry(7, 7), material);
    this.shade.rotation.x = -Math.PI / 2;
    this.shade.renderOrder = -10;
  }

  /** Lets go of it that far up. Or it has been sitting there all along. */
  start(t: number, height: number) {
    this.height = height;
    this.speed = 0;
    this.down = height <= 0;
    this.since = t - 9;
    this.struck = -99;
  }

  /** Falls, and holds the cat the way it should be by now. */
  fall({ cat }: Fall, dt: number, t: number) {
    if (!this.down) {
      this.speed += 26 * dt;
      this.height -= this.speed * dt;
      cat.hold("reach", 13);
      cat.tilt = 0.12;
      if (this.height > 0) return;
      this.height = 0;
      this.down = true;
      this.since = this.struck = t;
      this.onLand?.();
      return;
    }
    const s = t - this.since;
    // There is no wind down here.
    cat.rush = Math.max(0.1, cat.rush - 0.75 * (1 - Math.exp(-s * 5)));
    cat.tilt = s < 1.5 ? 0 : 0.07;
    if (s < 0.24) cat.hold("crouch", 26);
    else if (s < 1.5) cat.hold("stand", 9);
    else if (cat.asleep) cat.hold("loaf", 2.6);
    else cat.hold("sit", 3.4);
  }

  /** Puts its paws on the floor, or that far over it. */
  put(fall: Fall, floor: number, scale: number, dt: number, t: number) {
    const { cat } = fall, u = this.shade.material.uniforms;
    cat.at.y = Math.max(floor, floor + this.height * scale + fall.pushed.y) + this.stand;
    // However it is holding its legs, the lowest paw is what touches the roof.
    this.stand += (cat.soles - this.stand) * (fall.jumping ? 1 : 1 - Math.exp(-dt * 24));
    this.dim(fall, floor);
    u.uRing.value = fall.still ? 9 : (t - this.struck) * 3.4;
  }

  /** What is under a cat that is on its way. */
  dim({ cat }: Fall, floor: number) {
    const u = this.shade.material.uniforms, lift = Math.max(0, cat.at.y - floor - this.stand);
    this.shade.position.set(cat.at.x, floor + 0.02, cat.at.z);
    u.uDark.value = 0.86 * clamp(1 - lift / 5, 0, 1) ** 2;
    u.uWide.value = 1.15 + lift * 0.4;
  }

  dispose() {
    this.shade.geometry.dispose();
    this.shade.material.dispose();
  }

  /** How far over the floor the cat is now. */
  over({ cat }: Fall, floor: number) {
    return cat.at.y - floor - this.stand;
  }
}
