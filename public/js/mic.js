/**
 * MicMeter — measures microphone loudness to warn about wind and noise.
 *
 * Nothing is recorded: the audio only flows into an AnalyserNode, which gives
 * us a loudness reading ~60 times a second.
 *
 * Usage:
 *   const mic = new MicMeter(({ level, noisy }) => ...);
 *   mic.prepare();          // inside a tap handler (iOS needs this)
 *   mic.attach(stream);     // once getUserMedia has returned an audio track
 *   mic.setSuppressed(true) // ignore our own voice while it speaks
 */

/** Sustained loudness above this (dBFS) counts as "too noisy". */
const NOISY_DB = -20;
/** How long it must stay loud before we warn (ms). */
const NOISY_AFTER_MS = 1500;
/** Quiet time needed before the warning disappears again (ms). */
const CALM_AFTER_MS = 1200;

export class MicMeter {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.ctx = null;
    this.analyser = null;
    this.source = null;
    this.running = false;
    this.suppressed = false;
    this.smoothedDb = -90;
    this.loudMs = 0;
    this.calmMs = 0;
    this.noisy = false;
    this.lastFrame = 0;
    this.lastEmit = 0;
  }

  /** Creates the AudioContext. Must run synchronously inside a user gesture. */
  prepare() {
    if (this.ctx) {
      this.ctx.resume?.();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      this.ctx.resume?.();
    } catch {
      this.ctx = null;
    }
  }

  /** Starts metering the first audio track of `stream`. Returns true on success. */
  attach(stream) {
    const track = stream?.getAudioTracks?.()[0];
    if (!track) return false;
    this.prepare();
    if (!this.ctx) return false;

    try {
      this.source = this.ctx.createMediaStreamSource(new MediaStream([track]));
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      // Not connected to the speakers — we only measure.
      this.source.connect(this.analyser);
      this.buffer = new Float32Array(this.analyser.fftSize);
      this.byteBuffer = new Uint8Array(this.analyser.fftSize);
      this.ctx.resume?.();
    } catch {
      return false;
    }

    this.running = true;
    this.lastFrame = performance.now();
    requestAnimationFrame(() => this._loop());
    return true;
  }

  /** While true (e.g. our own voice is speaking), loudness doesn't count as noise. */
  setSuppressed(value) {
    this.suppressed = value;
  }

  _readRms() {
    if (this.analyser.getFloatTimeDomainData) {
      this.analyser.getFloatTimeDomainData(this.buffer);
      let sum = 0;
      for (let i = 0; i < this.buffer.length; i++) sum += this.buffer[i] * this.buffer[i];
      return Math.sqrt(sum / this.buffer.length);
    }
    // Very old Safari fallback.
    this.analyser.getByteTimeDomainData(this.byteBuffer);
    let sum = 0;
    for (let i = 0; i < this.byteBuffer.length; i++) {
      const v = (this.byteBuffer[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / this.byteBuffer.length);
  }

  _loop() {
    if (!this.running) return;
    const now = performance.now();
    const dt = Math.min(100, now - this.lastFrame);
    this.lastFrame = now;

    const db = 20 * Math.log10(this._readRms() + 1e-8);
    // Fast attack, slower release, so gusts register but the meter doesn't flicker.
    const k = db > this.smoothedDb ? 0.35 : 0.08;
    this.smoothedDb += (db - this.smoothedDb) * k;

    if (!this.suppressed && this.smoothedDb > NOISY_DB) {
      this.loudMs += dt;
      this.calmMs = 0;
    } else {
      this.calmMs += dt;
      this.loudMs = Math.max(0, this.loudMs - dt * 0.5);
    }
    if (!this.noisy && this.loudMs > NOISY_AFTER_MS) this.noisy = true;
    if (this.noisy && this.calmMs > CALM_AFTER_MS) {
      this.noisy = false;
      this.loudMs = 0;
    }

    // Update the UI ~15 times a second — plenty for a level meter.
    if (now - this.lastEmit > 66) {
      this.lastEmit = now;
      const level = Math.max(0, Math.min(1, (this.smoothedDb + 60) / 60)); // -60 dB → 0, 0 dB → 1
      this.onUpdate?.({ level, noisy: this.noisy, db: this.smoothedDb });
    }

    requestAnimationFrame(() => this._loop());
  }

  stop() {
    this.running = false;
    this.noisy = false;
    this.loudMs = 0;
    try {
      this.source?.disconnect();
    } catch {
      /* ignore */
    }
    this.source = null;
    this.analyser = null;
    // Keep the AudioContext so the next session doesn't need a new gesture.
    this.ctx?.suspend?.();
  }
}
