/**
 * Photo mode — takes still pictures from the live camera.
 *
 * - The photo is the full camera frame (portrait or landscape, as the phone is
 *   held), saved as a high-quality JPEG.
 * - Flash: the back camera's light (torch) is switched on for a moment before
 *   the shot; the selfie camera uses a white screen as its flash, like phones do.
 * - Night: several frames are averaged (less noise), then the shadows are
 *   lifted — a simple version of a phone's night mode. Hold the phone still.
 * - Cinematic look: the processed picture from the effects canvas is used.
 */

const JPEG_QUALITY = 0.92;
const NIGHT_FRAMES = 8;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves on the next camera frame (or after ~40 ms where that isn't supported). */
function nextFrame(video) {
  return new Promise((resolve) => {
    if (typeof video.requestVideoFrameCallback === "function") video.requestVideoFrameCallback(() => resolve());
    else setTimeout(resolve, 40);
  });
}

/** Does this camera track have a light we can switch on? */
export function hasTorch(track) {
  try {
    return Boolean(track?.getCapabilities?.().torch);
  } catch {
    return false;
  }
}


/**
 * Takes one photo.
 * @param {object} o
 * @param {HTMLVideoElement} o.video     the live camera
 * @param {HTMLCanvasElement|null} o.fxCanvas  processed picture (cinematic), or null
 * @param {(on: boolean) => Promise<boolean>} o.torch  switches the back light; resolves true if it worked
 * @param {boolean} o.front              selfie camera
 * @param {boolean} o.flash
 * @param {boolean} o.night
 * @param {HTMLElement} o.screenFlash    full-screen white element
 * @returns {Promise<{ blob: Blob, thumb: string, width: number, height: number }>}
 */
export async function takePhoto({ video, fxCanvas, torch, front, flash, night, screenFlash, torchAlreadyOn = false }) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error("camera not ready");

  // --- Flash ---------------------------------------------------------------
  let torchUsed = false;
  if (flash) {
    if (front) {
      screenFlash.classList.add("is-flash");
      await wait(320); // let the camera adjust to the bright screen
    } else if (!torchAlreadyOn && (await torch(true))) {
      torchUsed = true;
      await wait(450); // exposure settles with the light on
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = vw;
  canvas.height = vh;
  const ctx = canvas.getContext("2d", { willReadFrequently: night });

  try {
    if (night) {
      await stackFrames(video, canvas, ctx);
    } else if (fxCanvas && !fxCanvas.hidden && fxCanvas.width) {
      canvas.width = fxCanvas.width;
      canvas.height = fxCanvas.height;
      ctx.drawImage(fxCanvas, 0, 0);
    } else {
      ctx.drawImage(video, 0, 0, vw, vh);
    }
  } finally {
    screenFlash.classList.remove("is-flash");
    if (torchUsed) torch(false);
  }

  // Shutter blink.
  screenFlash.classList.add("is-blink");
  setTimeout(() => screenFlash.classList.remove("is-blink"), 160);

  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", JPEG_QUALITY),
  );
  return { blob, thumb: makeThumb(canvas), width: canvas.width, height: canvas.height };
}

/** Averages several frames, then lifts the shadows (night photo). */
async function stackFrames(video, canvas, ctx) {
  const { width: w, height: h } = canvas;
  const sum = new Uint16Array(w * h * 3);
  let count = 0;
  for (let i = 0; i < NIGHT_FRAMES; i++) {
    await nextFrame(video);
    ctx.drawImage(video, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    for (let p = 0, q = 0; p < data.length; p += 4, q += 3) {
      sum[q] += data[p];
      sum[q + 1] += data[p + 1];
      sum[q + 2] += data[p + 2];
    }
    count++;
  }
  // Brightening curve (same idea as the live night look), as a lookup table.
  const lut = new Uint8ClampedArray(256 * NIGHT_FRAMES + 1);
  for (let v = 0; v < lut.length; v++) {
    lut[v] = Math.pow(v / count / 255, 0.6) * 255 * 1.06;
  }
  const out = ctx.createImageData(w, h);
  const o = out.data;
  for (let p = 0, q = 0; p < o.length; p += 4, q += 3) {
    let r = lut[sum[q]];
    let g = lut[sum[q + 1]];
    let b = lut[sum[q + 2]];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    o[p] = l + (r - l) * 0.85;
    o[p + 1] = l + (g - l) * 0.85;
    o[p + 2] = l + (b - l) * 0.85;
    o[p + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
}

function makeThumb(source) {
  const long = 320;
  const scale = long / Math.max(source.width, source.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  try {
    return canvas.toDataURL("image/jpeg", 0.75);
  } catch {
    return "";
  }
}
