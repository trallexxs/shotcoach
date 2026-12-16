/**
 * ShotCoach — main app controller.
 *
 * Flow:
 *   Welcome → Start screen → (permission explainer) → Camera ⇄ My photos & videos
 *
 * Camera (full screen, follows the phone's rotation):
 *   - Modes, like a phone camera: Cinematic · Video · Photo (tap or swipe).
 *   - Flash: back light (torch) for video and photos; a white screen for
 *     selfie photos. Night: brighter, cleaner picture (multi-frame photos).
 *     Cinematic: 24 fps with a film look. Night and Cinematic are drawn
 *     through fx.js, so the look is in the saved file too.
 *   - Coach tips are optional ("Tips" switch on the start screen and the
 *     camera). With tips off it is a plain camera: no AI calls, no voice.
 *
 * Coaching loop (tips on, every ~2–4 s):
 *   1. Grab a frame (the whole camera picture, upright or sideways).
 *   2. Skip it if the picture barely changed since the last one we sent.
 *   3. POST it to /api/direct → { instruction, direction, score }.
 *   4. Show + speak ONE instruction (never the same one twice in a row).
 *   5. Score ≥ 85 → "Perfect — hold it". Auto (on by default): at 60 a 3-second
 *      countdown starts, then it records (video) or takes the photo.
 *
 * Language: one setting for the whole app — every screen AND the coach's
 * voice. Changing it updates everything at once.
 */

import { t, applyTranslations, LANGS, defaultLang } from "./i18n.js";
import { Voice } from "./voice.js";
import { MicMeter } from "./mic.js";
import { FrameGrabber } from "./frames.js";
import { DIRECTION_ICONS, UI_ICONS, renderIcons } from "./icons.js";
import { Recorder } from "./recorder.js";
import { CameraFX } from "./fx.js";
import { takePhoto, hasTorch } from "./photo.js";
import * as library from "./library.js";
import { initLibraryUI, openLibrary, openUnsavedClip, refreshLibraryBadges, formatDuration } from "./library-ui.js";
import { initInstall } from "./install.js";
import { DEVICE_ID, postEvent as sendEvent, initAccount, refreshAccountTexts } from "./account.js";

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

const CAPTURE_INTERVAL_MS = 2000; // how often we look at the scene
const PERFECT_SCORE = 85; // score at which we say "Perfect — hold it"
const SKIP_IF_DIFF_BELOW = 6; // frame "barely changed" → don't send it
const RESUME_IF_MOVED_ABOVE = 12; // after "Perfect", resume when the camera moves this much
const REACTION_PAUSE_MS = 700; // give the user a moment to act after each spoken line
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_BACKOFF_MS = 15_000; // slowest retry pace after repeated errors
const DAILY_LIMIT_RETRY_MS = 60_000; // free AI quota used up → check again once a minute
const API_URL = "/api/direct";

const AUTO_SCORE = 60; // auto-record / auto-photo starts at this score
const COUNTDOWN_SECONDS = 3;
const TIP_VISIBLE_MS = 5000; // tips fade away after this long
const MAX_RECORDING_MS = 5 * 60_000; // keep clips a sensible size for a phone
const RESUME_AFTER_RECORDING_MS = 1500; // pause before coaching resumes

const VIDEO_TYPES = ["cinematic_broll", "workout", "talking", "product", "portrait", "walking", "custom"];
const MODES = ["cinematic", "video", "photo"];
const RES_OPTIONS = ["720", "1080", "2160"];
const FPS_OPTIONS = ["auto", "24", "30", "60"];
const SHUTTER_OPTIONS = ["auto", "60", "250", "1000"]; // 1/60 s, 1/250 s, 1/1000 s
const RES_SIZE = { 720: [1280, 720], 1080: [1920, 1080], 2160: [3840, 2160] };
const BITRATE = { 720: 3_000_000, 1080: 6_000_000, 2160: 20_000_000 };

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

const els = {
  typeCards: [...document.querySelectorAll(".type-card")],
  langButtons: [...document.querySelectorAll(".segmented [data-lang]")],
  customWrap: $("custom-wrap"),
  customInput: $("custom-input"),
  startHint: $("start-hint"),
  btnStart: $("btn-start"),
  btnLibraryStart: $("btn-library-start"),
  tipsSwitch: $("tips-switch"),

  btnAllow: $("btn-allow"),
  btnPermBack: $("btn-perm-back"),

  errorTitle: $("error-title"),
  errorBody: $("error-body"),
  btnErrorRetry: $("btn-error-retry"),
  btnErrorBack: $("btn-error-back"),

  stage: $("stage"),
  video: $("video"),
  fxCanvas: $("fx-canvas"),
  screenFlash: $("screen-flash"),
  grid: $("grid"),
  frameBorder: $("frame-border"),
  micMeter: $("mic-meter"),
  micBars: [...document.querySelectorAll(".mic-bars i")],
  statusPill: $("status-pill"),
  scoreBadge: $("score-badge"),
  scoreValue: $("score-value"),
  scoreRing: $("score-ring"),
  banner: $("banner"),
  toast: $("toast"),
  instruction: $("instruction"),
  instructionIcon: $("instruction-icon"),
  instructionText: $("instruction-text"),
  btnFlash: $("btn-flash"),
  btnNight: $("btn-night"),
  btnFlip: $("btn-flip"),
  btnTips: $("btn-tips"),
  btnSettings: $("btn-settings"),
  camSettings: $("cam-settings"),
  btnSettingsClose: $("btn-settings-close"),
  setRes: $("set-res"),
  setFps: $("set-fps"),
  setShutter: $("set-shutter"),
  setNote: $("set-note"),
  setTips: $("set-tips"),
  setVoice: $("set-voice"),
  setAuto: $("set-auto"),
  setGrid: $("set-grid"),
  setMic: $("set-mic"),
  btnClose: $("btn-close"),
  btnRecord: $("btn-record"),
  btnLibrary: $("btn-library"),
  modeButtons: [...document.querySelectorAll("#mode-switch [data-mode]")],
  recPill: $("rec-pill"),
  recTime: $("rec-time"),
  countdown: $("countdown"),
  countdownNum: $("countdown-num"),
};

// ---------------------------------------------------------------------------
// Saved preferences (localStorage can throw in private mode — ignore that)
// ---------------------------------------------------------------------------

const store = {
  get(key, fallback) {
    try {
      return localStorage.getItem(`shotcoach.${key}`) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`shotcoach.${key}`, String(value));
    } catch {
      /* ignore */
    }
  },
};

const settings = {
  videoType: VIDEO_TYPES.includes(store.get("type")) ? store.get("type") : null,
  customPrompt: store.get("custom", ""),
  lang: LANGS.includes(store.get("lang")) ? store.get("lang") : defaultLang(),
  voice: store.get("voice") === "1", // spoken tips are off unless turned on in Settings
  mic: store.get("mic", "1") === "1",
  res: RES_OPTIONS.includes(store.get("res")) ? store.get("res") : "1080",
  fps: FPS_OPTIONS.includes(store.get("fps")) ? store.get("fps") : "auto",
  shutter: SHUTTER_OPTIONS.includes(store.get("shutter")) ? store.get("shutter") : "auto",
  grid: store.get("grid", "1") === "1",
  autoRecord: store.get("autorec", "1") === "1",
  tips: store.get("tips", "1") === "1",
  mode: MODES.includes(store.get("mode")) ? store.get("mode") : "video",
  flash: store.get("flash") === "1",
  night: false, // like phone cameras, night is switched on per session
};

const tr = (key, vars) => t(settings.lang, key, vars);

/** A random id (no personal data), used to count camera sessions. */
const randomId = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

// ---------------------------------------------------------------------------
// Helpers shared by the live screen
// ---------------------------------------------------------------------------

const voice = new Voice();
const grabber = new FrameGrabber(els.video);
const mic = new MicMeter(onMicUpdate);
const recorder = new Recorder();
const fx = new CameraFX(els.video, els.fxCanvas);

/**
 * iPhone and iPad Safari show a live camera <video> at the wrong size, and
 * sometimes black after the camera's settings change, so there the preview is
 * always drawn through the effects canvas. What gets saved still comes
 * straight from the camera unless a look (Night, Cinematic) is on.
 */
