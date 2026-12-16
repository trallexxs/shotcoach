/**
 * "My recordings" screens: the list of saved clips and the player.
 *
 * Player actions:
 *   - Save to phone: iPhone → share sheet ("Save Video" puts it in Photos);
 *                    elsewhere → downloads the file (Android: Downloads / Gallery).
 *   - Share:         the system share sheet, where supported (not on iPhone,
 *                    where "Save to phone" already opens it).
 *   - Delete:        removes the clip from this phone, after a confirmation.
 */

import * as library from "./library.js";
import { applyTranslations } from "./i18n.js";
import { extensionFor } from "./recorder.js";

const $ = (id) => document.getElementById(id);

const els = {
  libraryScreen: $("screen-library"),
  libraryBack: $("btn-library-back"),
  libraryInfo: $("library-info"),
  libraryGrid: $("library-grid"),
  libraryEmpty: $("library-empty"),
  libraryError: $("library-error"),

  playerScreen: $("screen-player"),
  playerBack: $("btn-player-back"),
  playerTitle: $("player-title"),
  playerVideo: $("player-video"),
  playerPhoto: $("player-photo"),
  playerMeta: $("player-meta"),
  playerWarning: $("player-warning"),
  playerStatus: $("player-status"),
  playerHint: $("player-hint"),
  btnSave: $("btn-save-phone"),
  btnShare: $("btn-share"),
  btnDelete: $("btn-delete"),

  camLibThumb: $("lib-thumb"),
  camLibIcon: $("lib-icon"),
  camLibCount: $("lib-count"),
  startLibCount: $("start-lib-count"),
};

/** Set by initLibraryUI: { tr(key), lang(), showScreen(name), onExit(returnTo) } */
let ctx = null;
let returnTo = "start";
let clips = [];
/** The clip open in the player: { meta, blob, url, unsaved } */
let current = null;
let statusTimer = null;

/** Photos and videos share the same list. */
const isPhoto = (meta) => meta?.kind === "photo" || String(meta?.mimeType || "").startsWith("image/");

const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function initLibraryUI(options) {
  ctx = options;

  els.libraryBack.addEventListener("click", () => ctx.onExit(returnTo));
  els.libraryGrid.addEventListener("click", (event) => {
    const card = event.target.closest("[data-id]");
    if (card) openSaved(card.dataset.id);
  });

  els.playerBack.addEventListener("click", backFromPlayer);
  els.btnSave.addEventListener("click", saveToPhone);
  els.btnShare.addEventListener("click", shareClip);
  els.btnDelete.addEventListener("click", deleteCurrent);
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

/** Opens the list. `returnTo` is the screen the back button goes to. */
export async function openLibrary({ returnTo: target } = {}) {
  if (target) returnTo = target;
  applyTranslations(ctx.lang(), els.libraryScreen);
  ctx.showScreen("library");
  await renderList();
}

async function renderList() {
  let failed = false;
  try {
    clips = await library.listClips();
  } catch (error) {
    console.error("[shotcoach] library", error);
    clips = [];
    failed = true;
  }

  els.libraryGrid.replaceChildren(...clips.map(clipCard));
  els.libraryEmpty.hidden = failed || clips.length > 0;
  els.libraryError.hidden = !failed;
  const total = clips.reduce((sum, clip) => sum + (clip.size || 0), 0);
  els.libraryInfo.textContent = clips.length ? `${clips.length} · ${formatSize(total)}` : "";
  updateBadges(clips);
}

function clipCard(clip) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "clip-card";
  card.dataset.id = clip.id;

  const thumb = document.createElement("span");
  thumb.className = "clip-thumb";
  if (clip.thumb) {
    const img = document.createElement("img");
    img.src = clip.thumb;
    img.alt = "";
    img.loading = "lazy";
    thumb.append(img);
  }
  const photo = isPhoto(clip);
  const duration = document.createElement("span");
  duration.className = photo ? "clip-dur clip-kind" : "clip-dur";
  duration.textContent = photo ? ctx.tr("photo") : formatDuration(clip.durationMs);
  thumb.append(duration);

  const date = document.createElement("span");
  date.className = "clip-date";
  date.textContent = formatDate(clip.createdAt);

  card.append(thumb, date);
  card.setAttribute("aria-label", `${formatDate(clip.createdAt)}, ${photo ? ctx.tr("photo") : formatDuration(clip.durationMs)}`);
  return card;
}

/** Updates the clip count on the start screen and the thumbnail on the camera screen. */
export async function refreshLibraryBadges() {
  try {
    updateBadges(await library.listClips());
  } catch {
    updateBadges([]);
  }
}

