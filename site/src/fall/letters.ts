import { Color, ExtrudeGeometry, Group, MathUtils, Mesh, ShaderMaterial, ShapePath, Texture, Vector3, Vector4 } from "three";
import { glslLight, lightUniforms } from "./light";

export interface Face {
  /** Units per em, height of a capital, and the outline of each character as an SVG path. */
  em: number;
  cap: number;
  glyphs: Record<string, [advance: number, path: string]>;
}

const { clamp, lerp } = MathUtils;

const vertex = /* glsl */ `
uniform float uSink; varying vec3 vN,vW,vO; varying float vUp;
void main(){
  vec3 p=position; vO=p; vN=normalize(mat3(modelMatrix)*normal);
  vec4 w=modelMatrix*vec4(p,1.); vW=w.xyz; vUp=p.y;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;

const fragment = /* glsl */ `
varying vec3 vN,vW,vO; varying float vUp; ${glslLight}
uniform sampler2D uVeil; uniform vec4 uVeilRange; uniform vec3 uColor,uShade; uniform float uAir,uNeon,uLit; uniform vec2 uFeet;
void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vW);
  float sun=clamp(dot(N,uSunDir)*.85+.15,0.,1.), face=clamp(dot(N,uFillDir)*.75+.25,0.,1.);
  vec3 c=uColor*(ambient(N)*.34+uFill*face*face*1.75)+uColor*uSun*sun*1.05;
  // The sides away from the sun are the same paint with only the sky on it.
  c=mix(c,c*uSky*1.15,(1.-face)*(1.-sun)*.8);
  // Light comes back up off the clouds, so the feet are never dark.
  float low=smoothstep(uFeet.y,uFeet.x,vW.y);
  float rim=pow(1.-abs(dot(N,V)),3.); c+=uSun*rim*.28*smoothstep(-.1,.6,dot(N,uSunDir));
  // The rounded edges catch whatever is bright.
  vec3 R=reflect(-V,N); c+=(uSun*(pow(max(0.,dot(R,uSunDir)),9.)*.55)+uSky*(pow(max(0.,R.y),6.)*.30))*(1.-.7*low);
  c=mix(c,uShade,uAir+.42*low*low);
  if(uNeon>.5){
    // A sheet of coloured glass with tubes behind it, in a tin box.
    float front=smoothstep(.55,.9,N.z); vec3 tin=uColor*uLit*.16+uSky*.05+uShade*.05;
    c=mix(tin,mix(vec3(.10,.035,.04),uColor*1.17+vec3(.10,.062,.0),uLit),front);
  }
  vec3 d=normalize(vW-cameraPosition);
  float lon=degrees(atan(d.x,-d.z)), lat=degrees(asin(clamp(d.y,-1.,1.)));
  vec2 uv=vec2((lon-uVeilRange.x)/(uVeilRange.y-uVeilRange.x),(lat-uVeilRange.z)/(uVeilRange.w-uVeilRange.z));
  float veil=texture2D(uVeil,clamp(uv,.001,.999)).r; if(uv.y>.999) veil=0.;
  float a=1.-veil;
  if(a<.01) discard;
  gl_FragColor=vec4(c,a);
}`;

/** One letter that can be thrown about by itself. */
export interface Piece {
  holder: Group;
  /** Where the middle of it goes in the word, whose own middle is 0. */
  x: number;
}

/** Letters the size of buildings, standing in the clouds. Whatever is printed is written with these. */
export class Letters {
  readonly group = new Group();
  readonly uniforms: ShaderMaterial["uniforms"];
  private readonly material: ShaderMaterial;
  private readonly depth: number;
  /** How round the edges are. */
  private readonly bevel: number;
  private readonly shapes = new Map<string, ExtrudeGeometry | null>();
  private rows: { mesh: Mesh; home: Vector3; delay: number }[] = [];
  private leaving: { mesh: Mesh; home: Vector3; delay: number; at: number }[] = [];
  private since = -99;
  private text = "";
  shake = 0;
  /** Lit from inside, and switched on instead of rising. */
  neon = false;
  /** How far down a letter goes when it is not there. */
  drop = 26;

  /** How high a row of what is showing is, and all of it. */
  tall = 0;
  high = 0;

  constructor(private readonly face: Face) {
    this.depth = face.em * 0.13;
    this.bevel = face.em * 0.055;
    // A gap that stays a gap.
    face.glyphs["\u00a0"] = face.glyphs[" "];
    // The font has no Cyrillic, but these are the same shapes.
    [..."АВЕІКМНОРСТХаеіорсух"].forEach((char, i) => (face.glyphs[char] ??= face.glyphs["ABEIKMHOPCTXaeiopcyx"[i]]));
    this.uniforms = {
      ...lightUniforms(),
      uVeil: { value: new Texture() }, uVeilRange: { value: new Vector4(-60, 60, -60, 30) },
      uColor: { value: new Color("#fff4ea") }, uShade: { value: new Color("#c9b4d6") },
      /** Between these heights it fades into whatever it stands in. */
      uFeet: { value: { x: -17, y: -4 } }, uAir: { value: 0.03 }, uNeon: { value: 0 }, uLit: { value: 1 },
    };
    this.material = new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, transparent: true, uniforms: this.uniforms });
  }

  /** The same stuff in another colour, for letters that are close enough to touch and have nothing in front of them. */
  dye(colour: string, shade: string) {
    return new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment,
      uniforms: { ...lightUniforms(), uVeil: { value: new Texture() }, uVeilRange: { value: new Vector4(-60, 60, -60, -59) }, uColor: { value: new Color(colour) }, uShade: { value: new Color(shade) }, uFeet: { value: { x: -99, y: -98 } }, uAir: { value: 0.02 }, uNeon: { value: 0 }, uLit: { value: 1 } },
    });
  }

  private glyph(char: string) {
    if (this.shapes.has(char)) return this.shapes.get(char)!;
    const entry = this.face.glyphs[char];
    let geometry: ExtrudeGeometry | null = null;
    if (entry?.[1]) {
      const path = new ShapePath();
      const tokens = entry[1].match(/[MLQCZ]|-?[\d.]+/g) ?? [];
      let i = 0;
      const num = () => Number(tokens[i++]);
      while (i < tokens.length) {
        const op = tokens[i++];
        if (op === "M") path.moveTo(num(), num());
        else if (op === "L") path.lineTo(num(), num());
        else if (op === "Q") path.quadraticCurveTo(num(), num(), num(), num());
        else if (op === "C") path.bezierCurveTo(num(), num(), num(), num(), num(), num());
      }
      geometry = new ExtrudeGeometry(path.toShapes(), {
        depth: this.depth, bevelEnabled: true, bevelThickness: this.bevel, bevelSize: this.bevel * 0.62, bevelOffset: -this.bevel * 0.5, bevelSegments: 5, curveSegments: 7,
      });
      geometry.translate(0, 0, -this.depth / 2);
    }
    this.shapes.set(char, geometry);
    return geometry;
  }

  /** Breaks a line into rows that suit a space of this shape. */
  private wrap(text: string, aspect: number, most: number): string[] {
    const forced = text.split("\n");
    if (forced.length > 1) return forced.slice(0, most);
    if (text.includes("\u00a0")) return [text];
    const words = text.split(/\s+/).filter(Boolean);
    let best = [text];
    let score = -1;
    for (let rows = 1; rows <= Math.min(most, words.length); rows++) {
      const goal = text.length / rows;
      const lines: string[] = [];
      let line = "";
      for (const word of words) {
        if (line && (line + " " + word).length > goal * 1.18 && lines.length < rows - 1) {
          lines.push(line);
          line = word;
        } else line = line ? `${line} ${word}` : word;
      }
      lines.push(line);
      const wide = Math.max(...lines.map((l) => this.measure(l)));
      const tall = lines.length * 1.12 * this.face.cap;
      const size = Math.min(aspect / wide, 1 / tall);
      if (size > score * 1.04) {
        score = size;
        best = lines;
      }
    }
    return best;
  }

  private measure(line: string) {
    let width = 0;
    for (const char of line) width += (this.face.glyphs[char] ?? this.face.glyphs["?"])[0];
    return width;
  }

  /** Writes something in a box this wide and tall, standing on y = 0. */
  write(text: string, width: number, height: number, most: number, now: number, quick = false) {
    text = [...text].map((c) => (c === "\n" || this.face.glyphs[c] ? c : c.normalize("NFD")[0] in this.face.glyphs ? c.normalize("NFD")[0] : "?")).join("");
    if (text === this.text && !quick) return;
    this.text = text;
    for (const row of this.rows) this.leaving.push({ ...row, at: now });
    this.rows = [];
    this.since = quick ? now - 99 : now;
    const lines = this.wrap(text, width / height, most);
    const widest = Math.max(...lines.map((l) => this.measure(l)));
    const step = this.face.cap * 1.2;
    const scale = Math.min(width / widest, height / (step * (lines.length - 1) + this.face.cap));
    this.tall = scale * this.face.cap;
    this.high = scale * (step * (lines.length - 1) + this.face.cap);
    lines.forEach((line, r) => {
      let x = -this.measure(line) / 2;
      const y = (lines.length - 1 - r) * step;
      for (const char of line) {
        const known = this.face.glyphs[char] ?? this.face.glyphs["?"];
        const geometry = this.glyph(this.face.glyphs[char] ? char : "?");
        if (geometry) {
          const mesh = new Mesh(geometry, this.material);
          mesh.scale.setScalar(scale);
          const home = new Vector3(x * scale, y * scale, 0);
          mesh.position.copy(home);
          if (!quick && !this.neon) mesh.position.y -= this.drop;
          mesh.frustumCulled = false;
          mesh.renderOrder = -50;
          this.group.add(mesh);
          mesh.onBeforeRender = () => {
            const { uLit } = this.uniforms;
            uLit.value = mesh.userData.lit ?? 1;
            this.material.uniformsNeedUpdate = true;
          };
          this.rows.push({ mesh, home, delay: (this.rows.length % 24) * 0.028 + r * 0.05 });
        }
        x += known[0];
      }
    });
    return lines.length;
  }

  /** A word as loose letters, one unit high, each with its middle where it can be turned. */
  spell(text: string, material: ShaderMaterial): { pieces: Piece[]; width: number } {
    const scale = 1 / this.face.cap, width = this.measure(text), pieces: Piece[] = [];
    let x = -width / 2;
    for (const char of text) {
      const [advance] = this.face.glyphs[char] ?? this.face.glyphs["?"], geometry = this.glyph(char);
      if (geometry) {
        const mesh = new Mesh(geometry, material), holder = new Group();
        mesh.scale.setScalar(scale);
        mesh.position.set((-advance / 2) * scale, -0.5, 0);
        mesh.frustumCulled = false;
        holder.add(mesh);
        pieces.push({ holder, x: (x + advance / 2) * scale });
      }
      x += advance;
    }
    return { pieces, width: width * scale };
  }

  get showing() {
    return this.text;
  }

  clear(now: number) {
    if (!this.text) return;
    this.text = "";
    for (const row of this.rows) this.leaving.push({ ...row, at: now });
    this.rows = [];
  }

  update(now: number, still = false) {
    this.uniforms.uNeon.value = this.neon ? 1 : 0;
    if (this.neon) return this.flicker(now, still);
    for (const { mesh, home, delay } of this.rows) {
      const t = still ? 1 : clamp((now - this.since - 0.16 - delay) / 1.15, 0, 1);
      // Up out of the cloud, a little too far, and back.
      const e = 1 - Math.pow(1 - t, 3) * Math.cos(t * 5.2);
      mesh.position.y = home.y - (1 - e) * this.drop;
      mesh.position.x = home.x + (this.shake ? Math.sin(now * 61 + home.x * 3) * this.shake : 0);
      mesh.visible = t > 0;
    }
    this.leaving = this.leaving.filter(({ mesh, home, delay, at }) => {
      const t = still ? 1 : clamp((now - at - delay * 0.35) / 0.5, 0, 1);
      mesh.position.y = lerp(home.y, home.y - this.drop, t * t);
      if (t < 1) return true;
      this.group.remove(mesh);
      return false;
    });
  }

  /** Old signs do not come on all at once, and one letter is always about to go. */
  private flicker(now: number, still: boolean) {
    this.leaving.forEach(({ mesh }) => this.group.remove(mesh));
    this.leaving = [];
    this.rows.forEach(({ mesh, home }, i) => {
      // Each line of output only has one beat. Give it time to be read fully lit.
      const t = now - this.since - ((i * 7919) % 13) * 0.012;
      const buzz = Math.sin(now * 97 + i * 31) * Math.sin(now * 41 + i * 7);
      let lit = still || t > 0.18 ? 1 : t < 0 ? 0 : buzz > 0.1 - t * 4.5 ? 1 : 0.08;
      if (!still && i === this.rows.length - 2 && Math.sin(now * 0.9) > 0.86 && buzz > 0.05) lit = 0.35;
      if (this.shake) lit *= buzz > 0 ? 1 : 0.45;
      mesh.userData.lit = lit;
      mesh.position.copy(home);
      mesh.visible = true;
    });
  }
}
