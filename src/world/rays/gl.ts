/** Мелкие помощники WebGL2 для трассировки (world/rays/RayTracer.ts). */

/** Программа: компилируется в фоне (KHR_parallel_shader_compile), адреса uniform — по требованию, один раз. */
export class Program {
  private readonly at = new Map<string, WebGLUniformLocation | null>();
  readonly handle: WebGLProgram;
  private readonly shaders: WebGLShader[];

  constructor(private readonly gl: WebGL2RenderingContext, readonly name: string, vs: string, fs: string) {
    const make = (type: number, text: string): WebGLShader => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, text);
      gl.compileShader(s);
      return s;
    };
    this.handle = gl.createProgram()!;
    this.shaders = [make(gl.VERTEX_SHADER, vs), make(gl.FRAGMENT_SHADER, fs)];
    for (const s of this.shaders) gl.attachShader(this.handle, s);
    gl.linkProgram(this.handle);
  }

  /** Собралась ли (без ожидания, если браузер умеет сказать). */
  done(status: number | null): boolean {
    return status === null || !!this.gl.getProgramParameter(this.handle, status);
  }

  /** Ошибка сборки или null. */
  error(): string | null {
    const gl = this.gl;
    if (gl.getProgramParameter(this.handle, gl.LINK_STATUS)) return null;
    return `${this.name}: ${this.shaders.map((s) => gl.getShaderInfoLog(s) ?? '').join(' ')} ${gl.getProgramInfoLog(this.handle) ?? ''}`;
  }

  use(): void {
    this.gl.useProgram(this.handle);
  }

  loc(name: string): WebGLUniformLocation | null {
    let l = this.at.get(name);
    if (l === undefined) this.at.set(name, (l = this.gl.getUniformLocation(this.handle, name)));
    return l;
  }

  f(name: string, ...v: number[]): void {
    const l = this.loc(name);
    if (!l) return;
    const gl = this.gl;
    if (v.length === 1) gl.uniform1f(l, v[0]);
    else if (v.length === 2) gl.uniform2f(l, v[0], v[1]);
    else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]);
    else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
  }

  i(name: string, x: number, y?: number): void {
    const l = this.loc(name);
    if (!l) return;
    if (y === undefined) this.gl.uniform1i(l, x);
    else this.gl.uniform2i(l, x, y);
  }

  /** Текстура t в гнездо unit под именем name. */
  tex(name: string, unit: number, t: WebGLTexture): void {
    const l = this.loc(name);
    if (!l) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(l, unit);
  }
}

/** Пустая текстура: сглаживание, повтор. */
export function texture(gl: WebGL2RenderingContext, linear: boolean, repeat = false): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  const m = linear ? gl.LINEAR : gl.NEAREST;
  const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, m);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, m);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
  return t;
}

/** Холст видеокарты из n слоёв (половинная точность). Память — с запасом до 64 px: плавный масштаб не пересоздаёт его каждый кадр. */
export class Target {
  readonly tex: WebGLTexture[];
  private readonly fb: WebGLFramebuffer;
  /** Размер памяти и занятая часть. */
  cw = 0;
  ch = 0;
  w = 0;
  h = 0;

  constructor(private readonly gl: WebGL2RenderingContext, layers: number, linear: boolean, private readonly exact = false) {
    this.tex = Array.from({ length: layers }, () => texture(gl, linear));
    this.fb = gl.createFramebuffer()!;
  }

  size(w: number, h: number): void {
    this.w = w;
    this.h = h;
    const cw = this.exact ? w : Math.ceil(w / 64) * 64;
    const ch = this.exact ? h : Math.ceil(h / 64) * 64;
    if (cw === this.cw && ch === this.ch) return;
    this.cw = cw;
    this.ch = ch;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    this.tex.forEach((t, i) => {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, cw, ch, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
    });
    gl.drawBuffers(this.tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  }

  bind(clear = false): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.viewport(0, 0, this.w, this.h);
    if (!clear) return;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
}
