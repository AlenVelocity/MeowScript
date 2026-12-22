// The cat's fur, drawn by the GPU on demand.
//
// Each patch of fur starts as a flat picture (the "coat": ginger, stripes, lettering) painted with
// the 2D canvas, plus a coarse grid of directions (the "lie" of the fur). The shader walks
// backwards along the lie from every pixel, finds the hair that covers it, and takes its colour
// from where that hair is rooted. That is why every edge in a coat comes out hairy, including
// letters and the outline of the cat.
//
// Nothing animates by itself: a patch is drawn once, and stroking it redraws only the area under
// the pointer. All patches share one WebGL context, because browsers limit how many a page may have.
// Without WebGL 2 the flat coat is shown as it is.

import { boxIn } from "./box";

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 uv;
void main() {
  uv = vec2(corner.x, 1.0 - corner.y);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D coat;
uniform sampler2D lie;
uniform sampler2D noise;
uniform vec2 size;
uniform vec2 origin;
uniform float hairLength;
uniform float hairWidth;
uniform float gloss;
uniform float curl;
uniform float pixel;

const int STEPS = 22;

vec4 furAt(vec2 p) {
  vec2 at = p / size;
  vec2 dir = texture(lie, at).xy * 2.0 - 1.0;
  float strength = clamp(length(dir), 0.0, 1.0);
  dir = strength > 0.02 ? normalize(dir) : vec2(0.0, 1.0);

  // Tufts: neighbouring hairs lean together.
  vec2 page = p + origin;
  float lean = texture(noise, page / 17000.0).b + 0.7 * texture(noise, page / 6100.0).a - 0.85;
  float angle = lean * curl * strength;
  dir = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * dir;

  float stride = hairLength * (0.07 + 0.93 * strength) / float(STEPS);
  float best = -1.0;
  float along = 0.0;
  vec4 root = vec4(0.0);
  float tint = 0.5;

  for (int i = 0; i < STEPS; i++) {
    vec2 q = p - dir * float(i) * stride;
    vec4 seed = texture(noise, (q + origin) / (256.0 * hairWidth));
    float t = float(i) / float(STEPS);
    // A hair is wide at its root and thins out towards the tip.
    float cover = seed.r - 0.32 - 0.6 * t * t;
    if (cover > 0.0) {
      vec4 c = texture(coat, q / size);
      // Hairs rooted further up lie on top of the ones below them.
      float height = 0.3 + seed.g * 0.8 + t * 0.5;
      if (c.a > 0.45 && height > best) {
        best = height;
        along = t;
        root = c;
        tint = seed.g;
      }
    }
  }

  vec4 under = texture(coat, at);
  float light = 1.0 + gloss * dot(dir, normalize(vec2(-0.12, 1.0)));
  if (best < 0.0) {
    if (under.a < 0.5) return vec4(0.0);
    return vec4(under.rgb / under.a * 0.62 * light, 1.0);
  }
  vec3 hair = root.rgb / max(root.a, 0.001);
  hair *= (mix(0.76, 1.1, along) + (tint - 0.5) * 0.36) * light;
  // Sun-bleached tips.
  hair += vec3(0.11, 0.08, 0.04) * smoothstep(0.4, 0.9, along) * tint;
  float edge = under.a > 0.5 ? 1.0 : smoothstep(0.0, 0.12, 1.0 - along);
  return vec4(clamp(hair, 0.0, 1.0) * edge, edge);
}

void main() {
  // Two samples a pixel, because hair is thinner than one.
  vec2 p = uv * size;
  color = 0.5 * (furAt(p + vec2(0.25, 0.12) * pixel) + furAt(p - vec2(0.25, 0.12) * pixel));
}`;

export interface Coat {
  /** Paints the flat picture, in the host's CSS pixels. Transparent means no fur there. */
  paint(ctx: CanvasRenderingContext2D, width: number, height: number, host: HTMLElement): void;
  /** Which way the hair points at a spot, as a vector. Shorter vectors give shorter hair. */
  lie(x: number, y: number, width: number, height: number): [number, number];
  hairLength?: number;
  hairWidth?: number;
  /** How far tufts stray from the lie, in radians or so. */
  curl?: number;
}

interface Renderer {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

const CELL = 14;
let shared: Renderer | null | undefined;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) ?? "shader failed to compile");
  }
  return shader;
}

// A fixed sequence, so the cat has the same coat on every visit.
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRenderer(): Renderer | null {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) return null;
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    const rand = random(9);
    const pixels = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = Math.floor(rand() * 256);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const uniforms: Renderer["uniforms"] = {};
    for (const name of ["coat", "lie", "noise", "size", "origin", "hairLength", "hairWidth", "gloss", "curl", "pixel"]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    gl.uniform1i(uniforms.coat, 0);
    gl.uniform1i(uniforms.lie, 1);
    gl.uniform1i(uniforms.noise, 2);
    gl.disable(gl.BLEND);
    canvas.addEventListener("webglcontextlost", () => {
      // Phones take contexts away from pages in the background. What is on screen stays, and the
      // next patch to draw gets a new one, unless this keeps happening.
      losses++;
      shared = losses < 4 ? undefined : null;
    });
    return { gl, canvas, program, uniforms };
  } catch {
    return null;
  }
}

let losses = 0;

function renderer(): Renderer | null {
  if (shared === undefined) shared = createRenderer();
  return shared;
}

function texture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture()!;
  // Not on the noise's unit, which has to stay bound.
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

export class FurPatch {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private scale = 1;
  private origin: [number, number] = [0, 0];
  private cols = 0;
  private rows = 0;
  private grid = new Float32Array(0);
  private bytes = new Uint8Array(0);
  /** The context the two textures belong to. */
  private gl: WebGL2RenderingContext | null = null;
  private coatTexture: WebGLTexture | null = null;
  private lieTexture: WebGLTexture | null = null;
  private dirty: [number, number, number, number] | null = null;
  private frame = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: HTMLElement,
    private readonly coat: Coat,
  ) {
    this.ctx = canvas.getContext("2d")!;
  }

  /** Repaints the coat for the current size of the host. */
  layout(): boolean {
    const width = this.canvas.offsetWidth;
    const height = this.canvas.offsetHeight;
    if (width === 0 || height === 0) return false;
    this.width = width;
    this.height = height;
    const narrow = window.innerWidth < 700;
    const wanted = Math.min(window.devicePixelRatio || 1, narrow ? 1.5 : 1.6);
    // Keeps a very tall patch within what a phone's GPU accepts.
    this.scale = Math.min(wanted, 4000 / height, 4000 / width);
    this.canvas.width = Math.round(width * this.scale);
    this.canvas.height = Math.round(height * this.scale);

    const box = this.canvas.getBoundingClientRect();
    // Hairs are seeded in page coordinates, so they run on across the seam between two patches.
    this.origin = [box.left + window.scrollX, box.top + window.scrollY];

    const flat = document.createElement("canvas");
    flat.width = Math.round(width);
    flat.height = Math.round(height);
    const paint = flat.getContext("2d")!;
    // Coats are painted in the host's coordinates; the canvas may reach past its edges.
    const dx = this.canvas.offsetLeft;
    const dy = this.canvas.offsetTop;
    paint.translate(-dx, -dy);
    this.coat.paint(paint, this.host.clientWidth, this.host.clientHeight, this.host);

    const r = renderer();
    if (!r) {
      this.ctx.drawImage(flat, 0, 0, this.canvas.width, this.canvas.height);
      return true;
    }
    const { gl } = r;

    this.cols = Math.ceil(width / CELL) + 1;
    this.rows = Math.ceil(height / CELL) + 1;
    this.grid = new Float32Array(this.cols * this.rows * 2);
    this.bytes = new Uint8Array(this.cols * this.rows * 4);
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const [lx, ly] = this.coat.lie(
          (col / (this.cols - 1)) * width + dx,
          (row / (this.rows - 1)) * height + dy,
          this.host.clientWidth,
          this.host.clientHeight,
        );
        const at = (row * this.cols + col) * 2;
        this.grid[at] = lx;
        this.grid[at + 1] = ly;
      }
    }

    this.trim();

    if (this.gl !== gl) {
      this.gl = gl;
      this.coatTexture = texture(gl);
      this.lieTexture = texture(gl);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.coatTexture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, flat);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.draw(0, 0, width, height);
    return true;
  }

  /** Cuts the fur short and straight around lettering, so it can be read. */
  private trim(): void {
    this.host.querySelectorAll<HTMLElement>("[data-fur-word]").forEach((el) => {
      const word = boxIn(this.host, el);
      // Descenders hang out of the line box.
      const box = { ...word, height: word.height * 1.16 };
      const x = box.left - this.canvas.offsetLeft;
      const y = box.top - this.canvas.offsetTop;
      // Any hair that could reach a letter from outside has to be cut as well.
      const pad = Math.max(Math.min(44, box.height * 0.42), this.coat.hairLength ?? 30);
      // Small lettering needs a closer cut.
      const cut = Math.min(0.14, 0.03 + box.height / 900) * (30 / (this.coat.hairLength ?? 30));
      for (let row = 0; row < this.rows; row++) {
        const cy = (row / (this.rows - 1)) * this.height;
        if (cy < y - pad || cy > y + box.height + pad) continue;
        for (let col = 0; col < this.cols; col++) {
          const cx = (col / (this.cols - 1)) * this.width;
          if (cx < x - pad || cx > x + box.width + pad) continue;
          // The cut grows out over the padding, in an oval rather than a box.
          const out = Math.hypot(Math.max(0, x - cx, cx - x - box.width), Math.max(0, y - cy, cy - y - box.height));
          const grown = Math.min(1, out / pad);
          const at = (row * this.cols + col) * 2;
          const len = Math.hypot(this.grid[at], this.grid[at + 1]) || 1;
          const wanted = cut + (1 - cut) * grown * grown;
          if (len <= wanted) continue;
          this.grid[at] = (this.grid[at] / len) * wanted * (0.4 + 0.6 * grown);
          this.grid[at + 1] = (this.grid[at + 1] / len) * wanted;
        }
      }
    });
  }

  /** Strokes the fur at a spot, in the canvas's CSS pixels. */
  stroke(x: number, y: number, dx: number, dy: number, radius = 58): void {
    const r = renderer();
    if (this.cols === 0 || !r) return;
    if (r.gl !== this.gl) this.layout();
    const speed = Math.hypot(dx, dy);
    if (speed < 0.5) return;
    const push = Math.min(1, speed / 14);
    const ux = dx / speed;
    const uy = dy / speed;
    const cx = (x / this.width) * (this.cols - 1);
    const cy = (y / this.height) * (this.rows - 1);
    const reach = radius / CELL;
    for (let row = Math.max(0, Math.floor(cy - reach)); row <= Math.min(this.rows - 1, Math.ceil(cy + reach)); row++) {
      for (let col = Math.max(0, Math.floor(cx - reach)); col <= Math.min(this.cols - 1, Math.ceil(cx + reach)); col++) {
        const far = Math.hypot(col - cx, row - cy) / reach;
        if (far >= 1) continue;
        const weight = push * 0.55 * (1 - far * far);
        const at = (row * this.cols + col) * 2;
        this.grid[at] += (ux - this.grid[at]) * weight;
        this.grid[at + 1] += (uy - this.grid[at + 1]) * weight;
      }
    }
    const pad = radius + (this.coat.hairLength ?? 30) + CELL;
    this.invalidate(x - pad, y - pad, x + pad, y + pad);
  }

  private invalidate(x0: number, y0: number, x1: number, y1: number): void {
    const d = this.dirty;
    this.dirty = d ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)] : [x0, y0, x1, y1];
    if (this.frame === 0) {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        const area = this.dirty;
        this.dirty = null;
        if (area) this.draw(area[0], area[1], area[2], area[3]);
      });
    }
  }

  private draw(x0: number, y0: number, x1: number, y1: number): void {
    const r = renderer();
    if (!r || r.gl !== this.gl) return;
    const { gl, canvas, uniforms } = r;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (canvas.width < w || canvas.height < h) {
      canvas.width = Math.max(canvas.width, w);
      canvas.height = Math.max(canvas.height, h);
    }
    const left = Math.max(0, Math.floor(x0 * this.scale));
    const top = Math.max(0, Math.floor(y0 * this.scale));
    const right = Math.min(w, Math.ceil(x1 * this.scale));
    const bottom = Math.min(h, Math.ceil(y1 * this.scale));
    if (right <= left || bottom <= top) return;

    for (let i = 0; i < this.cols * this.rows; i++) {
      this.bytes[i * 4] = (this.grid[i * 2] * 0.5 + 0.5) * 255;
      this.bytes[i * 4 + 1] = (this.grid[i * 2 + 1] * 0.5 + 0.5) * 255;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lieTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.cols, this.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.bytes);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.coatTexture);

    gl.uniform2f(uniforms.size, this.width, this.height);
    gl.uniform2f(uniforms.origin, this.origin[0] % 4096, this.origin[1] % 65536);
    gl.uniform1f(uniforms.hairLength, this.coat.hairLength ?? 30);
    gl.uniform1f(uniforms.hairWidth, this.coat.hairWidth ?? 1.5);
    gl.uniform1f(uniforms.gloss, 0.12);
    gl.uniform1f(uniforms.curl, this.coat.curl ?? 0.85);
    gl.uniform1f(uniforms.pixel, 1 / this.scale);

    // The patch sits in the top left corner of the shared canvas; GL counts rows from the bottom.
    const base = canvas.height - h;
    gl.viewport(0, base, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(left, base + (h - bottom), right - left, bottom - top);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    this.ctx.clearRect(left, top, right - left, bottom - top);
    this.ctx.drawImage(canvas, left, top, right - left, bottom - top, left, top, right - left, bottom - top);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.gl?.deleteTexture(this.coatTexture);
    this.gl?.deleteTexture(this.lieTexture);
    this.gl = this.coatTexture = this.lieTexture = null;
  }
}