const CANVAS_PREVIEW =
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
voice.onStateChange = (speaking) => mic.setSuppressed(speaking); // don't flag our own voice as noise

/** Error with a short machine-readable code (see messageKeyFor). */
class DirectorError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** The current camera session, or null when not on the camera screen. */
let session = null;

function newSession() {
  return {
    id: randomId(), // anonymous, only for counting sessions
    running: false,
    facing: "environment", // rear camera by default
    videoTrack: null,
    audioTracks: [],
    timer: null,
    abort: null, // AbortController of the request in flight
    flipping: false,
    lastSentGray: null, // thumbnail of the last frame we sent
    lastResultOk: false,
    holding: false, // true after "Perfect — hold it"
    holdGray: null,
    previousInstruction: "",
    failures: 0,
    lastErrorCode: null,
    minIntervalMs: 0, // slowest pace the server asked for (free-tier AI limits)
    lastScore: null,
    wakeLock: null,
    toastTimer: null,
    toastSticky: false,
    toastKey: null,
    statusKind: null,
    suspended: false, // true while "My photos & videos" is open on top of the camera
    // Shooting
    recording: null, // { startedAt, thumb, videoType, clock, maxTimer } while recording
    stopping: false, // recording is finishing / being saved
    stopReason: null,
    capturing: false, // a photo is being taken
    countdown: null, // { n, timer } during the auto countdown
    autoArmed: true, // auto may fire (re-armed after the camera moves)
    autoDisarmGray: null, // frame at the moment auto was disarmed
    settingsOpen: false, // the Settings panel is open
    caps: {}, // what the current camera can do (resolution, frame rate, shutter…)
  };
}

/** True while coaching must stay silent (tips off, recording, countdown, gallery open…). */
const coachingBlocked = (my) =>
  Boolean(!settings.tips || my.settingsOpen || my.suspended || my.recording || my.stopping || my.capturing || my.countdown);

/** True while the shutter is busy (nothing else should change the camera). */
const shooting = (my) => Boolean(my && (my.recording || my.stopping || my.capturing || my.countdown));

// ===========================================================================
// Screens + language
// ===========================================================================

let lastErrorKind = null;

function showScreen(name) {
  document.querySelectorAll(".screen").forEach((el) => {
    el.classList.toggle("is-active", el.id === `screen-${name}`);
  });
}

/** Applies the current language to EVERY screen, plus the texts set from code. */
function applyLanguage() {
  document.documentElement.lang = settings.lang;
  applyTranslations(settings.lang);
  voice.setLanguage(settings.lang);
  els.langButtons.forEach((button) => button.setAttribute("aria-checked", String(button.dataset.lang === settings.lang)));
  updateStartButton();
  updateTipsButton();
  updateFlashButton();
  updateNightButton();
  updateRecordButton();
  renderSettings();
  refreshAccountTexts();
  if (lastErrorKind && $("screen-error").classList.contains("is-active")) showError(lastErrorKind);
  const my = session;
  if (my) {
    if (my.toastKey && !els.toast.hidden) els.toast.textContent = tr(my.toastKey);
    if (my.statusKind) setStatus(my.statusKind);
    toggleDemoChip(Boolean(els.stage.querySelector(".demo-chip")));
  }
}

function selectLanguage(lang) {
  const next = LANGS.includes(lang) ? lang : "en";
  const changed = next !== settings.lang;
  settings.lang = next;
  store.set("lang", next);
  applyLanguage();
  if (changed && session) {
    // The coach switches language from the next tip on.
    voice.stop();
    voice.reset();
    session.previousInstruction = "";
    session.lastResultOk = false;
    hideInstruction();
  }
}

// ===========================================================================
// Start screen
// ===========================================================================

function initStartScreen() {
  els.typeCards.forEach((card) => {
    card.addEventListener("click", () => selectType(card.dataset.type, { focus: true }));
  });

  els.customInput.value = settings.customPrompt;
  els.customInput.addEventListener("input", () => {
    settings.customPrompt = els.customInput.value;
    store.set("custom", settings.customPrompt);
    updateStartButton();
  });

  els.langButtons.forEach((button) => {
    button.addEventListener("click", () => selectLanguage(button.dataset.lang));
  });

  els.tipsSwitch.checked = settings.tips;
  els.tipsSwitch.addEventListener("change", () => setTips(els.tipsSwitch.checked, { announce: false }));

  els.btnStart.addEventListener("click", onStartClicked);
  els.btnLibraryStart.addEventListener("click", () => openRecordings());

  selectType(settings.videoType);
}

function selectType(type, { focus = false } = {}) {
  settings.videoType = VIDEO_TYPES.includes(type) ? type : null;
  els.typeCards.forEach((card) => {
    card.setAttribute("aria-checked", String(card.dataset.type === settings.videoType));
  });
  els.customWrap.hidden = settings.videoType !== "custom";
  if (settings.videoType === "custom" && focus) els.customInput.focus();
  if (settings.videoType) store.set("type", settings.videoType);
  updateStartButton();
}

/** With tips off you can start without choosing a type: it's just a camera. */
function updateStartButton() {
  const needsType = settings.tips && !settings.videoType;
  const needsText = settings.tips && settings.videoType === "custom" && settings.customPrompt.trim().length < 3;
  els.btnStart.disabled = needsType || needsText;
  els.startHint.textContent = tr(
    needsType
      ? "hintPickType"
      : needsText
        ? "hintWriteMore"
        : !settings.tips
          ? "hintNoTips"
          : settings.voice
            ? "hintVolume"
            : "hintReady",
  );
}

async function onStartClicked() {
  // These two must run synchronously inside the tap (iOS rules for audio).
  voice.unlock();
  mic.prepare();

  const problem = checkSupport();
  if (problem) return showError(problem);

  const permission = await queryCameraPermission();
  if (permission === "denied") return showError("perm");
  if (permission === "granted" || store.get("permExplained") === "1") return startSession();
  showScreen("permission");
}

/** Returns an error kind if this browser/page can't use the camera at all. */
function checkSupport() {
  if (!window.isSecureContext) return "https";
  if (!navigator.mediaDevices?.getUserMedia) return "unsupported";
  return null;
}

/** "granted" | "denied" | "prompt" | "unknown" (not every browser supports this query). */
async function queryCameraPermission() {
  try {
    const status = await navigator.permissions.query({ name: "camera" });
    return status.state;
  } catch {
    return "unknown";
  }
}

// ===========================================================================
// Permission explainer + error screen
// ===========================================================================

function initSheets() {
  els.btnAllow.addEventListener("click", () => {
    voice.unlock();
    mic.prepare();
    store.set("permExplained", "1");
    startSession();
  });
  els.btnPermBack.addEventListener("click", () => showScreen("start"));

  els.btnErrorRetry.addEventListener("click", () => {
    voice.unlock();
    mic.prepare();
    const problem = checkSupport();
    if (problem) return showError(problem);
    startSession();
  });
  els.btnErrorBack.addEventListener("click", () => showScreen("start"));
}

const ERROR_TEXT = {
  perm: ["errPermTitle", "errPermBody"],
  nocam: ["errNoCamTitle", "errNoCamBody"],
  https: ["errHttpsTitle", "errHttpsBody"],
  unsupported: ["errUnsupportedTitle", "errUnsupportedBody"],
  generic: ["errGenericTitle", "errGenericBody"],
};

function showError(kind) {
  lastErrorKind = kind;
  const [titleKey, bodyKey] = ERROR_TEXT[kind] || ERROR_TEXT.generic;
  els.errorTitle.textContent = tr(titleKey);
  els.errorBody.textContent = tr(bodyKey);
  // Retrying can't fix a non-HTTPS page or a browser without camera support.
  els.btnErrorRetry.hidden = kind === "https" || kind === "unsupported";
  showScreen("error");
}

/** Maps a getUserMedia error to one of the ERROR_TEXT kinds. */
function errorKindFor(error) {
  switch (error?.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "perm";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "nocam";
    default:
      return "generic";
  }
}

// ===========================================================================
// Camera
// ===========================================================================

/** Frames per second: 24 for the cinematic and night looks, 30 otherwise. */
const wantedFps = () =>
  settings.fps !== "auto" ? Number(settings.fps) : settings.mode === "cinematic" || settings.night ? 24 : 30;

