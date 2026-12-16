/**
 * Account: use ShotCoach as a guest or with an email account.
 *
 * - First visit: the welcome screen asks "Continue as guest" or email
 *   (sign in / create account). The choice is remembered on this device.
 * - Guests are identified by a random device id (no personal data).
 * - Email users get a sign-in token from the server (90 days).
 * - For the admin page we count each entry to the website ("visit") and the
 *   time the website is open on screen (sent about once a minute).
 */

import { t } from "./i18n.js";

const $ = (id) => document.getElementById(id);
const ACCOUNT_KEY = "shotcoach.account";
const DEVICE_KEY = "shotcoach.device";
const VISIT_FLAG = "shotcoach.visit"; // sessionStorage: one visit per browser session
const HEARTBEAT_MS = 60_000;
const NEW_VISIT_AFTER_MS = 30 * 60_000; // away this long → coming back counts as a new visit

const storage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* private mode */
    }
  },
};

const randomId = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Random anonymous id for this device (used for guests and device counts). */
export const DEVICE_ID = (() => {
  const saved = storage.get(DEVICE_KEY);
  if (saved && /^[A-Za-z0-9-]{8,64}$/.test(saved)) return saved;
  const id = randomId();
  storage.set(DEVICE_KEY, id);
  return id;
})();

/** { type: "guest" } | { type: "email", email, token } | null (not chosen yet) */
let account = (() => {
  try {
    const parsed = JSON.parse(storage.get(ACCOUNT_KEY) || "null");
    if (parsed?.type === "guest") return { type: "guest" };
    if (parsed?.type === "email" && parsed.token && parsed.email) return parsed;
  } catch {
    /* ignore */
  }
  return null;
})();

const save = () => storage.set(ACCOUNT_KEY, account ? JSON.stringify(account) : null);

export const getAccount = () => account;

function authHeaders() {
  return account?.type === "email" ? { Authorization: `Bearer ${account.token}` } : {};
}

/** Fire-and-forget event to the server (never blocks or breaks the app). */
export function postEvent(type, extra = {}) {
  try {
    fetch("/api/event", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      keepalive: true,
      body: JSON.stringify({ type, deviceId: DEVICE_ID, ...extra }),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Visits and time on the website
// ---------------------------------------------------------------------------

let tracking = false;
let visibleSince = null;
let pendingMs = 0;
let hiddenAt = null;

function countVisit() {
  postEvent("visit");
  try {
    sessionStorage.setItem(VISIT_FLAG, "1");
  } catch {
    /* ignore */
  }
}

function accumulate() {
  if (visibleSince != null) {
    pendingMs += Date.now() - visibleSince;
    visibleSince = document.hidden ? null : Date.now();
  }
}

function flushTime() {
  accumulate();
  const seconds = Math.floor(pendingMs / 1000);
  if (seconds >= 1) {
    pendingMs -= seconds * 1000;
    postEvent("heartbeat", { seconds: Math.min(seconds, 300) });
  }
}

function startTracking() {
  if (tracking) return;
  tracking = true;
  let alreadyCounted = false;
  try {
    alreadyCounted = sessionStorage.getItem(VISIT_FLAG) === "1";
  } catch {
    /* ignore */
  }
  if (!alreadyCounted) countVisit();
  if (!document.hidden) visibleSince = Date.now();

  setInterval(() => {
    if (!document.hidden) flushTime();
  }, HEARTBEAT_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      flushTime();
      visibleSince = null;
      hiddenAt = Date.now();
    } else {
      if (hiddenAt && Date.now() - hiddenAt > NEW_VISIT_AFTER_MS) countVisit();
      hiddenAt = null;
      visibleSince = Date.now();
    }
  });
  window.addEventListener("pagehide", flushTime);
}

// ---------------------------------------------------------------------------
// Welcome screen + account line on the start screen
// ---------------------------------------------------------------------------

let ui = null; // { showScreen, lang() }
let mode = "login"; // "login" | "signup"

/** Text in the current app language. */
const tr = (key, vars) => t(ui?.lang?.() || "en", key, vars);

/** Errors are kept as a key, so they can be re-translated if the language changes. */
let errorKey = "";

export function initAccount({ showScreen, lang }) {
  ui = { showScreen, lang };

  $("btn-guest").addEventListener("click", () => {
    const before = identity();
    if (account?.type === "email") logoutQuietly();
    account = { type: "guest" };
    save();
    renderAccountLine();
    enterAs(before);
    showScreen("start");
  });

  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.authMode));
  });

  $("auth-form").addEventListener("submit", onSubmit);

  $("btn-show-auth").addEventListener("click", () => showAuthPanel(!isAuthPanelOpen()));

  $("btn-account").addEventListener("click", () => {
    if (account?.type === "email") {
      logoutQuietly();
      account = null;
      save();
      renderAccountLine();
      openWelcome({ message: "signedOut" });
    } else {
      openWelcome({ mode: "login" });
    }
  });

  setMode("login");
  renderAccountLine();

  if (!account) {
    openWelcome();
  } else {
    startTracking();
    if (account.type === "email") verifySession();
  }
}

