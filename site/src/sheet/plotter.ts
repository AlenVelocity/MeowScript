// Draws the lines. There is no geometry: every pixel walks the lines that could cover it, from the
// nearest one to the furthest, and stops at the first that passes in front. Where a line sits says
// what is under the sheet. How thick it is says what is written on it.

import type { Cloth } from "./cloth";

const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 colour;

uniform sampler2D field;
uniform sampler2D marks;
uniform vec2 size;
uniform vec2 grid;
uniform vec2 origin;
uniform vec2 lines;
uniform float width, density, pitch, cell, lean, top, peak, hem, hair;
uniform vec3 ink, paper, under;

vec4 sheetAt(vec2 p) {
  return texture(field, ((p - origin) / cell + 0.5) / grid);
}

vec3 markAt(vec2 p) {
  return texture(marks, vec2(p.x / width, (p.y / pitch - lines.x + 0.5) / lines.y)).rgb;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / density;
  p.y += top;
  // The alpha channel says whether anything nearer reaches this far up the page. Most pixels are
  // on flat sheet, where only the lines on either side matter.
  float reach = sheetAt(p).a > -pitch ? peak * lean : 0.0;
  float line = ceil((p.y + reach) / pitch) + (reach > 0.0 ? 1.0 : 0.0);
  int count = int(ceil(reach / pitch)) + (reach > 0.0 ? 4 : 2);
  float soft = 0.5 / density + 0.1;
  float covered = 0.0;
  // Where on the sheet this pixel is, once the lines have been moved.
  float on = p.y;

  for (int i = 0; i < count; i++, line -= 1.0) {
    float y = line * pitch;
    if (y > hem) continue;
    vec4 s = sheetAt(vec2(p.x, y));
    float below = p.y - (y - lean * s.r);
    if (below >= 0.0 && on == p.y) on = y + min(below, pitch);
    vec3 mark = markAt(vec2(p.x, y));
    // Lit from the upper left, so the sides that face away get heavier lines.
    float shade = clamp(s.g * 0.8 + s.b * 0.65, -0.3, 1.5);
    float weight = hair + max(shade, -0.12) * pitch * 0.19 + mark.r * pitch * 0.36;
    weight = min(weight, pitch * 0.47) * (1.0 - mark.g);
    // Never drawn thinner than it can be seen. A line that ought to be is fainter instead.
    float half_ = max(weight, 0.3) * sqrt(1.0 + lean * lean * s.g * s.g);
    float tone = smoothstep(0.0, 0.2, weight) * clamp(0.3 + weight * 0.9, 0.0, 1.0);
    covered = max(covered, tone * (1.0 - smoothstep(half_ - soft, half_ + soft, abs(below))));
    if (below > half_ + soft) break;
  }
  vec3 sheet = mix(paper, ink, covered);
  float torn = markAt(vec2(p.x, on)).b;
  float edge = clamp(fwidth(torn), 0.01, 0.4);
  // The torn edge has a thickness, or the colour would be lost against the paper between two letters.
  sheet = mix(sheet, ink, smoothstep(0.4, 0.44, torn) * 0.85);
  colour = vec4(mix(sheet, under, smoothstep(0.5 - edge, 0.5 + edge, torn)), 1.0);
}`;

export type Rgb = [number, number, number];

export interface Frame {
  /** Page y of the top of the canvas. */
  top: number;
  /** First line in the marks texture, and how many there are. */
  firstLine: number;
  lineCount: number;
  /** Page y past which there is no sheet. */
  hem: number;
}

export class Plotter {
  private readonly gl: WebGL2RenderingContext;
  private readonly uniforms: Record<string, WebGLUniformLocation | null> = {};
  private readonly field: WebGLTexture;
  private readonly marks: WebGLTexture;
  private marksSize = [0, 0];
  private fieldSize = [0, 0];

  static create(canvas: HTMLCanvasElement): Plotter | null {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) return null;
    try {
      return new Plotter(gl);
    } catch {
      return null;
    }
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("no shader");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, "corner");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? "the shader did not link");
    }
    gl.useProgram(program);
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(program, i)!.name;
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.field = this.texture(0, gl.LINEAR);
    this.marks = this.texture(1, gl.LINEAR);
    gl.uniform1i(this.uniforms.field, 0);
    gl.uniform1i(this.uniforms.marks, 1);
  }

  private texture(unit: number, filter: number): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /** The widest thing it can hold. */
  get limit(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  settings(values: { pitch: number; lean: number; hair: number; width: number; density: number; ink: Rgb; paper: Rgb; under: Rgb }): void {
    const { gl, uniforms } = this;
    gl.uniform1f(uniforms.pitch, values.pitch);
    gl.uniform1f(uniforms.lean, values.lean);
    gl.uniform1f(uniforms.hair, values.hair);
    gl.uniform1f(uniforms.width, values.width);
    gl.uniform1f(uniforms.density, values.density);
    gl.uniform3f(uniforms.ink, ...values.ink);
    gl.uniform3f(uniforms.paper, ...values.paper);
    gl.uniform3f(uniforms.under, ...values.under);
  }

  /** One row of texels per line on the sheet. See marks.ts for the channels. */
  setMarks(data: Uint8Array, columns: number, rows: number, from = 0, to = rows): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE1);
    if (this.marksSize[0] !== columns || this.marksSize[1] !== rows) {
      this.marksSize = [columns, rows];
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, columns, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    } else if (to > from) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, columns, to - from, gl.RGBA, gl.UNSIGNED_BYTE, data, from * columns * 4);
    }
  }

  draw(cloth: Cloth, frame: Frame): void {
    const { gl, uniforms } = this;
    gl.activeTexture(gl.TEXTURE0);
    if (this.fieldSize[0] === cloth.cols && this.fieldSize[1] === cloth.rows) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cloth.cols, cloth.rows, gl.RGBA, gl.FLOAT, cloth.field);
    } else {
      this.fieldSize = [cloth.cols, cloth.rows];
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, cloth.cols, cloth.rows, 0, gl.RGBA, gl.FLOAT, cloth.field);
    }
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(uniforms.size, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(uniforms.grid, cloth.cols, cloth.rows);
    gl.uniform2f(uniforms.origin, cloth.left, cloth.top);
    gl.uniform2f(uniforms.lines, frame.firstLine, frame.lineCount);
    gl.uniform1f(uniforms.cell, cloth.cell);
    gl.uniform1f(uniforms.top, frame.top);
    gl.uniform1f(uniforms.peak, cloth.peak);
    gl.uniform1f(uniforms.hem, frame.hem);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteTexture(this.field);
    gl.deleteTexture(this.marks);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
