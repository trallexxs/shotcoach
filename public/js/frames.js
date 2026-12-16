/**
 * FrameGrabber — turns the live <video> into small JPEG snapshots.
 *
 * - Uses the whole camera frame — upright or sideways, as the phone is held —
 *   which is exactly what gets recorded.
 * - Scales it to 512 px on the short side and encodes it as JPEG.
 * - Also makes a tiny grayscale thumbnail used to tell whether the picture
 *   actually changed since the last snapshot (so we can skip sending it).
 */

const SHORT_SIDE = 512;
const MAX_LONG_SIDE = 960;
const THUMB_W = 24;
const THUMB_H = 42;
const JPEG_QUALITY = 0.7;

export class FrameGrabber {
  constructor(video) {
    this.video = video;
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d");

    this.thumb = document.createElement("canvas");
    this.thumb.width = THUMB_W;
    this.thumb.height = THUMB_H;
    this.thumbCtx = this.thumb.getContext("2d", { willReadFrequently: true });
  }

  /** The whole frame, or null if no frame yet. */
  cropRect() {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (!vw || !vh) return null;
    return { sx: 0, sy: 0, sw: vw, sh: vh };
  }

  /** Output size for a frame: short side 512 px, long side at most 960 px. */
  static outSize(sw, sh) {
    const scale = Math.min(SHORT_SIDE / Math.min(sw, sh), MAX_LONG_SIDE / Math.max(sw, sh));
    return { w: Math.round(sw * scale), h: Math.round(sh * scale) };
  }

  /** True when the camera picture is sideways (phone held horizontally). */
  get landscape() {
    return this.video.videoWidth > this.video.videoHeight;
  }

  /**
   * Captures the current frame.
   * @param {{ mirror?: boolean }} options  mirror=true for the selfie camera,
   *        so the AI sees the same mirrored picture the user sees.
   * @returns {{ gray: Uint8Array, toJpegBase64: () => string } | null}
   */
  grab({ mirror = false } = {}) {
    const rect = this.cropRect();
    if (!rect || this.video.readyState < 2) return null;

    const { w: OUT_WIDTH, h: OUT_HEIGHT } = FrameGrabber.outSize(rect.sw, rect.sh);
    if (this.canvas.width !== OUT_WIDTH || this.canvas.height !== OUT_HEIGHT) {
      this.canvas.width = OUT_WIDTH;
      this.canvas.height = OUT_HEIGHT;
    }
    const { ctx } = this;
    ctx.save();
    if (mirror) {
      ctx.translate(OUT_WIDTH, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this.video, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, OUT_WIDTH, OUT_HEIGHT);
    ctx.restore();

    // Tiny grayscale copy for change detection (always the same size).
    this.thumbCtx.drawImage(this.canvas, 0, 0, THUMB_W, THUMB_H);
    const pixels = this.thumbCtx.getImageData(0, 0, THUMB_W, THUMB_H).data;
    const gray = new Uint8Array(THUMB_W * THUMB_H);
    for (let i = 0; i < gray.length; i++) {
      const p = i * 4;
      gray[i] = (pixels[p] * 299 + pixels[p + 1] * 587 + pixels[p + 2] * 114) / 1000;
    }

    const canvas = this.canvas;
    return {
      gray,
      // Encode lazily: skipped frames never pay for JPEG compression.
      toJpegBase64: () => canvas.toDataURL("image/jpeg", JPEG_QUALITY).split(",")[1],
    };
  }

  /**
   * Small JPEG (data URL) of the current frame, used as a thumbnail in
   * "My photos & videos". Not mirrored, to match the recorded file.
   */
  thumbnail(source = this.video) {
    const rect = this.cropRect();
    if (!rect || this.video.readyState < 2) return "";
    const sw = source.videoWidth || source.width;
    const sh = source.videoHeight || source.height;
    const scale = 320 / Math.max(sw, sh);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    try {
      return canvas.toDataURL("image/jpeg", 0.72);
    } catch {
      return "";
    }
  }

  /**
   * Average per-pixel brightness difference (0–255) between two thumbnails.
   * Sensor noise is ~1–3; a small nudge is ~4–8; re-aiming the phone is 12+.
   */
  static difference(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
  }
}
