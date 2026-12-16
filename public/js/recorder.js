/**
 * Recorder — records the live camera (and microphone) with MediaRecorder.
 *
 * - Prefers MP4 (H.264/AAC): iPhone Safari records MP4, and recent Chrome on
 *   Android does too. MP4 files open in every phone gallery. Falls back to WebM.
 * - Records in 1-second chunks, so a clip survives if recording is cut short
 *   (app switched, camera taken by another app).
 * - `start()` returns a promise that resolves once recording has stopped, for
 *   ANY reason (user tapped stop, time limit, camera lost). The app saves the
 *   clip in one place, whatever stopped it.
 */

const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

const VIDEO_BITS_PER_SECOND = 5_000_000; // ~37 MB per minute: sharp 1080p
const AUDIO_BITS_PER_SECOND = 128_000;

export class Recorder {
  static get supported() {
    return typeof window.MediaRecorder === "function";
  }

  /** Best container/codec this browser can record, or "" to let it choose. */
  static pickMimeType() {
    if (!Recorder.supported || typeof MediaRecorder.isTypeSupported !== "function") return "";
    return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type)) || "";
  }

  constructor() {
    this.media = null;
    this.finished = null;
    this.startedAt = 0;
  }

  get active() {
    return Boolean(this.media && this.media.state !== "inactive");
  }

  /** Milliseconds recorded so far. */
  get elapsedMs() {
    return this.active ? performance.now() - this.startedAt : 0;
  }

  /**
   * Starts recording `stream`.
   * @returns {Promise<{ blob: Blob, mimeType: string, durationMs: number }>}
   *          resolves when recording stops (for any reason).
   */
  start(stream, { videoBitsPerSecond = VIDEO_BITS_PER_SECOND } = {}) {
    if (this.active) throw new Error("Already recording");

    const mimeType = Recorder.pickMimeType();
    const options = { videoBitsPerSecond, audioBitsPerSecond: AUDIO_BITS_PER_SECOND };
    if (mimeType) options.mimeType = mimeType;

    let media;
    try {
      media = new MediaRecorder(stream, options);
    } catch {
      media = new MediaRecorder(stream); // some browsers reject a codec/bitrate combo
    }

    const chunks = [];
    const startedAt = performance.now();
    this.media = media;
    this.startedAt = startedAt;

    this.finished = new Promise((resolve) => {
      media.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      media.onerror = (event) => {
        console.error("[shotcoach] recorder error", event?.error || event);
      };
      media.onstop = () => {
        const type = media.mimeType || mimeType || chunks[0]?.type || "video/webm";
        if (this.media === media) this.media = null;
        resolve({
          blob: new Blob(chunks, { type: baseType(type) }),
          mimeType: baseType(type),
          durationMs: Math.round(performance.now() - startedAt),
        });
      };
    });

    media.start(1000);
    return this.finished;
  }

  /** Stops recording. Returns the same promise as start(). */
  stop() {
    if (this.media && this.media.state !== "inactive") {
      try {
        this.media.stop();
      } catch {
        /* already stopping */
      }
    }
    return this.finished || Promise.resolve(null);
  }
}

/** "video/mp4;codecs=…" → "video/mp4" */
export function baseType(mimeType) {
  return String(mimeType || "video/webm").split(";")[0].trim() || "video/webm";
}

/** File extension for a recorded MIME type. */
export function extensionFor(mimeType) {
  const type = baseType(mimeType);
  if (type.startsWith("image/")) return "jpg";
  return type.includes("mp4") ? "mp4" : "webm";
}