function updateBadges(list) {
  const count = list.length;
  els.startLibCount.textContent = count ? String(count) : "";
  els.startLibCount.hidden = !count;
  els.camLibCount.textContent = String(count);
  els.camLibCount.hidden = !count;
  const latest = list[0];
  if (latest?.thumb) {
    els.camLibThumb.src = latest.thumb;
    els.camLibThumb.hidden = false;
    els.camLibIcon.hidden = true;
  } else {
    els.camLibThumb.removeAttribute("src");
    els.camLibThumb.hidden = true;
    els.camLibIcon.hidden = false;
  }
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

async function openSaved(id) {
  const meta = clips.find((clip) => clip.id === id);
  if (!meta) return;
  let blob = null;
  try {
    blob = await library.getVideo(id);
  } catch (error) {
    console.error("[shotcoach] library", error);
  }
  if (!blob) {
    els.libraryError.hidden = false;
    return;
  }
  showPlayer({ meta, blob, unsaved: false });
}

/**
 * Opens a clip that could NOT be stored in the app (e.g. storage full), so the
 * user can still save it to the phone.
 */
export function openUnsavedClip(clip, { returnTo: target } = {}) {
  if (target) returnTo = target;
  showPlayer({
    meta: { id: null, createdAt: Date.now(), kind: clip.kind || "video", mimeType: clip.mimeType, durationMs: clip.durationMs || 0, size: clip.blob.size },
    blob: clip.blob,
    unsaved: true,
  });
}

function showPlayer(clip) {
  releasePlayer();
  current = { ...clip, url: URL.createObjectURL(clip.blob) };

  applyTranslations(ctx.lang(), els.playerScreen);
  els.playerTitle.textContent = formatDate(clip.meta.createdAt);
  const photo = isPhoto(clip.meta);
  const parts = [formatSize(clip.meta.size), extensionFor(clip.meta.mimeType).toUpperCase()];
  if (!photo) parts.unshift(formatDuration(clip.meta.durationMs));
  els.playerMeta.textContent = parts.join(" · ");
  els.playerWarning.hidden = !clip.unsaved;
  els.btnDelete.hidden = clip.unsaved;
  els.btnShare.hidden = isIOS() || !canShareFile(fileFor(current));
  els.playerHint.textContent = ctx.tr(photo ? "iosSaveHintPhoto" : "iosSaveHint");
  els.playerHint.hidden = !isIOS();
  setPlayerStatus("");

  els.playerVideo.hidden = photo;
  els.playerPhoto.hidden = !photo;
  if (photo) els.playerPhoto.src = current.url;
  else els.playerVideo.src = current.url;
  ctx.showScreen("player");
}

function backFromPlayer() {
  if (current?.unsaved && !window.confirm(ctx.tr("leaveUnsaved"))) return;
  const wasUnsaved = current?.unsaved;
  releasePlayer();
  if (wasUnsaved) ctx.onExit(returnTo);
  else openLibrary();
}

/** Stops playback and frees the object URL. */
function releasePlayer() {
  els.playerVideo.pause();
  els.playerVideo.removeAttribute("src");
  els.playerVideo.load();
  els.playerPhoto.removeAttribute("src");
  if (current?.url) URL.revokeObjectURL(current.url);
  current = null;
}

function fileFor(clip) {
  const d = new Date(clip.meta.createdAt);
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const type = clip.meta.mimeType || clip.blob.type || (isPhoto(clip.meta) ? "image/jpeg" : "video/mp4");
  return new File([clip.blob], `ShotCoach_${stamp}.${extensionFor(type)}`, { type });
}

function canShareFile(file) {
  try {
    return Boolean(navigator.canShare?.({ files: [file] }));
  } catch {
    return false;
  }
}

async function saveToPhone() {
  if (!current) return;
  const file = fileFor(current);
  if (isIOS() && canShareFile(file)) {
    // iPhone: the share sheet has "Save Video", which puts it in Photos.
    try {
      await navigator.share({ files: [file] });
      markSavedIfUnsaved();
      return;
    } catch (error) {
      if (error?.name === "AbortError") return; // user closed the sheet
      // Fall through to a download.
    }
  }
  download(file);
  setPlayerStatus(ctx.tr("downloadStarted"));
  markSavedIfUnsaved();
}

async function shareClip() {
  if (!current) return;
  const file = fileFor(current);
  try {
    await navigator.share({ files: [file], title: "ShotCoach" });
  } catch (error) {
    if (error?.name !== "AbortError") setPlayerStatus(ctx.tr("shareFailed"));
  }
}

function download(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Once an unsaved clip has been handed to the phone, leaving no longer needs a warning. */
function markSavedIfUnsaved() {
  if (current?.unsaved) {
    current.unsaved = false;
    current.handedOff = true;
    els.playerWarning.hidden = true;
  }
}

async function deleteCurrent() {
  if (!current?.meta.id) return;
  if (!window.confirm(ctx.tr("deleteConfirm"))) return;
  try {
    await library.deleteClip(current.meta.id);
  } catch (error) {
    console.error("[shotcoach] delete", error);
    setPlayerStatus(ctx.tr("deleteFailed"));
    return;
  }
  releasePlayer();
  await openLibrary();
}

function setPlayerStatus(text) {
  clearTimeout(statusTimer);
  els.playerStatus.textContent = text;
  if (text) statusTimer = setTimeout(() => (els.playerStatus.textContent = ""), 5000);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function formatDuration(ms) {
  const total = Math.max(0, Math.round((ms || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatSize(bytes) {
  const mb = (bytes || 0) / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round((bytes || 0) / 1024))} KB`;
}

const LOCALES = { en: "en-GB", ru: "ru-RU", uz: "uz-Latn-UZ" };

// Browsers format Uzbek dates badly (e.g. "M12 10"), so Uzbek is done by hand.
const UZ_MONTHS = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"];

function formatDate(timestamp) {
  if (ctx?.lang() === "uz") {
    const d = new Date(timestamp);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getDate()}-${UZ_MONTHS[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const options = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
  try {
    return new Intl.DateTimeFormat(LOCALES[ctx?.lang()] || "en-GB", options).format(timestamp);
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}