const videoConstraints = (facing, fps = wantedFps()) => ({
  facingMode: { ideal: facing },
  width: { ideal: RES_SIZE[settings.res][0] },
  height: { ideal: RES_SIZE[settings.res][1] },
  frameRate: { ideal: fps },
});

// We measure loudness, so turn off the browser's noise suppression and gain
// control (they would hide the wind). Echo cancellation stays on so our own
// spoken directions are mostly removed from the mic signal.
const AUDIO_CONSTRAINTS = { echoCancellation: true, noiseSuppression: false, autoGainControl: false };

/**
 * Opens the camera (and, if possible, the mic). If the mic fails we still
 * continue with the camera alone — noise warnings are a nice-to-have.
 */
async function openMedia(facing) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints(facing),
      audio: AUDIO_CONSTRAINTS,
    });
    return { stream, micOk: stream.getAudioTracks().length > 0 };
  } catch (error) {
    if (error?.name === "TypeError") throw error;
    // Fall through: maybe only the microphone was refused or is missing.
  }
  const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(facing) });
  return { stream, micOk: false };
}

async function attachVideo(track) {
  if (session) {
    // A camera just opened already has these settings; tuneCamera won't resend them.
    session.tunedTrack = track;
    session.tunedKey = JSON.stringify(videoConstraints(session.facing));
  }
  els.video.srcObject = new MediaStream([track]);
  const actualFacing = track.getSettings?.().facingMode;
  const mirrored = session?.facing === "user" || actualFacing === "user";
  els.video.classList.toggle("is-mirrored", mirrored);
  els.fxCanvas.classList.toggle("is-mirrored", mirrored);
  if (session) session.caps = readCaps(track);
  track.addEventListener("ended", onVideoTrackEnded);
  try {
    await els.video.play();
  } catch {
    /* autoplay of a muted inline video is allowed; ignore odd rejections */
  }
}

/** What this camera can do, or {} when the browser can't say. */
function readCaps(track) {
  try {
    return track.getCapabilities?.() || {};
  } catch {
    return {};
  }
}

/**
 * Makes the camera picture fill the whole screen (like the phone's own camera),
 * cropping the edges as needed. Done in code because some phones (iPhone
 * Safari) don't stretch a live camera picture with CSS alone.
 */
function fitToStage() {
  const box = els.stage.getBoundingClientRect();
  const vw = els.video.videoWidth;
  const vh = els.video.videoHeight;
  for (const el of [els.video, els.fxCanvas]) {
    if (!box.width || !box.height || !vw || !vh) {
      el.removeAttribute("style");
      continue;
    }
    const scale = Math.max(box.width / vw, box.height / vh);
    const w = vw * scale;
    const h = vh * scale;
    Object.assign(el.style, {
      width: `${w}px`,
      height: `${h}px`,
      left: `${(box.width - w) / 2}px`,
      top: `${(box.height - h) / 2}px`,
      right: "auto",
      bottom: "auto",
    });
  }
}

const isFrontCamera = () => session?.facing === "user";

/** Should the back light be on right now? (Video modes only; photos flash at the shot.) */
const torchWanted = () => settings.flash && !isFrontCamera() && settings.mode !== "photo";

/**
 * Applies frame rate, torch and night exposure to the camera in ONE call
 * (each applyConstraints call replaces the previous constraints, so they must
 * always be sent together). Returns true if the camera has a torch.
 */
async function tuneCamera(my, { torch } = {}) {
  const track = my?.videoTrack;
  if (!track || track.readyState !== "live") return false;
  let caps = {};
  try {
    caps = track.getCapabilities?.() || {};
  } catch {
    /* not supported */
  }
  my.caps = caps;
  const advanced = [];
  if (caps.torch) advanced.push({ torch: Boolean(torch ?? torchWanted()) });
  const modes = caps.exposureMode || [];
  const et = caps.exposureTime;
  if (settings.shutter !== "auto" && modes.includes("manual") && et && Number.isFinite(et.max)) {
    // exposureTime is measured in units of 100 microseconds: 1/250 s = 40.
    const value = 10_000 / Number(settings.shutter);
    advanced.push({ exposureMode: "manual", exposureTime: Math.min(et.max, Math.max(et.min, value)) });
  } else {
    if (modes.includes("continuous")) advanced.push({ exposureMode: "continuous" });
    const ec = caps.exposureCompensation;
    if (ec && Number.isFinite(ec.max)) {
      const value = settings.night ? ec.max * 0.66 : 0;
      advanced.push({ exposureCompensation: Math.min(ec.max, Math.max(ec.min, value)) });
    }
  }
  const constraints = { ...videoConstraints(my.facing), ...(advanced.length ? { advanced } : {}) };
  // Every change makes some phones (iPhone) restart the camera for a moment,
  // so only send settings that differ from what this camera already has.
  const key = JSON.stringify(constraints);
  if (my.tunedTrack === track && my.tunedKey === key) return Boolean(caps.torch);
  try {
    await track.applyConstraints(constraints);
    my.tunedTrack = track;
    my.tunedKey = key;
  } catch {
    /* best effort: the camera keeps its current settings */
  }
  return Boolean(caps.torch);
}

/** The OS stopped our camera (e.g. app switched, camera taken by another app). */
async function onVideoTrackEnded() {
  const my = session;
  if (my?.recording) stopRecording(my, { reason: "interrupted" }); // keep what was filmed
  if (!my?.running || my.flipping || document.hidden) return;
  try {
    await reopenVideo(my, my.facing);
  } catch (error) {
    if (session !== my) return;
    teardownSession();
    showError(errorKindFor(error));
  }
}

async function reopenVideo(my, facing) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(facing) });
  if (session !== my) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  my.facing = facing;
  my.videoTrack = stream.getVideoTracks()[0];
  await attachVideo(my.videoTrack);
  my.lastResultOk = false;
  my.lastSentGray = null;
  if (torchWanted() || settings.night || settings.shutter !== "auto") await tuneCamera(my);
  updateFlashButton();
  renderSettings();
}

async function flipCamera() {
  const my = session;
  if (!my?.running || my.flipping || shooting(my)) return;
  my.flipping = true;
  const previousFacing = my.facing;
  const nextFacing = previousFacing === "user" ? "environment" : "user";

  // Stop the current camera first — many phones can't open two at once.
  my.videoTrack?.stop();
  try {
    await reopenVideo(my, nextFacing);
    if (my.holding) exitHold(my);
  } catch {
    try {
      await reopenVideo(my, previousFacing);
      showToast("cameraSwitchFailed", { timeout: 3000 });
    } catch (error) {
      if (session === my) {
        teardownSession();
        showError(errorKindFor(error));
      }
    }
  } finally {
    my.flipping = false;
  }
}

// ===========================================================================
// Modes, flash, night, tips
// ===========================================================================

/** Night and Cinematic are drawn through the effects canvas. */
function applyLook({ announce = false } = {}) {
  const cine = settings.mode === "cinematic";
  const ok = fx.setLook({ night: settings.night, cine, preview: CANVAS_PREVIEW });
  els.stage.classList.toggle("has-fx", fx.active);
  if (!ok && (settings.night || cine)) {
    if (settings.night) {
      settings.night = false;
      updateNightButton();
    }
    if (announce) showToast("effectsUnavailable", { timeout: 3500 });
    return false;
  }
  return true;
}

function setMode(mode, { announce = true } = {}) {
  const my = session;
  if (!MODES.includes(mode) || shooting(my)) return;
  const changed = mode !== settings.mode;
  settings.mode = mode;
  store.set("mode", mode);
  els.stage.dataset.mode = mode;
  els.modeButtons.forEach((button) => button.setAttribute("aria-checked", String(button.dataset.mode === mode)));
  if (!changed) return;
  if (my?.running) {
    const lookOk = applyLook({ announce });
    tuneCamera(my); // frame rate + torch follow the mode
    my.lastResultOk = false; // photo and video get slightly different tips
    if (announce && mode === "cinematic" && lookOk) showToast("cinematicOn", { timeout: 2600 });
  }
  updateRecordButton();
}

function nextMode(step) {
  const index = MODES.indexOf(settings.mode);
  const next = MODES[Math.min(MODES.length - 1, Math.max(0, index + step))];
  if (next !== settings.mode) setMode(next);
}

