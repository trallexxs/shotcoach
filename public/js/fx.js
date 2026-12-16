/**
 * CameraFX — the "Night" and "Cinematic" looks.
 *
 * Browsers can't reach the phone's own night mode or cinematic mode, so we
 * build them ourselves: every camera frame is drawn through a small WebGL
 * shader onto a <canvas>. The canvas is what the user sees, and its stream
 * (canvas.captureStream) is what gets recorded — so the look is in the file.
 *
 *   Night:     light noise smoothing, lifted shadows, gentle brightening.
 *   Cinematic: soft film contrast curve, teal shadows / warm highlights,
 *              vignette. No black bars: the picture always fills the screen.
 *
 * Without any look the app uses the plain camera (fastest, full quality).
 */

const VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2((aPos.x + 1.0) * 0.5, 1.0 - (aPos.y + 1.0) * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uSize;
uniform float uNight;
uniform float uCine;

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec3 c = texture2D(uTex, vUv).rgb;

  if (uNight > 0.5) {
    vec2 px = 1.5 / uSize;
    vec3 n = texture2D(uTex, vUv + vec2(px.x, 0.0)).rgb + texture2D(uTex, vUv - vec2(px.x, 0.0)).rgb
           + texture2D(uTex, vUv + vec2(0.0, px.y)).rgb + texture2D(uTex, vUv - vec2(0.0, px.y)).rgb;
    c = c * 0.36 + n * 0.16;                 // soften sensor noise
    c = pow(max(c, 0.0), vec3(0.6));         // lift the shadows
    c = c * 1.06;
    c = mix(vec3(luma(c)), c, 0.82);         // night pictures look better a bit less saturated
  }

  if (uCine > 0.5) {
    vec3 s = c * c * (3.0 - 2.0 * c);        // S-curve
    c = mix(c, s, 0.55);
    float l = luma(c);
    c += mix(vec3(-0.015, 0.025, 0.055), vec3(0.055, 0.02, -0.035), smoothstep(0.15, 0.85, l));
    c = mix(vec3(l), c, 0.9);
    vec2 d = vUv - 0.5;
    c *= 1.0 - dot(d, d) * 0.85;            // vignette
  }

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const MAX_LONG_SIDE = 1920;

export class CameraFX {
  /** True when this browser can draw AND record a processed picture. */
  static get supported() {
    try {
      const canvas = document.createElement("canvas");
      return Boolean(canvas.getContext("webgl") && typeof canvas.captureStream === "function");
    } catch {
      return false;
    }
  }

  constructor(video, canvas) {
    this.video = video;
    this.canvas = canvas;
    this.gl = null;
    this.running = false;
    this.look = { night: false, cine: false };
    this.preview = false;
    this.handle = null;
    this.ok = false;
    this.stream = null;
    this.fps = 30;
  }

  get active() {
    return this.running && this.ok;
  }

  /** True when a look changes the picture (not just showing it, see preview). */
  get processing() {
    return this.active && (this.look.night || this.look.cine);
  }

  init() {
    if (this.gl) return this.ok;
    const gl = this.canvas.getContext("webgl", { preserveDrawingBuffer: true, antialias: false, alpha: false });
    if (!gl) return (this.ok = false);
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    try {
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const aPos = gl.getAttribLocation(program, "aPos");
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      this.uniforms = {
        size: gl.getUniformLocation(program, "uSize"),
        night: gl.getUniformLocation(program, "uNight"),
        cine: gl.getUniformLocation(program, "uCine"),
      };
      this.gl = gl;
      this.ok = true;
    } catch (error) {
      console.warn("[shotcoach] fx init", error);
      this.ok = false;
    }
    return this.ok;
  }

  /**
   * Turns the processed picture on/off. preview=true shows the plain camera
   * picture through this canvas too (iPhone Safari draws a live camera in a
   * <video> at the wrong size, or black after the camera settings change).
   * Returns false if it can't run here.
   */
  setLook({ night = false, cine = false, preview = false } = {}) {
    this.look = { night, cine };
    this.preview = preview;
    const wanted = night || cine || preview;
    if (!wanted) {
      this.stop();
      return true;
    }
    if (!this.init()) return false;
    if (!this.running) this.start();
    return true;
  }

  start() {
    this.running = true;
    this.canvas.hidden = false;
    this.draw();
  }

  stop() {
    this.running = false;
    this.canvas.hidden = true;
    if (this.handle != null) {
      if (this.video.cancelVideoFrameCallback && this.usingVfc) this.video.cancelVideoFrameCallback(this.handle);
      else cancelAnimationFrame(this.handle);
      this.handle = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  /** Draws one frame, then waits for the next camera frame. */
  draw = () => {
    if (!this.running) return;
    const { gl, video } = this;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (gl && vw && vh && video.readyState >= 2) {
      const scale = Math.min(1, MAX_LONG_SIDE / Math.max(vw, vh));
      const w = Math.round(vw * scale);
      const h = Math.round(vh * scale);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        // The phone was rotated (or the camera switched): new picture shape.
        this.canvas.width = w;
        this.canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      } catch {
        /* frame not ready */
      }
      gl.uniform2f(this.uniforms.size, w, h);
      gl.uniform1f(this.uniforms.night, this.look.night ? 1 : 0);
      gl.uniform1f(this.uniforms.cine, this.look.cine ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    this.usingVfc = typeof video.requestVideoFrameCallback === "function";
    this.handle = this.usingVfc ? video.requestVideoFrameCallback(this.draw) : requestAnimationFrame(this.draw);
  };

  /** Stops the recording stream (the live preview keeps running). */
  releaseCapture() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  /** A video track of the processed picture, for recording. */
  captureTrack(fps = 30) {
    if (!this.active) return null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = this.canvas.captureStream(fps);
    return this.stream.getVideoTracks()[0] || null;
  }
}