/** "guest", "e:<email>" or "none" — who visits are credited to. */
const identity = () => (!account ? "none" : account.type === "email" ? `e:${account.email}` : "guest");

/** Starts counting; if someone switched identity mid-session, that's a new visit for the new identity. */
function enterAs(previousIdentity) {
  if (tracking) {
    if (previousIdentity !== identity()) countVisit();
  } else {
    startTracking();
  }
}

const isAuthPanelOpen = () => !$("auth-panel").hidden;

/** The email form stays folded away until someone asks for it. */
function showAuthPanel(open) {
  $("auth-panel").hidden = !open;
  $("btn-show-auth").setAttribute("aria-expanded", String(open));
  $("btn-show-auth").dataset.i18n = open ? "hideSignIn" : "haveAccount";
  $("btn-show-auth").textContent = tr($("btn-show-auth").dataset.i18n);
  if (open) setTimeout(() => $("auth-email").focus({ preventScroll: true }), 50);
}

function openWelcome({ mode: wanted, message = "" } = {}) {
  if (wanted) setMode(wanted);
  showError(message);
  showAuthPanel(Boolean(wanted || message));
  ui.showScreen("welcome");
}

function setMode(next) {
  mode = next === "signup" ? "signup" : "login";
  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.setAttribute("aria-checked", String(button.dataset.authMode === mode));
  });
  const signup = mode === "signup";
  $("auth-submit").textContent = tr(signup ? "createAccount" : "signIn");
  $("signup-fields").hidden = !signup;
  $("auth-email-label").textContent = tr(signup ? "email" : "emailOrUsername");
  $("auth-email").type = signup ? "email" : "text";
  $("auth-email").setAttribute("autocomplete", signup ? "email" : "username");
  $("auth-password").setAttribute("autocomplete", signup ? "new-password" : "current-password");
  $("auth-password-hint").hidden = !signup;
  showError("");
}

/** Shows an error. `key` is a text key; a plain server message is shown as is. */
function showError(key) {
  errorKey = key || "";
  $("auth-error").textContent = errorKey ? tr(errorKey) : "";
  $("auth-error").hidden = !errorKey;
}

/** Re-applies every text this module sets itself (called when the language changes). */
export function refreshAccountTexts() {
  if (!ui) return;
  const signup = mode === "signup";
  $("auth-submit").textContent = tr(signup ? "createAccount" : "signIn");
  $("auth-email-label").textContent = tr(signup ? "email" : "emailOrUsername");
  $("btn-show-auth").textContent = tr(isAuthPanelOpen() ? "hideSignIn" : "haveAccount");
  if (errorKey) $("auth-error").textContent = tr(errorKey);
  renderAccountLine();
}

async function onSubmit(event) {
  event.preventDefault();
  const email = $("auth-email").value.trim();
  const password = $("auth-password").value;
  const username = $("auth-username").value.trim().toLowerCase().replace(/^@/, "");
  const name = $("auth-name").value.trim();
  if (mode === "signup") {
    if (!/^[a-z0-9_.]{3,20}$/.test(username) || username.startsWith("guest")) {
      return showError("authUsername");
    }
    if (!email || !password) return showError("authEmailPassword");
    if (password.length < 8) return showError("authPasswordShort");
  } else if (!email || !password) {
    return showError("authLoginMissing");
  }

  const payload =
    mode === "signup" ? { action: "signup", username, name, email, password } : { action: "login", login: email, password };

  $("auth-submit").disabled = true;
  showError("");
  try {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.token) {
      const code = data?.error?.code;
      // Translate known server errors; otherwise a generic message in the app language.
      showError(code && t("en", `auth_${code}`) !== `auth_${code}` ? `auth_${code}` : "authGeneric");
      return;
    }
    const before = identity();
    account = { type: "email", email: data.user.email, username: data.user.username || "", token: data.token };
    save();
    $("auth-password").value = "";
    renderAccountLine();
    enterAs(before);
    ui.showScreen("start");
  } catch {
    showError("authOffline");
  } finally {
    $("auth-submit").disabled = false;
  }
}

/** Checks the saved sign-in is still valid; if not, asks to sign in again. */
async function verifySession() {
  try {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ action: "me" }),
    });
    if (response.status === 401) {
      account = null;
      save();
      renderAccountLine();
      openWelcome({ mode: "login", message: "auth_signed_out" });
    }
  } catch {
    /* offline: keep the saved sign-in */
  }
}

function logoutQuietly() {
  if (account?.type !== "email") return;
  fetch("/api/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ action: "logout" }),
    keepalive: true,
  }).catch(() => {});
}

function renderAccountLine() {
  const label = $("account-label");
  const button = $("btn-account");
  if (account?.type === "email") {
    label.textContent = tr("signedInAs", { name: account.username ? `@${account.username}` : account.email });
    button.textContent = tr("signOut");
  } else {
    label.textContent = tr("usingGuest");
    button.textContent = tr("signIn");
  }
}