async function toggleFlash() {
  const my = session;
  settings.flash = !settings.flash;
  store.set("flash", settings.flash ? "1" : "0");
  updateFlashButton();
  if (!my?.running) return;

  if (!settings.flash) {
    await tuneCamera(my);
    return showToast("flashOff", { timeout: 1800 });
  }
  if (isFrontCamera()) {
    // Selfie camera: photos use a white screen as the flash; videos can't.
    return showToast(settings.mode === "photo" ? "flashOn" : "flashFrontVideo", { timeout: 3000 });
  }
  const hasLight = await tuneCamera(my);
  if (!hasLight) {
    settings.flash = false;
    store.set("flash", "0");
    updateFlashButton();
    return showToast("flashUnsupported", { timeout: 3500 });
  }
  showToast("flashOn", { timeout: 1800 });
}

function toggleNight() {
  const my = session;
  if (shooting(my)) return;
  settings.night = !settings.night;
  updateNightButton();
  if (!my?.running) return;
  const ok = applyLook({ announce: true });
  tuneCamera(my);
  if (ok) showToast(settings.night ? "nightOn" : "nightOff", { timeout: 2400 });
}

/** Coach tips on/off (start-screen switch and the camera's Tips button). */
function setTips(on, { announce = true } = {}) {
  settings.tips = Boolean(on);
  store.set("tips", settings.tips ? "1" : "0");
  els.tipsSwitch.checked = settings.tips;
  updateTipsButton();
  updateStartButton();
  renderSettings();

  const my = session;
  if (!my?.running) return;
  if (!settings.tips) {
    voice.stop();
    if (my.abort) {
      my.abort.byUser = true;
      my.abort.abort();
    }
    if (my.countdown) cancelCountdown(my);
    if (my.holding) leaveHoldQuietly(my);
    hideInstruction();
    setScore(null);
    setStatus(null);
    toggleDemoChip(false);
    els.banner.hidden = true;
    clearStickyToast(my);
    my.lastScore = null;
    updateRecordButton();
  } else {
    my.lastResultOk = false; // take a fresh look right away
    schedule(my, 300);
  }
  if (announce) showToast(settings.tips ? "tipsOn" : "tipsOff", { timeout: 2400 });
}

// ===========================================================================
// Session lifecycle
// ===========================================================================

async function startSession() {
  teardownSession();
  const my = newSession();
  session = my;

  applyLanguage();
  resetLiveScreen();
  showScreen("camera");
  showInstruction(tr("starting"), "looking", { quiet: true });

  let media;
  try {
    media = await openMedia(my.facing);
  } catch (error) {
    if (session !== my) return;
    teardownSession();
    showError(errorKindFor(error));
    return;
  }
  if (session !== my) {
    media.stream.getTracks().forEach((track) => track.stop()); // user left meanwhile
    return;
  }

  my.videoTrack = media.stream.getVideoTracks()[0];
  my.audioTracks = media.stream.getAudioTracks();
  await attachVideo(my.videoTrack);
  applyLook({ announce: true });
  if (torchWanted() || settings.night || settings.shutter !== "auto") tuneCamera(my);

  // Mic level meter (optional).
  const micAttached = media.micOk && mic.attach(media.stream);
  els.micMeter.classList.toggle("is-off", !micAttached);
  els.micMeter.hidden = !settings.mic;
  if (!micAttached) showToast("micOff", { timeout: 4000 });

  // Voice.
  voice.reset();
  voice.setLanguage(settings.lang);
  voice.setMuted(!settings.voice);
  if (settings.tips && settings.voice) {
    if (!voice.supported) {
      showToast("noVoice", { timeout: 5000 });
    } else {
      // Voices can load a moment late on Chrome, so check after a short delay.
      setTimeout(() => {
        if (session === my && settings.tips && voice.usingFallback && settings.voice) {
          showToast("voiceFallback", { timeout: 5000 });
        }
      }, 1500);
    }
  }

  requestWakeLock(my);
  my.running = true;
  updateRecordButton();
  updateFlashButton();
  refreshLibraryBadges();
  sendEvent("session_start", { sessionId: my.id });

  // Explain auto once.
  if (settings.tips && settings.autoRecord && store.get("autoHintShown") !== "1") {
    store.set("autoHintShown", "1");
    setTimeout(() => {
      if (session === my && !shooting(my)) showToast("autoOn", { timeout: 4500 });
    }, 2500);
  }

  schedule(my, 800); // give auto-exposure a moment before the first look
}

function teardownSession() {
  const my = session;
  session = null;
  if (!my) return;

  // A clip being recorded is still finished and saved in the background.
  if (my.recording && !my.stopping) {
    my.stopping = true;
    my.stopReason = "user";
    recorder.stop();
  }
  if (my.countdown) clearTimeout(my.countdown.timer);
  my.countdown = null;

  my.running = false;
  clearTimeout(my.timer);
  clearTimeout(my.toastTimer);
  if (my.abort) {
    my.abort.byUser = true;
    my.abort.abort();
  }
  fx.stop();
  my.videoTrack?.stop();
  my.audioTracks.forEach((track) => track.stop());
  els.video.srcObject = null;
  mic.stop();
  voice.stop();
  my.wakeLock?.release?.().catch(() => {});
  unlockOrientation();
  resetLiveScreen();
}

function resetLiveScreen() {
  els.stage.classList.remove("is-recording", "is-countdown", "has-fx");
  els.stage.classList.toggle("tips-off", !settings.tips);
  els.stage.dataset.mode = settings.mode;
  els.modeButtons.forEach((button) => button.setAttribute("aria-checked", String(button.dataset.mode === settings.mode)));
  els.frameBorder.classList.remove("is-perfect");
  els.screenFlash.classList.remove("is-flash", "is-blink");
  els.banner.hidden = true;
  els.toast.hidden = true;
  els.recPill.hidden = true;
  els.countdown.hidden = true;
  clearTimeout(tipTimer);
  clearTimeout(fadeTimer);
  els.instruction.classList.add("is-empty");
  els.instruction.classList.remove("is-perfect", "is-muted-style", "is-fading", "is-gone");
  els.instructionText.textContent = "";
  els.instructionIcon.innerHTML = "";
  els.stage.querySelector(".demo-chip")?.remove();
  setScore(null);
  setStatus(null);
  els.grid.classList.toggle("is-hidden", !settings.grid);
  els.micMeter.hidden = !settings.mic;
  els.camSettings.hidden = true;
  updateTipsButton();
  updateFlashButton();
  updateNightButton();
  updateRecordButton();
}

async function requestWakeLock(my) {
  // Keeps the screen on while filming (Chrome, Safari 16.4+).
  if (!("wakeLock" in navigator) || !my || session !== my) return;
  try {
    my.wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    /* not critical */
  }
}

/** Keeps the picture's direction while recording, where the phone allows it (Android app). */
function lockOrientation() {
  try {
    screen.orientation?.lock?.(screen.orientation.type).catch(() => {});
  } catch {
    /* not supported */
  }
}

function unlockOrientation() {
  try {
    screen.orientation?.unlock?.();
  } catch {
    /* not supported */
  }
}

// ===========================================================================
// The coaching loop
// ===========================================================================

function schedule(my, delay) {
  clearTimeout(my.timer);
  my.timer = setTimeout(() => loop(my), Math.max(0, delay));
}

async function loop(my) {
  if (session !== my || !my.running) return;
  let next = CAPTURE_INTERVAL_MS;
  try {
    next = await step(my);
  } catch (error) {
    console.error("[shotcoach] loop error", error);
  }
  if (session === my && my.running) schedule(my, next);
}

/** One look at the scene. Returns how long to wait before the next one. */
async function step(my) {
  if (coachingBlocked(my) || document.hidden || my.flipping) return CAPTURE_INTERVAL_MS;

  // Wait for the previous sentence to finish, plus a short moment to react.
  if (!voice.muted) {
    if (voice.speaking) return 300;
    const sinceSpeech = performance.now() - voice.lastEndedAt;
    if (sinceSpeech < REACTION_PAUSE_MS) return REACTION_PAUSE_MS - sinceSpeech + 50;
  }

  const frame = grabber.grab({ mirror: isFrontCamera() });
  if (!frame) return 500; // camera not ready yet

  // After a shot (or a cancelled countdown), auto waits until the camera has
  // moved to a new framing before it can fire again.
  if (!my.autoArmed && my.autoDisarmGray && FrameGrabber.difference(frame.gray, my.autoDisarmGray) > RESUME_IF_MOVED_ABOVE) {
    my.autoArmed = true;
    my.autoDisarmGray = null;
  }

  if (my.holding) {
    // Shot is perfect: stay quiet until the camera moves significantly.
    if (FrameGrabber.difference(frame.gray, my.holdGray) < RESUME_IF_MOVED_ABOVE) return CAPTURE_INTERVAL_MS;
    exitHold(my);
  } else if (my.lastResultOk && FrameGrabber.difference(frame.gray, my.lastSentGray) < SKIP_IF_DIFF_BELOW) {
    // Picture barely changed — the last instruction still applies. Save the call.
    return CAPTURE_INTERVAL_MS;
  }

  const startedAt = performance.now();
  // First look: say so. Later looks: just a small dot on the score badge.
  if (my.lastScore == null) setStatus("analyzing");
  els.scoreBadge.classList.add("is-thinking");
  try {
    const result = await requestDirection(my, frame.toJpegBase64());
    if (session !== my || !my.running || coachingBlocked(my)) return CAPTURE_INTERVAL_MS;
    my.failures = 0;
    my.lastErrorCode = null;
    my.lastResultOk = true;
    my.lastSentGray = frame.gray;
    my.minIntervalMs = Math.min(30_000, Math.max(0, Number(result.minIntervalMs) || 0));
    clearStickyToast(my);
    applyResult(my, result, frame.gray);
  } catch (error) {
    if (session !== my || !my.running || error.code === "cancelled" || coachingBlocked(my)) return CAPTURE_INTERVAL_MS;
    my.failures += 1;
    my.lastErrorCode = error.code;
    my.lastResultOk = false;
    showToast(messageKeyFor(error.code), { sticky: true });
  } finally {
    els.scoreBadge.classList.remove("is-thinking");
    if (session === my && !shooting(my)) setStatus(my.holding ? "ready" : null);
  }

  // Keep a steady rhythm (~2 s, or slower if the server asked for it, e.g. on
  // a free AI tier); back off exponentially after errors.
  const interval = Math.max(CAPTURE_INTERVAL_MS, my.minIntervalMs);
  let base = my.failures ? Math.min(MAX_BACKOFF_MS, interval * 2 ** my.failures) : interval;
  if (my.failures && my.lastErrorCode === "daily_limit") base = DAILY_LIMIT_RETRY_MS;
  return Math.max(200, base - (performance.now() - startedAt));
}

/** Sends one frame to the backend. Throws DirectorError on any failure. */
async function requestDirection(my, imageBase64) {
  const controller = new AbortController();
  my.abort = controller;
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: controller.signal,
      body: JSON.stringify({
        image: imageBase64,
        videoType: settings.videoType || "cinematic_broll",
        customPrompt: settings.videoType === "custom" ? settings.customPrompt : "",
        language: settings.lang,
        camera: isFrontCamera() ? "front" : "rear",
        orientation: grabber.landscape ? "landscape" : "portrait",
        mode: settings.mode === "photo" ? "photo" : "video",
        previousInstruction: my.previousInstruction,
        deviceId: DEVICE_ID,
      }),
    });
  } catch (error) {
    if (controller.byUser) throw new DirectorError("cancelled");
    if (!navigator.onLine) throw new DirectorError("offline");
    throw new DirectorError(error?.name === "AbortError" ? "timeout" : "network");
  } finally {
    clearTimeout(timeout);
    if (my.abort === controller) my.abort = null;
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    /* non-JSON (e.g. a 404 page) */
  }
  if (!response.ok) {
    throw new DirectorError(data?.error?.code || (response.status === 404 ? "not_found" : `http_${response.status}`));
  }
  if (!data || typeof data.instruction !== "string") throw new DirectorError("bad_ai_response");
  return data;
}

/** Which toast to show for an error code. */
function messageKeyFor(code) {
  switch (code) {
    case "offline":
      return "offline";
    case "rate_limited":
      return "rateLimited";
    case "daily_limit":
      return "dailyLimit";
    case "missing_api_key":
    case "bad_api_key":
      return "serverSetup";
    case "not_found":
    case "network":
      return navigator.onLine ? "serverMissing" : "offline";
    case "refused":
    case "bad_ai_response":
      return "unreadable";
    default:
      return "apiError";
  }
}

function applyResult(my, result, gray) {
  my.lastScore = result.score;
  setScore(result.score);
  toggleDemoChip(Boolean(result.mock));
  updateRecordButton(); // the shutter glows once the shot is good enough

  if (settings.autoRecord && (settings.mode === "photo" || Recorder.supported)) {
    // A weaker frame re-arms auto (e.g. after a shot).
    if (!my.autoArmed && result.score < AUTO_SCORE) {
      my.autoArmed = true;
      my.autoDisarmGray = null;
    }
    if (my.autoArmed && result.score >= AUTO_SCORE) {
      my.previousInstruction = result.instruction;
      startCountdown(my);
      return;
    }
  }

  if (result.score >= PERFECT_SCORE) {
    my.previousInstruction = result.instruction;
    enterHold(my, gray);
    return;
  }

  showInstruction(result.instruction, result.direction);
  my.previousInstruction = result.instruction;
  voice.say(result.instruction); // Voice skips it if it equals the last sentence
}

function enterHold(my, gray) {
  my.holding = true;
  my.holdGray = gray;
  els.frameBorder.classList.add("is-perfect");
  showInstruction(tr("perfect"), "hold", { perfect: true });
  setStatus("ready");
  voice.say(tr("perfect"));
  navigator.vibrate?.(60);
}

function exitHold(my) {
  my.holding = false;
  my.holdGray = null;
  els.frameBorder.classList.remove("is-perfect");
  showInstruction(tr("lookingAgain"), "looking", { quiet: true });
  setStatus(null);
}

// ===========================================================================
// Live screen UI
// ===========================================================================

let fadeTimer = null;
let tipTimer = null;

/**
 * Shows a tip with a quick fade. Tips fade away after TIP_VISIBLE_MS so they
 * don't cover the shot; the same tip is not shown again when the AI repeats it.
 */
function showInstruction(text, direction, { perfect = false, quiet = false } = {}) {
  if (!settings.tips) return;
  if (session && shooting(session)) return; // never while shooting

  const sameAsLast = els.instructionText.textContent === text && !els.instruction.classList.contains("is-empty");
  if (sameAsLast) return; // already said: don't pop it up again

  const apply = () => {
    els.instructionText.textContent = text;
    els.instructionIcon.innerHTML = DIRECTION_ICONS[direction] || "";
    els.instruction.classList.toggle("is-perfect", perfect);
    els.instruction.classList.toggle("is-muted-style", quiet);
    els.instruction.classList.remove("is-fading", "is-empty", "is-gone");
    clearTimeout(tipTimer);
    tipTimer = setTimeout(hideInstruction, TIP_VISIBLE_MS);
  };

  clearTimeout(fadeTimer);
  const visible = !els.instruction.classList.contains("is-empty") && !els.instruction.classList.contains("is-gone");
  if (!visible) {
    apply();
    return;
  }
  els.instruction.classList.add("is-fading");
  fadeTimer = setTimeout(apply, 200);
}

/** Fades the current tip away (the text is kept so a repeat isn't shown again). */
function hideInstruction() {
  clearTimeout(tipTimer);
  clearTimeout(fadeTimer);
  els.instruction.classList.add("is-gone");
  els.instruction.classList.remove("is-fading");
}

const RING_LENGTH = 2 * Math.PI * 19;

function setScore(score) {
  if (score == null) {
    els.scoreValue.textContent = "–";
    els.scoreRing.style.strokeDashoffset = String(RING_LENGTH);
    els.scoreBadge.classList.remove("is-low", "is-good");
    return;
  }
  els.scoreValue.textContent = String(score);
  els.scoreRing.style.strokeDashoffset = String(RING_LENGTH * (1 - score / 100));
  els.scoreBadge.classList.toggle("is-low", score < 50);
  els.scoreBadge.classList.toggle("is-good", score >= PERFECT_SCORE);
}

function setStatus(kind) {
  const pill = els.statusPill;
  if (session) session.statusKind = kind;
  pill.classList.remove("is-visible", "is-busy", "is-ready");
  if (!kind) return;
  const map = { analyzing: ["analyzing", "is-busy"], ready: ["ready", "is-ready"] };
  const [key, cls] = map[kind] || map.analyzing;
  pill.textContent = tr(key);
  pill.classList.add("is-visible", cls);
}

/**
 * Small message under the top bar.
 * sticky: stays until the next successful AI reply (used for errors).
 * timeout: hides itself after N ms (used for info).
 */
function showToast(key, { sticky = false, timeout = 0 } = {}) {
  const my = session;
  if (!my || my.recording || my.countdown) return; // don't bother people while they film
  clearTimeout(my.toastTimer);
  my.toastKey = key;
  els.toast.textContent = tr(key);
  els.toast.hidden = false;
  my.toastSticky = sticky;
  if (timeout) {
    my.toastTimer = setTimeout(() => {
      if (session === my && !my.toastSticky) els.toast.hidden = true;
    }, timeout);
  }
}

function clearStickyToast(my) {
  if (my.toastSticky) {
    els.toast.hidden = true;
    my.toastSticky = false;
  }
}

function toggleDemoChip(on) {
  let chip = els.stage.querySelector(".demo-chip");
  if (on && !chip) {
    chip = document.createElement("div");
    chip.className = "demo-chip coach-only tips-only";
    els.stage.appendChild(chip);
  } else if (!on && chip) {
    chip.remove();
    return;
  }
  if (chip) chip.textContent = tr("demo");
}

function onMicUpdate({ level, noisy }) {
  if (!session?.running) return;
  const lit = level < 0.08 ? 0 : Math.min(5, Math.ceil(level * 5));
  els.micBars.forEach((bar, i) => bar.classList.toggle("is-lit", i < lit));
  els.micMeter.classList.toggle("is-loud", level > 0.66);
  els.micMeter.classList.toggle("is-noisy", noisy);
  // The "it's noisy" warning is a tip: only with tips on, and not for photos.
  const warn = noisy && settings.tips && settings.mode !== "photo";
  if (els.banner.hidden === warn) {
    els.banner.hidden = !warn;
    if (warn && !session.recording) navigator.vibrate?.([40, 60, 40]);
  }
}

function setToolLabel(button, key) {
  const label = button.querySelector(".tool-label");
  label.dataset.i18n = key;
  label.textContent = tr(key);
}

function updateTipsButton() {
  els.btnTips.classList.toggle("is-on", settings.tips);
  els.btnTips.classList.toggle("is-off", !settings.tips);
  els.btnTips.setAttribute("aria-pressed", String(settings.tips));
  setToolLabel(els.btnTips, "tips");
  els.btnTips.setAttribute("aria-label", tr(settings.tips ? "tipsOn" : "tipsOff"));
  els.stage.classList.toggle("tips-off", !settings.tips);
}


function updateFlashButton() {
  const on = settings.flash;
  const glyph = els.btnFlash.querySelector(".btn-glyph");
  glyph.innerHTML = on ? UI_ICONS.flashOn : UI_ICONS.flashOff;
  els.btnFlash.classList.toggle("is-lit", on);
  els.btnFlash.setAttribute("aria-pressed", String(on));
  els.btnFlash.setAttribute("aria-label", `${tr("flash")}: ${tr(on ? "flashOn" : "flashOff")}`);
}

function updateNightButton() {
  els.btnNight.classList.toggle("is-lit", settings.night);
  els.btnNight.setAttribute("aria-pressed", String(settings.night));
}

/** Shutter look: idle · good (glows) · countdown · recording · saving. */
function updateRecordButton() {
  const my = session;
  const state = !my
    ? "idle"
    : my.stopping || my.capturing
      ? "saving"
      : my.recording
        ? "recording"
        : my.countdown
          ? "countdown"
          : "idle";
  els.btnRecord.dataset.state = state;
  els.btnRecord.classList.toggle("is-good", state === "idle" && settings.tips && (my?.lastScore ?? 0) >= AUTO_SCORE);
  const photo = settings.mode === "photo";
  els.btnRecord.setAttribute("aria-label", tr(photo ? "takePhoto" : state === "recording" ? "stopRecording" : "record"));
  els.btnRecord.disabled = state === "saving";
  const busy = state !== "idle";
  els.btnFlip.disabled = busy;
  els.btnLibrary.disabled = busy;
  els.btnNight.disabled = busy;
  els.modeButtons.forEach((button) => (button.disabled = busy));
  els.stage.classList.toggle("is-busy", busy);
}

function updateRecClock(my) {
  if (!my?.recording) return;
  els.recTime.textContent = formatDuration(Date.now() - my.recording.startedAt);
}

// ===========================================================================
// Shooting: countdown, photo, recording
// ===========================================================================

/** Auto: 3-2-1 countdown (tap to cancel), then a recording starts or a photo is taken. */
function startCountdown(my) {
  if (!my?.running || shooting(my)) return;
  hideInstruction();
  setStatus(null);
  els.toast.hidden = true;
  if (my.holding) leaveHoldQuietly(my);

  my.countdown = { n: COUNTDOWN_SECONDS, timer: null };
  els.countdownNum.textContent = String(COUNTDOWN_SECONDS);
  els.countdown.hidden = false;
  els.stage.classList.add("is-countdown");
  updateRecordButton();
  voice.say(tr(settings.mode === "photo" ? "autoPhotoSoon" : "autoRecordSoon"));
  navigator.vibrate?.(30);

  const tick = () => {
    if (session !== my || !my.countdown) return;
    my.countdown.n -= 1;
    if (my.countdown.n <= 0) {
      endCountdownUI(my);
      if (settings.mode === "photo") capturePhoto(my, { auto: true });
      else startRecording(my, { auto: true });
      return;
    }
    els.countdownNum.textContent = String(my.countdown.n);
    restartAnimation(els.countdownNum);
    my.countdown.timer = setTimeout(tick, 1000);
  };
  my.countdown.timer = setTimeout(tick, 1000);
}

function endCountdownUI(my) {
  if (my.countdown) clearTimeout(my.countdown.timer);
  my.countdown = null;
  els.countdown.hidden = true;
  els.stage.classList.remove("is-countdown");
  updateRecordButton();
}

function cancelCountdown(my, { byUser = false } = {}) {
  if (!my?.countdown) return;
  endCountdownUI(my);
  voice.stop();
  if (byUser) {
    disarmAuto(my); // they don't want it now — wait for a new framing
    showToast("autoCancelled", { timeout: 2500 });
  }
  updateRecordButton();
  if (my.running) schedule(my, RESUME_AFTER_RECORDING_MS);
}

/** Auto won't fire again until the camera moves or the score drops. */
function disarmAuto(my) {
  my.autoArmed = false;
  my.autoDisarmGray = grabber.grab()?.gray || null;
}

/** Leaves "Perfect — hold it" without the "camera moved" message. */
function leaveHoldQuietly(my) {
  my.holding = false;
  my.holdGray = null;
  els.frameBorder.classList.remove("is-perfect");
}

/** Silences coaching while shooting: cancels the AI request in flight and any speech. */
function silenceCoach(my) {
  clearTimeout(my.timer);
  if (my.abort) {
    my.abort.byUser = true;
    my.abort.abort();
  }
  voice.stop();
  if (my.holding) leaveHoldQuietly(my);
  hideInstruction();
  setStatus(null);
}

async function capturePhoto(my, { auto = false } = {}) {
  if (!my?.running || my.capturing || my.recording || my.stopping) return;
  if (my.countdown) endCountdownUI(my);
  silenceCoach(my);
  my.capturing = true;
  updateRecordButton();
  if (settings.night) showToast("holdStill", { timeout: 1500 });

  let shot = null;
  try {
    shot = await takePhoto({
      video: els.video,
      fxCanvas: fx.processing ? els.fxCanvas : null,
      torch: (on) => tuneCamera(my, { torch: on }),
      front: isFrontCamera(),
      flash: settings.flash,
      night: settings.night,
      screenFlash: els.screenFlash,
    });
    navigator.vibrate?.(25);
  } catch (error) {
    console.error("[shotcoach] photo", error);
    my.capturing = false;
    updateRecordButton();
    showToast("photoFailed", { timeout: 3000 });
    schedule(my, RESUME_AFTER_RECORDING_MS);
    return;
  }

  const item = {
    blob: shot.blob,
    mimeType: "image/jpeg",
    durationMs: 0,
    thumb: shot.thumb,
    videoType: settings.videoType || "",
    kind: "photo",
  };
  sendEvent("photo_saved", { sessionId: my.id, auto });
  try {
    await library.saveClip(item);
  } catch (error) {
    // Couldn't store it in the browser: open it so it can be saved to the phone right away.
    console.error("[shotcoach] save photo", error);
    my.capturing = false;
    my.suspended = true;
    updateRecordButton();
    openUnsavedClip(item, { returnTo: "camera" });
    return;
  }
  my.capturing = false;
  if (session !== my || !my.running) return;
  await refreshLibraryBadges();
  restartAnimation(els.btnLibrary, "is-pop");
  showToast("photoSaved", { timeout: 1800 });
  if (auto) disarmAuto(my); // don't take another one until the framing changes
  my.lastResultOk = false;
  updateRecordButton();
  schedule(my, RESUME_AFTER_RECORDING_MS);
}

function startRecording(my, { auto = false } = {}) {
  if (!my?.running || my.recording || my.stopping || my.capturing) return;
  if (!Recorder.supported) {
    showToast("recordUnsupported", { timeout: 4000 });
    return;
  }
  if (my.countdown) endCountdownUI(my);
  silenceCoach(my);

  // With a night or cinematic look, record the processed picture.
  const fxTrack = fx.processing ? fx.captureTrack(wantedFps()) : null;
  const videoTrack = fxTrack || my.videoTrack;
  const tracks = [videoTrack, ...my.audioTracks].filter((track) => track && track.readyState === "live");
  const thumb = grabber.thumbnail(fxTrack ? els.fxCanvas : els.video);
  let finished;
  try {
    finished = recorder.start(new MediaStream(tracks), { videoBitsPerSecond: bitrate(Boolean(fxTrack)) });
  } catch (error) {
    console.error("[shotcoach] record start", error);
    fx.releaseCapture?.();
    showToast("recordFailed", { timeout: 3500 });
    schedule(my, RESUME_AFTER_RECORDING_MS);
    return;
  }

  lockOrientation();
  my.recording = {
    startedAt: Date.now(),
    thumb,
    auto,
    videoType: settings.videoType || "",
    clock: setInterval(() => updateRecClock(my), 250),
    maxTimer: setTimeout(() => stopRecording(my, { reason: "max" }), MAX_RECORDING_MS),
  };
  finished.then((result) => onRecordingFinished(my, result));

  els.toast.hidden = true;
  els.banner.hidden = true;
  els.stage.classList.add("is-recording");
  els.recPill.hidden = false;
  updateRecClock(my);
  updateRecordButton();
  navigator.vibrate?.(40);
}

function stopRecording(my, { reason = "user" } = {}) {
  if (!my?.recording || my.stopping) return;
  my.stopping = true;
  my.stopReason = reason;
  updateRecordButton();
  recorder.stop(); // → onRecordingFinished
}

/** Runs once per clip, whatever stopped it. Saves it to "My photos & videos". */
async function onRecordingFinished(my, result) {
  const rec = my.recording;
  if (rec) {
    clearInterval(rec.clock);
    clearTimeout(rec.maxTimer);
  }
  const reason = my.stopReason || "interrupted";
  my.recording = null;
  my.stopReason = null;
  fx.releaseCapture?.();
  unlockOrientation();

  const live = () => session === my && my.running;
  if (live()) {
    els.stage.classList.remove("is-recording");
    els.recPill.hidden = true;
  }

  let toastKey = null;
  if (!result?.blob?.size) {
    toastKey = "recordFailed";
  } else {
    const clip = {
      blob: result.blob,
      mimeType: result.mimeType,
      durationMs: result.durationMs,
      thumb: rec?.thumb || "",
      videoType: rec?.videoType || "",
      kind: "video",
    };
    sendEvent("clip_saved", { sessionId: my.id, durationMs: result.durationMs, auto: Boolean(rec?.auto) });
    try {
      await library.saveClip(clip);
      toastKey = reason === "max" ? "maxLength" : reason === "interrupted" ? "interrupted" : "saved";
      await refreshLibraryBadges();
      restartAnimation(els.btnLibrary, "is-pop");
    } catch (error) {
      // Couldn't store it in the browser (private mode, storage full…):
      // open the player so the clip can be saved to the phone right away.
      console.error("[shotcoach] save clip", error);
      my.stopping = false;
      if (live()) {
        my.suspended = true;
        updateRecordButton();
        openUnsavedClip(clip, { returnTo: "camera" });
      } else {
        openUnsavedClip(clip, { returnTo: "start" });
      }
      return;
    }
  }

  my.stopping = false;
  if (!live()) return;

  showToast(toastKey, { timeout: 2600 });
  disarmAuto(my); // don't start another clip until the framing changes
  my.lastResultOk = false;
  updateRecordButton();
  schedule(my, RESUME_AFTER_RECORDING_MS);
}

/** Re-triggers a CSS animation on an element (optionally via a class). */
function restartAnimation(el, className) {
  if (className) el.classList.remove(className);
  void el.offsetWidth; // reflow
  if (className) el.classList.add(className);
  else {
    el.style.animation = "none";
    void el.offsetWidth;
    el.style.animation = "";
  }
}

// ===========================================================================
// My photos & videos (opened from the start screen or the camera)
// ===========================================================================

function openRecordings() {
  const my = session;
  if (my?.running) {
    if (my.recording || my.stopping || my.capturing) return;
    if (my.countdown) cancelCountdown(my);
    my.suspended = true;
    clearTimeout(my.timer);
    voice.stop();
    if (my.abort) {
      my.abort.byUser = true;
      my.abort.abort();
    }
    openLibrary({ returnTo: "camera" });
  } else {
    openLibrary({ returnTo: "start" });
  }
}

/** Back from the gallery: resume the camera, or go to the start screen. */
function onLibraryExit(returnTo) {
  const my = session;
  refreshLibraryBadges();
  if (returnTo === "camera" && my?.running) {
    my.suspended = false;
    my.lastResultOk = false;
    showScreen("camera");
    els.video.play().catch(() => {});
    updateRecordButton();
    schedule(my, 600);
  } else {
    if (my && returnTo !== "camera") teardownSession();
    showScreen("start");
  }
}

// ===========================================================================
// Settings panel (camera quality, frame rate, shutter, coach, screen, language)
// ===========================================================================

function openSettings() {
  const my = session;
  if (!my?.running || shooting(my)) return;
  my.settingsOpen = true;
  clearTimeout(my.timer);
  voice.stop();
  if (my.abort) {
    my.abort.byUser = true;
    my.abort.abort();
  }
  hideInstruction();
  setStatus(null);
  renderSettings();
  els.camSettings.hidden = false;
  els.btnSettingsClose.focus();
}

function closeSettings() {
  if (els.camSettings.hidden) return;
  els.camSettings.hidden = true;
  const my = session;
  if (!my) return;
  my.settingsOpen = false;
  my.lastResultOk = false;
  if (my.running) schedule(my, 400);
  els.btnSettings.focus();
}

/** Which choices the current camera supports (unknown → allowed: the phone picks the closest). */
function supportedOptions() {
  const caps = session?.caps || {};
  const longest = Math.max(caps.width?.max || 0, caps.height?.max || 0);
  const maxFps = caps.frameRate?.max || 0;
  const manual = (caps.exposureMode || []).includes("manual") && Boolean(caps.exposureTime);
  return {
    res: { 720: true, 1080: !longest || longest >= 1920, 2160: !longest || longest >= 3840 },
    fps: { auto: true, 24: true, 30: true, 60: !maxFps || maxFps >= 59 },
    shutter: { auto: true, 60: manual, 250: manual, 1000: manual },
    manual,
  };
}

function setSegment(group, value, allowed) {
  // A choice this camera can't do shows the best one it can (the choice itself is kept for other cameras).
  const values = [...group.querySelectorAll("[data-value]")].map((button) => button.dataset.value);
  for (let i = values.indexOf(value); i > 0 && !allowed[value]; i -= 1) value = values[i - 1];
  group.querySelectorAll("[data-value]").forEach((button) => {
    button.setAttribute("aria-checked", String(button.dataset.value === value));
    button.disabled = !allowed[button.dataset.value];
  });
}

function renderSettings() {
  if (!els.camSettings) return;
  const ok = supportedOptions();
  setSegment(els.setRes, settings.res, ok.res);
  setSegment(els.setFps, settings.fps, ok.fps);
  setSegment(els.setShutter, ok.manual ? settings.shutter : "auto", ok.shutter);
  els.setTips.checked = settings.tips;
  els.setVoice.checked = settings.voice;
  els.setAuto.checked = settings.autoRecord;
  els.setVoice.disabled = !settings.tips;
  els.setAuto.disabled = !settings.tips;
  els.setGrid.checked = settings.grid;
  els.setMic.checked = settings.mic;

  const notes = [];
  if (!ok.res[2160] || !ok.res[1080] || !ok.fps[60]) notes.push(tr("setNoteGreyed"));
  if (!ok.manual) notes.push(tr("setNoteShutter"));
  if (settings.fps === "auto") notes.push(tr("setNoteFps"));
  if (settings.res === "2160") notes.push(tr("setNoteFx"));
  els.setNote.textContent = notes.join(" ");
  els.setNote.hidden = notes.length === 0;
}

/** Re-opens the camera with the new quality or frame rate. */
async function restartCamera() {
  const my = session;
  if (!my?.running || my.flipping || shooting(my)) return;
  my.flipping = true;
  my.videoTrack?.stop();
  try {
    await reopenVideo(my, my.facing);
  } catch (error) {
    if (session === my) {
      teardownSession();
      showError(errorKindFor(error));
    }
  } finally {
    my.flipping = false;
  }
}

/** Video bits per second for the chosen quality (night/cinematic record at up to 1080p). */
function bitrate(processed) {
  const res = processed && settings.res === "2160" ? "1080" : settings.res;
  return Math.round(BITRATE[res] * (wantedFps() >= 50 ? 1.5 : 1));
}

function initSettingsPanel() {
  els.btnSettings.addEventListener("click", openSettings);
  els.btnSettingsClose.addEventListener("click", closeSettings);
  els.camSettings.addEventListener("click", (event) => {
    if (event.target === els.camSettings) closeSettings(); // tap outside the panel
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSettings();
  });

  const onPick = (group, key, after) =>
    group.addEventListener("click", (event) => {
      const button = event.target.closest("[data-value]");
      if (!button || button.disabled || settings[key] === button.dataset.value) return;
      settings[key] = button.dataset.value;
      store.set(key, settings[key]);
      renderSettings();
      after();
    });
  onPick(els.setRes, "res", restartCamera);
  onPick(els.setFps, "fps", restartCamera);
  onPick(els.setShutter, "shutter", () => tuneCamera(session));

  els.setTips.addEventListener("change", () => setTips(els.setTips.checked, { announce: false }));
  els.setVoice.addEventListener("change", () => {
    voice.unlock(); // a tap is a good moment to (re)unlock iOS speech
    settings.voice = els.setVoice.checked;
    store.set("voice", settings.voice ? "1" : "0");
    voice.setMuted(!settings.voice);
    updateStartButton();
  });
  els.setMic.addEventListener("change", () => {
    settings.mic = els.setMic.checked;
    store.set("mic", settings.mic ? "1" : "0");
    els.micMeter.hidden = !settings.mic;
  });
}

// ===========================================================================
// Live screen controls
// ===========================================================================

function initLiveControls() {
  els.btnTips.addEventListener("click", () => {
    voice.unlock();
    setTips(!settings.tips);
  });

  initSettingsPanel();

  els.btnFlash.addEventListener("click", toggleFlash);
  els.btnNight.addEventListener("click", toggleNight);

  // ✕ — leave the camera. A clip being recorded is stopped and saved first.
  els.btnClose.addEventListener("click", () => {
    const my = session;
    if (my?.recording) stopRecording(my, { reason: "user" });
    teardownSession();
    showScreen("start");
    refreshLibraryBadges();
  });

  // The big button: photo in Photo mode; start/stop recording otherwise.
  els.btnRecord.addEventListener("click", () => {
    const my = session;
    if (!my?.running) return;
    voice.unlock();
    if (my.countdown) return cancelCountdown(my, { byUser: true });
    if (settings.mode === "photo") return capturePhoto(my);
    if (my.recording) return stopRecording(my, { reason: "user" });
    startRecording(my, { auto: false });
  });

  els.countdown.addEventListener("click", () => {
    if (session?.countdown) cancelCountdown(session, { byUser: true });
  });

  els.setAuto.addEventListener("change", () => {
    const my = session;
    settings.autoRecord = els.setAuto.checked;
    store.set("autorec", settings.autoRecord ? "1" : "0");
    if (my) {
      if (!settings.autoRecord && my.countdown) cancelCountdown(my);
      if (settings.autoRecord) {
        my.autoArmed = true;
        my.autoDisarmGray = null;
        my.lastResultOk = false; // take a fresh look so it can fire soon
      }
      showToast(settings.autoRecord ? "autoOn" : "autoOff", { timeout: 3000 });
    }
  });

  els.btnLibrary.addEventListener("click", () => openRecordings());

  els.setGrid.addEventListener("change", () => {
    settings.grid = els.setGrid.checked;
    store.set("grid", settings.grid ? "1" : "0");
    els.grid.classList.toggle("is-hidden", !settings.grid);
  });

  els.btnFlip.addEventListener("click", flipCamera);

  els.modeButtons.forEach((button) => button.addEventListener("click", () => setMode(button.dataset.mode)));

  // Swipe left/right on the picture to change mode, like a phone camera.
  let swipe = null;
  els.stage.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button, .cam-settings")) return;
    swipe = { x: event.clientX, y: event.clientY, t: performance.now() };
  });
  els.stage.addEventListener("pointerup", (event) => {
    const start = swipe;
    swipe = null;
    if (!start || performance.now() - start.t > 700) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) nextMode(dx < 0 ? 1 : -1);
  });
  els.stage.addEventListener("pointercancel", () => (swipe = null));
}

// ===========================================================================
// Page-level events
// ===========================================================================

document.addEventListener("visibilitychange", () => {
  const my = session;
  if (!my?.running) return;
  if (document.hidden) {
    voice.stop();
    // Phones stop the camera in the background: finish and save the clip now.
    if (my.recording) stopRecording(my, { reason: "interrupted" });
    if (my.countdown) cancelCountdown(my);
    return;
  }
  // Back in the foreground.
  requestWakeLock(my);
  mic.prepare();
  if (my.videoTrack?.readyState === "ended") onVideoTrackEnded();
  else if (torchWanted() || settings.night) tuneCamera(my);
  if (!my.suspended) schedule(my, 300);
});

// The phone was turned: the camera picture turns with it. Take a fresh look.
const portraitQuery = window.matchMedia?.("(orientation: portrait)");
portraitQuery?.addEventListener?.("change", () => {
  const my = session;
  if (!my?.running) return;
  my.lastResultOk = false;
  my.lastSentGray = null;
  if (my.holding) leaveHoldQuietly(my);
});

window.addEventListener("offline", () => {
  if (session?.running && settings.tips) showToast("offline", { sticky: true });
});

window.addEventListener("online", () => {
  const my = session;
  if (!my?.running) return;
  clearStickyToast(my);
  my.failures = 0;
  schedule(my, 200);
});

// Keep the picture filling the screen: rotation, browser bars, camera switch.
new ResizeObserver(fitToStage).observe(els.stage);
els.video.addEventListener("loadedmetadata", fitToStage);
els.video.addEventListener("resize", fitToStage);

// Release the camera when the page goes away.
window.addEventListener("pagehide", teardownSession);

// ===========================================================================
// Boot
// ===========================================================================

renderIcons();
initStartScreen();
initSheets();
initLiveControls();
initLibraryUI({
  tr,
  lang: () => settings.lang,
  showScreen,
  onExit: onLibraryExit,
});
initAccount({ showScreen, lang: () => settings.lang }); // first visit: shows the welcome screen
resetLiveScreen();
applyLanguage();
refreshLibraryBadges();
initInstall();
