/**
 * ShotCoach Admin — a separate control panel for the owner.
 *
 * Sign in with the admin email + password. Sections (sidebar):
 *   Dashboard · Users · Analytics · Activity monitoring · Trash · Settings · Help
 *
 * Every number comes from the server (POST /api/admin "overview"), i.e. from
 * real app usage. Nothing is estimated or filled in; empty means "nothing yet".
 */

const $ = (id) => document.getElementById(id);
const TOKEN_KEY = "shotcoach.adminToken";
const EMAIL_KEY = "shotcoach.adminEmail";
const REFRESH_MS = 60_000;

// ---------------------------------------------------------------------------
// Icons (inline SVG, inherit currentColor)
// ---------------------------------------------------------------------------

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICONS = {
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7c1.7 0 3.2-.4 4.5-1"/>'),
  dashboard: svg('<path d="M3 13a9 9 0 1 1 18 0"/><path d="M12 13l4-4"/><circle cx="12" cy="13" r="1.5"/>'),
  users: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 13.8c2 .8 3.5 3 3.5 6.2"/>'),
  chart: svg('<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7"/><path d="M12 17h.01"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  refresh: svg('<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  userPlus: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5"/><path d="M19 8v6M16 11h6"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>'),
  login: svg('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/>'),
  shield: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'),
  restore: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  key: svg('<circle cx="7.5" cy="15.5" r="4.5"/><path d="M11 12l9-9M17 6l3 3"/>'),
  alert: svg('<path d="M12 3l10 18H2z"/><path d="M12 10v5"/><path d="M12 18h.01"/>'),
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
};

function drawIcons(root = document) {
  root.querySelectorAll("[data-ico]").forEach((el) => {
    el.innerHTML = ICONS[el.dataset.ico] || "";
  });
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const nf = new Intl.NumberFormat();
const fmt = (n) => nf.format(Math.round(n || 0));

/** 45s · 12m 30s · 2h 05m */
function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${fmt(h)}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

function relativeTime(ts) {
  if (!ts) return "—";
  const min = Math.round((Date.now() - ts) / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return shortDateTime(ts);
}

const shortDate = (ts) => (ts ? new Date(ts).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "—");
const shortDateTime = (ts) =>
  ts ? new Date(ts).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const fullDateTime = (ts) =>
  ts ? new Date(ts).toLocaleString([], { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const parseDay = (date) => new Date(`${date}T12:00:00`);
const dayShort = (date) => parseDay(date).toLocaleDateString([], { day: "numeric", month: "short" });
const dayLong = (date) => parseDay(date).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
const userId = (u) => (u.num ? `#${u.num}` : "—");
const userTitle = (u) => (u.username ? `@${u.username}` : u.type === "email" ? u.email : "Guest");

const LANG_NAMES = { en: "English", ru: "Russian", uz: "Uzbek" };
const TYPE_NAMES = {
  cinematic_broll: "Cinematic B-roll",
  workout: "Workout / Fitness",
  talking: "Talking to camera",
  product: "Product shot",
  portrait: "Portrait",
  walking: "Walking shot",
  custom: "Custom",
};
const ERROR_NAMES = {
  ai_busy: "AI busy (temporary)",
  rate_limited: "Too many requests per minute",
  daily_limit: "Daily free limit used up",
  bad_api_key: "API key invalid",
  missing_api_key: "API key missing",
  upstream_error: "AI service error",
  upstream_unreachable: "Couldn't reach the AI",
  bad_ai_response: "AI reply unreadable",
  refused: "AI declined a frame",
  bad_request: "Bad request from app",
  server_error: "Server error",
};

// ---------------------------------------------------------------------------
// State + API
// ---------------------------------------------------------------------------

let token = sessionStorage.getItem(TOKEN_KEY) || "";
let data = null;
let refreshTimer = null;

async function api(action, payload = {}, { auth = true } = {}) {
  const response = await fetch("/api/admin", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) },
    cache: "no-store",
    body: JSON.stringify({ action, ...payload }),
  });
  const json = await response.json().catch(() => null);
  if (response.status === 401 && auth) {
    signOut("Your session ended. Please sign in again.");
    throw new Error("signed_out");
  }
  if (!response.ok) throw new Error(json?.error?.message || `Server error (${response.status})`);
  return json;
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function showLogin(message = "") {
  clearInterval(refreshTimer);
  $("view-app").hidden = true;
  $("view-login").hidden = false;
  $("login-error").textContent = message;
  $("login-error").hidden = !message;
  $("login-email").value = sessionStorage.getItem(EMAIL_KEY) || $("login-email").value;
  ($("login-email").value ? $("login-password") : $("login-email")).focus();
}

function signOut(message = "") {
  token = "";
  data = null;
  sessionStorage.removeItem(TOKEN_KEY);
  closeDrawer();
  closeModal();
  showLogin(message);
}

$("toggle-password").addEventListener("click", () => {
  const input = $("login-password");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("toggle-password").setAttribute("aria-label", show ? "Hide password" : "Show password");
  $("toggle-password").querySelector(".ico").innerHTML = show ? ICONS.eyeOff : ICONS.eye;
});

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = $("login-email").value.trim();
  const password = $("login-password").value;
  if (!email || !password) {
    showLogin("Enter your admin email and password.");
    return;
  }
  $("btn-login").disabled = true;
  try {
    const result = await api("login", { email, password }, { auth: false });
    token = result.token;
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(EMAIL_KEY, result.email);
    $("login-password").value = "";
    await load();
  } catch (error) {
    showLogin(error.message === "Failed to fetch" ? "Can't reach the server. Check your connection." : error.message);
  } finally {
    $("btn-login").disabled = false;
  }
});

$("btn-logout").addEventListener("click", () => signOut());

// ---------------------------------------------------------------------------
// Loading + navigation
// ---------------------------------------------------------------------------

async function load() {
  if (!token) return showLogin();
  $("btn-refresh").disabled = true;
  try {
    data = await api("overview");
  } catch (error) {
    if (error.message === "signed_out") return;
    const message = error.message === "Failed to fetch" ? "Can't reach the server. Check your connection." : error.message;
    if (!data) showLogin(message);
    else toast(`Offline — showing the last numbers`);
    return;
  } finally {
    $("btn-refresh").disabled = false;
  }
  $("view-login").hidden = true;
  $("view-app").hidden = false;
  renderAll();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (!document.hidden && $("modal").hidden && $("drawer").hidden) load();
  }, REFRESH_MS);
}

$("btn-refresh").addEventListener("click", () => load());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && token && data) load();
});

const PAGES = ["dashboard", "users", "analytics", "activity", "trash", "settings", "help"];
const SUBTITLES = {
  dashboard: "Today at a glance",
  users: "Every guest and email user",
  analytics: "Time spent and usage over time",
  activity: "Sign-ups, sign-ins, admin actions and problems",
  trash: "Removed users — restore or delete forever",
  settings: "Limits and admin account",
  help: "How the admin panel works",
};

function currentPage() {
  const page = location.hash.replace("#", "");
  return PAGES.includes(page) ? page : "dashboard";
}

function showPage() {
  const page = currentPage();
  for (const name of PAGES) $(`page-${name}`).hidden = name !== page;
  document.querySelectorAll(".side-nav a").forEach((a) => a.classList.toggle("is-active", a.dataset.page === page));
  $("page-title").textContent = $(`page-${page}`).dataset.title;
  $("page-sub").textContent = SUBTITLES[page];
  closeSidebar();
  if (data) renderCharts(); // charts measure their width, so draw when visible
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", showPage);

$("btn-menu").addEventListener("click", () => {
  $("sidebar").classList.add("is-open");
  $("scrim").hidden = false;
});
$("scrim").addEventListener("click", closeSidebar);
function closeSidebar() {
  $("sidebar").classList.remove("is-open");
  $("scrim").hidden = true;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderAll() {
  const users = data.users || { list: [], trash: [], guests: 0, emails: 0 };
  $("admin-email").textContent = data.admin?.email || "";
  $("nav-users").textContent = fmt((users.list || []).length);
  const trashCount = (users.trash || []).length;
  $("nav-trash").textContent = String(trashCount);
  $("nav-trash").hidden = !trashCount;
  $("updated").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  const notice = $("notice");
  if (!data.enabled) {
    notice.hidden = false;
    notice.innerHTML = `<h3>The database isn't connected</h3>
      Users and stats can't be shown until it is:
      <ol><li>Vercel → <b>shotcoach</b> → <b>Storage</b> → your Upstash database → <b>Connect Project</b> → <b>shotcoach</b>.</li><li>Redeploy.</li></ol>`;
  } else if (data.error) {
    notice.hidden = false;
    notice.textContent = data.error;
  } else {
    notice.hidden = true;
  }

  renderDashboard(users);
  renderUsers(users);
  renderAnalytics(users);
  renderActivity();
  renderTrash(users);
  renderSettings();
  showPage();
}

function kpis(container, items) {
  container.replaceChildren(
    ...items.map(({ label, value, sub }) => {
      const tile = document.createElement("div");
      tile.className = "kpi";
      tile.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div><div class="kpi-sub"></div>';
      tile.children[0].textContent = label;
      tile.children[1].textContent = value;
      tile.children[2].textContent = sub || "";
      return tile;
    }),
  );
}

const days = () => data.daily || [];
const sumDays = (list, key) => list.reduce((total, day) => total + (day[key] || 0), 0);
const sumUsers = (list, key) => list.reduce((total, u) => total + (u[key] || 0), 0);

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// --- Dashboard ---------------------------------------------------------------

function renderDashboard(users) {
  const all = days();
  const today = all[all.length - 1] || {};
  const list = users.list || [];
  const since24h = Date.now() - 86_400_000;
  const signups24h = (data.activity || []).filter((a) => a.kind === "signup" && a.t >= since24h).length;

  kpis($("kpi-today"), [
    { label: "Visits", value: fmt(today.visits), sub: `${fmt(today.visitsEmail)} email · ${fmt(today.visitsGuest)} guest` },
    { label: "People", value: fmt(today.visitors), sub: `New accounts in last 24 h: ${fmt(signups24h)}` },
    {
      label: "Time on site",
      value: formatDuration(today.seconds),
      sub: today.visits ? `Avg ${formatDuration((today.seconds || 0) / today.visits)} per visit` : "No visits yet today",
    },
    {
      label: "AI tips · videos",
      value: `${fmt(today.calls)} · ${fmt(today.clips)}`,
      sub: today.calls ? `${fmt(today.errorCount)} problems · avg reply ${((today.avgMs || 0) / 1000).toFixed(1)}s` : "No AI tips yet today",
    },
  ]);

  kpis($("kpi-total"), [
    { label: "Users", value: fmt(users.emails + users.guests), sub: `${plural(users.emails, "email account", "email accounts")} · ${plural(users.guests, "guest", "guests")}` },
    { label: "Visits", value: fmt(sumUsers(list, "visits")), sub: "By current users (deleted not counted)" },
    {
      label: "Time on site",
      value: formatDuration(sumUsers(list, "seconds")),
      sub: list.length ? `By current users · avg ${formatDuration(sumUsers(list, "seconds") / list.length)} each` : "No users yet",
    },
    { label: "AI tips · videos", value: `${fmt(data.totals?.calls)} · ${fmt(data.totals?.clips)}`, sub: "Since stats began" },
  ]);

  renderQuota(data.quota);
  renderActivityList($("dash-activity"), mergedActivity().slice(0, 6), { compact: true });
}

function renderQuota(quota = {}) {
  const used = quota.usedToday || 0;
  const limit = quota.dailyLimit || 0;
  const body = $("quota-body");
  if (quota.resetsAt) {
    const resetAt = new Date(quota.resetsAt);
    const mins = Math.max(0, Math.round((resetAt - Date.now()) / 60_000));
    $("quota-reset").textContent = `Resets in ${Math.floor(mins / 60)} h ${mins % 60} min (${resetAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
  }
  if (!limit) {
    body.innerHTML = '<p class="quota-numbers"><b></b> requests used since the last reset</p><p class="muted small">Set your daily limit in Settings to see how close you are.</p>';
    body.querySelector("b").textContent = fmt(used);
    return;
  }
  const pct = Math.min(100, Math.round((used / limit) * 100));
  body.innerHTML = `<p class="quota-numbers"><b></b> of <span></span> used (<span></span>%)</p>
    <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="${limit}" aria-valuenow="${used}" aria-label="Free AI limit used"><div class="meter-fill"></div></div>
    <p class="quota-state"></p>`;
  body.querySelector("b").textContent = fmt(used);
  const spans = body.querySelectorAll(".quota-numbers span");
  spans[0].textContent = fmt(limit);
  spans[1].textContent = String(pct);
  const fill = body.querySelector(".meter-fill");
  fill.style.width = `${pct}%`;
  fill.classList.toggle("is-warn", pct >= 80 && pct < 100);
  fill.classList.toggle("is-full", pct >= 100);
  body.querySelector(".quota-state").textContent =
    pct >= 100 ? "⛔ Limit reached — AI tips pause until the reset." : pct >= 80 ? "⚠️ Getting close to today's limit." : `✓ ${fmt(limit - used)} requests left today.`;
}

// --- Users -------------------------------------------------------------------

let userFilter = "all";
let userSearch = "";
let userSort = "lastSeen";
const USERS_SHOWN = 200;

document.querySelectorAll("[data-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    userFilter = button.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-checked", String(b === button)));
    renderUsers(data?.users);
  });
});
$("users-search").addEventListener("input", (event) => {
  userSearch = event.target.value.trim().toLowerCase().replace(/^[@#]/, "");
  renderUsers(data?.users);
});
$("users-sort").addEventListener("change", (event) => {
  userSort = event.target.value;
  renderUsers(data?.users);
});

function matchesSearch(u, q) {
  if (!q) return true;
  return [String(u.num || ""), u.username, u.name.toLowerCase(), u.email].some((field) => field && field.includes(q));
}

function renderUsers(users) {
  if (!users) return;
  const list = users.list || [];
  const todayStart = startOfToday();
  kpis($("kpi-users"), [
    { label: "Email accounts", value: fmt(users.emails), sub: "Signed up with email" },
    { label: "Guests", value: fmt(users.guests), sub: "Used without an account" },
    { label: "Active today", value: fmt(list.filter((u) => (u.lastSeen || 0) >= todayStart).length), sub: "Visited since midnight" },
  ]);

  const rows = list
    .filter((u) => (userFilter === "all" || u.type === userFilter) && matchesSearch(u, userSearch))
    .sort((a, b) => (b[userSort] || 0) - (a[userSort] || 0));

  const wrap = $("users-table");
  wrap.replaceChildren();
  if (!rows.length) {
    wrap.innerHTML = `<p class="empty">${list.length ? "No users match." : "Nobody has visited yet."}</p>`;
    return;
  }

  const table = document.createElement("table");
  table.className = "table";
  table.innerHTML = `<thead><tr><th>ID</th><th>User</th><th>Sign-in</th><th class="num">Visits</th>
    <th class="num">Time on site</th><th>Last visit</th><th>Joined</th><th></th></tr></thead>`;
  const tbody = document.createElement("tbody");
  for (const u of rows.slice(0, USERS_SHOWN)) {
    const tr = document.createElement("tr");
    tr.className = "clickable";
    tr.innerHTML = `<td class="uid"></td><td class="who"><span class="who-main"></span><span class="who-sub"></span></td>
      <td><span class="badge"></span></td><td class="num"></td><td class="num"></td><td></td><td></td>
      <td><div class="row-actions"><button type="button" class="icon-btn danger" aria-label="Move to trash"><span class="ico"></span></button></div></td>`;
    const c = tr.children;
    c[0].textContent = userId(u);
    c[1].querySelector(".who-main").textContent = userTitle(u);
    c[1].querySelector(".who-sub").textContent = [u.name, u.type === "email" ? u.email : ""].filter(Boolean).join(" · ") || "Anonymous guest";
    const badge = c[2].firstElementChild;
    badge.textContent = u.type === "email" ? "Email" : "Guest";
    badge.className = `badge ${u.type === "email" ? "badge-email" : "badge-guest"}`;
    c[3].textContent = fmt(u.visits);
    c[4].textContent = formatDuration(u.seconds);
    c[5].textContent = relativeTime(u.lastSeen);
    c[5].title = fullDateTime(u.lastSeen);
    c[6].textContent = shortDate(u.firstSeen);
    const trashBtn = c[7].querySelector("button");
    trashBtn.querySelector(".ico").innerHTML = ICONS.trash;
    trashBtn.title = `Move ${userTitle(u)} to trash`;
    trashBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      confirmTrash(u);
    });
    tr.addEventListener("click", () => openDrawer(u));
    tbody.append(tr);
  }
  table.append(tbody);
  wrap.append(table);
  if (rows.length > USERS_SHOWN) {
    const more = document.createElement("p");
    more.className = "muted small table-more";
    more.textContent = `Showing ${USERS_SHOWN} of ${fmt(rows.length)}. Use search to find someone.`;
    wrap.append(more);
  }
}

// --- User drawer ---------------------------------------------------------------

let drawerUser = null;

function openDrawer(u) {
  drawerUser = u;
  $("drawer-avatar").textContent = (u.username || u.email || "?").slice(0, 1).toUpperCase();
  $("drawer-title").textContent = userTitle(u);
  $("drawer-sub").textContent = `${userId(u)} · ${u.type === "email" ? "Email account" : "Guest"}${u.status === "trashed" ? " · in trash" : ""}`;

  const avg = u.visits ? u.seconds / u.visits : 0;
  const rows = [
    ["User ID", userId(u)],
    ["Username", u.username ? `@${u.username}` : "—"],
    ["Name", u.name || "—"],
    ["Email", u.email || "—"],
    ["Sign-in", u.type === "email" ? "Email + password" : "Guest (no account)"],
    ["Password", u.type === "email" ? "Protected — can't be viewed by anyone. Use Reset password." : "None (guest)"],
    ["Status", u.status === "trashed" ? "In trash" : "Active"],
    ["Joined", fullDateTime(u.firstSeen)],
    ["Last visit", `${fullDateTime(u.lastSeen)} (${relativeTime(u.lastSeen)})`],
    ["Visits", fmt(u.visits)],
    ["Time on site", `${formatDuration(u.seconds)} (${fmt(u.seconds / 60)} min)`],
    ["Avg per visit", u.visits ? formatDuration(avg) : "—"],
    ["Videos recorded", fmt(u.clips)],
    ["Internal ID", u.id],
  ];
  const dl = $("drawer-info");
  dl.replaceChildren();
  for (const [label, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    if (label === "Password") dd.className = "secret-note";
    dl.append(dt, dd);
  }
  $("drawer-reset").hidden = u.type !== "email" || u.status === "trashed";
  $("drawer-trash").hidden = u.status === "trashed";
  $("drawer").hidden = false;
  $("drawer-close").focus();
}

function closeDrawer() {
  $("drawer").hidden = true;
  drawerUser = null;
}

$("drawer-close").addEventListener("click", closeDrawer);
$("drawer").addEventListener("click", (event) => {
  if (event.target === $("drawer")) closeDrawer();
});
$("drawer-trash").addEventListener("click", () => drawerUser && confirmTrash(drawerUser));
$("drawer-reset").addEventListener("click", () => drawerUser && resetPasswordFlow(drawerUser));

// --- Actions -------------------------------------------------------------------------

async function confirmTrash(u) {
  const ok = await openModal({
    title: `Move ${userTitle(u)} to trash?`,
    text:
      u.type === "email"
        ? "They'll be hidden from your lists and can't sign in. You can restore them from Trash."
        : "This guest will be hidden from your lists and stats. You can restore them from Trash.",
    okText: "Move to trash",
    danger: true,
  });
  if (!ok) return;
  await runAction("trash", { uid: u.id }, `${userTitle(u)} moved to trash`);
  closeDrawer();
}

async function runAction(action, payload, successMessage) {
  try {
    const result = await api(action, payload);
    if (successMessage) toast(successMessage);
    await load();
    return result;
  } catch (error) {
    if (error.message !== "signed_out") toast(`Couldn't do that: ${error.message}`);
    return null;
  }
}

async function resetPasswordFlow(u) {
  const body = document.createElement("div");
  body.innerHTML = `<p>Set a new password for <b></b>. They'll be signed out on all devices and must use the new one.</p>
    <label class="choice"><input type="radio" name="pw-mode" value="generate" checked /> Create a strong password for me</label>
    <label class="choice"><input type="radio" name="pw-mode" value="custom" /> I'll type one</label>
    <input id="pw-custom" class="field" type="text" minlength="8" placeholder="New password (8+ characters)" autocomplete="new-password" hidden />`;
  body.querySelector("b").textContent = userTitle(u);
  const custom = body.querySelector("#pw-custom");
  body.querySelectorAll('input[name="pw-mode"]').forEach((radio) =>
    radio.addEventListener("change", () => {
      custom.hidden = radio.value !== "custom" || !radio.checked;
      if (!custom.hidden) custom.focus();
    }),
  );

  const ok = await openModal({
    title: "Reset password",
    body,
    okText: "Reset password",
    validate: () => {
      const mode = body.querySelector('input[name="pw-mode"]:checked').value;
      if (mode === "custom" && custom.value.length < 8) return "The password must be at least 8 characters.";
      return "";
    },
  });
  if (!ok) return;
  const mode = body.querySelector('input[name="pw-mode"]:checked').value;
  const result = await runAction("resetPassword", { uid: u.id, password: mode === "custom" ? custom.value : "" });
  if (!result?.password) return;

  const shown = document.createElement("div");
  shown.innerHTML = `<p>New password for <b></b>. Copy it now and give it to them privately — it won't be shown again.</p>
    <div class="new-password"><span></span><button type="button" class="icon-btn" aria-label="Copy password"><span class="ico"></span></button></div>`;
  shown.querySelector("b").textContent = userTitle(u);
  shown.querySelector(".new-password span").textContent = result.password;
  const copyBtn = shown.querySelector(".new-password button");
  copyBtn.querySelector(".ico").innerHTML = ICONS.copy;
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(result.password);
      toast("Copied");
    } catch {
      toast("Select the password and copy it");
    }
  });
  await openModal({ title: "Password reset ✓", body: shown, okText: "Done", hideCancel: true });
  result.password = "";
}

// --- Analytics -----------------------------------------------------------------------

function renderAnalytics(users) {
  const all = days();
  const today = all[all.length - 1] || {};
  const last7 = all.slice(-7);
  const list = users.list || [];
  const s7 = sumDays(last7, "seconds");
  const s30 = sumDays(all, "seconds");
  const v7 = sumDays(last7, "visits");
  const v30 = sumDays(all, "visits");
  const allTime = sumUsers(list, "seconds");

  kpis($("kpi-time"), [
    { label: "Today", value: formatDuration(today.seconds), sub: `${fmt((today.seconds || 0) / 60)} min · ${plural(today.visits || 0, "visit", "visits")}` },
    { label: "Last 7 days", value: formatDuration(s7), sub: v7 ? `Avg ${formatDuration(s7 / v7)} per visit` : "No visits" },
    {
      label: "Last 30 days",
      value: formatDuration(s30),
      sub: data.visitorsInRange ? `Avg ${formatDuration(s30 / data.visitorsInRange)} per person` : "No visits",
    },
    { label: "All time (current users)", value: formatDuration(allTime), sub: `${(allTime / 3600).toFixed(1)} hours across ${plural(list.length, "user", "users")}` },
  ]);

  // Top 10 by time.
  const top = [...list].filter((u) => u.seconds > 0).sort((a, b) => b.seconds - a.seconds).slice(0, 10);
  const wrap = $("top-time");
  wrap.replaceChildren();
  if (!top.length) {
    wrap.innerHTML = '<p class="empty">No time recorded yet.</p>';
  } else {
    const table = document.createElement("table");
    table.className = "table";
    table.innerHTML = '<thead><tr><th>#</th><th>User</th><th class="num">Time</th><th class="num">Visits</th><th class="num">Per visit</th></tr></thead>';
    const tbody = document.createElement("tbody");
    top.forEach((u, i) => {
      const tr = document.createElement("tr");
      tr.className = "clickable";
      tr.innerHTML = '<td class="uid"></td><td class="who"><span class="who-main"></span><span class="who-sub"></span></td><td class="num"></td><td class="num"></td><td class="num"></td>';
      tr.children[0].textContent = String(i + 1);
      tr.children[1].querySelector(".who-main").textContent = userTitle(u);
      tr.children[1].querySelector(".who-sub").textContent = `${userId(u)} · ${u.type === "email" ? "Email" : "Guest"}`;
      tr.children[2].textContent = formatDuration(u.seconds);
      tr.children[3].textContent = fmt(u.visits);
      tr.children[4].textContent = u.visits ? formatDuration(u.seconds / u.visits) : "—";
      tr.addEventListener("click", () => openDrawer(u));
      tbody.append(tr);
    });
    table.append(tbody);
    wrap.append(table);
  }

  renderBarList(
    $("list-time-type"),
    { email: sumDays(all, "secondsEmail"), guest: sumDays(all, "secondsGuest") },
    { email: "Email users", guest: "Guests" },
    "No time recorded yet",
    formatDuration,
  );

  const merge = (field) => {
    const merged = {};
    for (const day of last7) for (const [k, v] of Object.entries(day[field] || {})) merged[k] = (merged[k] || 0) + v;
    return merged;
  };
  renderBarList($("list-langs"), merge("languages"), LANG_NAMES, "No AI tips yet");
  renderBarList($("list-types"), merge("types"), TYPE_NAMES, "No AI tips yet");
  renderBarList($("list-errors"), merge("errors"), ERROR_NAMES, `No problems (${fmt(sumDays(last7, "calls"))} AI tips)`);
}

// --- Activity ----------------------------------------------------------------------------

const ACT = {
  signup: { icon: "userPlus", tone: "good", text: (a) => `New account ${a.label}`, group: "signup" },
  login: { icon: "login", tone: "accent", text: (a) => `${a.label} signed in`, group: "login" },
  new_guest: { icon: "user", tone: "", text: (a) => `New guest ${a.label}`, group: "new_guest" },
  admin_login: { icon: "shield", tone: "accent", text: () => "Admin signed in", group: "admin" },
  trash: { icon: "trash", tone: "bad", text: (a) => `${a.label} moved to trash`, group: "admin" },
  restore: { icon: "restore", tone: "good", text: (a) => `${a.label} restored`, group: "admin" },
  delete: { icon: "trash", tone: "bad", text: (a) => `${a.label} deleted forever`, group: "admin" },
  empty_trash: { icon: "trash", tone: "bad", text: () => "Trash emptied", group: "admin" },
  password_reset: { icon: "key", tone: "accent", text: (a) => `Password reset for ${a.label}`, group: "admin" },
  problem: { icon: "alert", tone: "bad", text: (a) => ERROR_NAMES[a.code] || a.code || "Problem", group: "problem" },
};

let activityFilter = "all";
document.querySelectorAll("[data-act]").forEach((button) => {
  button.addEventListener("click", () => {
    activityFilter = button.dataset.act;
    document.querySelectorAll("[data-act]").forEach((b) => b.setAttribute("aria-checked", String(b === button)));
    renderActivity();
  });
});

function mergedActivity() {
  const problems = (data.recentErrors || []).map((e) => ({ t: e.t, kind: "problem", code: e.code, detail: e.detail }));
  return [...(data.activity || []), ...problems].sort((a, b) => b.t - a.t);
}

function renderActivity() {
  if (!data) return;
  const items = mergedActivity().filter((a) => activityFilter === "all" || ACT[a.kind]?.group === activityFilter);
  renderActivityList($("activity-list"), items);
}

function renderActivityList(container, items, { compact = false } = {}) {
  container.replaceChildren();
  if (!items.length) {
    container.innerHTML = '<p class="empty">Nothing yet.</p>';
    return;
  }
  for (const a of items) {
    const meta = ACT[a.kind] || { icon: "alert", tone: "", text: () => a.kind };
    const row = document.createElement("div");
    row.className = "act";
    row.innerHTML = '<div class="act-ico"><span class="ico"></span></div><div class="act-text"><div class="act-main"></div><div class="muted small"></div></div><div class="act-time"></div>';
    row.querySelector(".act-ico").className = `act-ico ${meta.tone}`;
    row.querySelector(".ico").innerHTML = ICONS[meta.icon];
    row.querySelector(".act-main").textContent = meta.text(a);
    const detail = row.querySelector(".act-text .muted");
    detail.textContent = compact ? "" : a.detail || "";
    detail.hidden = !detail.textContent;
    const time = row.querySelector(".act-time");
    time.textContent = relativeTime(a.t);
    time.title = fullDateTime(a.t);
    container.append(row);
  }
}

// --- Trash ---------------------------------------------------------------------------------

function renderTrash(users) {
  const list = users?.trash || [];
  $("btn-empty-trash").disabled = !list.length;
  const wrap = $("trash-table");
  wrap.replaceChildren();
  if (!list.length) {
    wrap.innerHTML = '<p class="empty">The trash is empty.</p>';
    return;
  }
  const table = document.createElement("table");
  table.className = "table";
  table.innerHTML = '<thead><tr><th>ID</th><th>User</th><th>Sign-in</th><th>Moved to trash</th><th class="num">Time on site</th><th></th></tr></thead>';
  const tbody = document.createElement("tbody");
  for (const u of list) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td class="uid"></td><td class="who"><span class="who-main"></span><span class="who-sub"></span></td><td><span class="badge"></span></td>
      <td></td><td class="num"></td><td><div class="row-actions">
        <button type="button" class="btn btn-ghost btn-small" data-do="restore">Restore</button>
        <button type="button" class="btn btn-danger-ghost btn-small" data-do="purge">Delete forever</button></div></td>`;
    const c = tr.children;
    c[0].textContent = userId(u);
    c[1].querySelector(".who-main").textContent = userTitle(u);
    c[1].querySelector(".who-sub").textContent = [u.name, u.email].filter(Boolean).join(" · ") || "Anonymous guest";
    const badge = c[2].firstElementChild;
    badge.textContent = u.type === "email" ? "Email" : "Guest";
    badge.className = `badge ${u.type === "email" ? "badge-email" : "badge-guest"}`;
    c[3].textContent = relativeTime(u.trashedAt);
    c[3].title = fullDateTime(u.trashedAt);
    c[4].textContent = formatDuration(u.seconds);
    tr.querySelector('[data-do="restore"]').addEventListener("click", () => runAction("restore", { uid: u.id }, `${userTitle(u)} restored`));
    tr.querySelector('[data-do="purge"]').addEventListener("click", async () => {
      const ok = await openModal({
        title: `Delete ${userTitle(u)} forever?`,
        text: "This removes the user, their account and their stats record. It can't be undone.",
        okText: "Delete forever",
        danger: true,
      });
      if (ok) runAction("purge", { uid: u.id }, `${userTitle(u)} deleted forever`);
    });
    tbody.append(tr);
  }
  table.append(tbody);
  wrap.append(table);
}

$("btn-empty-trash").addEventListener("click", async () => {
  const count = data?.users?.trash?.length || 0;
  if (!count) return;
  const ok = await openModal({
    title: "Empty the trash?",
    text: `This deletes ${plural(count, "user", "users")} forever, including their accounts and stats records. It can't be undone.`,
    okText: "Delete all forever",
    danger: true,
  });
  if (ok) runAction("emptyTrash", {}, "Trash emptied");
});

// --- Settings ------------------------------------------------------------------------------

function renderSettings() {
  if (document.activeElement !== $("limit-input")) $("limit-input").value = data.quota?.dailyLimit || "";
  const info = (dl, rows) => {
    dl.replaceChildren();
    for (const [label, value] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      dl.append(dt, dd);
    }
  };
  const source = data.admin?.emailSource;
  info($("admin-info"), [
    ["Admin email", data.admin?.email || "—"],
    ["Set by", source === "env" ? "ADMIN_EMAIL in Vercel" : source === "claimed" ? "Your first admin sign-in" : "—"],
    ["Session", "Stays signed in for up to 12 hours in this browser tab"],
  ]);
  info($("data-info"), [
    ["Database", data.enabled ? "Connected (Upstash Redis)" : "Not connected"],
    ["AI", data.ai || "—"],
    ["Days counted in", data.timezone || "—"],
    ["Visits, time and users", "Counted from real app usage only"],
  ]);
}

$("limit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = Number($("limit-input").value);
  const status = $("limit-status");
  if (!Number.isFinite(value) || value < 0) {
    status.textContent = "Enter a number (0 removes the limit).";
    return;
  }
  status.textContent = "Saving…";
  const result = await runAction("setLimit", { dailyLimit: value });
  status.textContent = result ? "Saved ✓" : "Couldn't save.";
});

// ---------------------------------------------------------------------------
// Charts (single series, one axis, hover/tap tooltip, table view)
// ---------------------------------------------------------------------------

function renderCharts() {
  const all = days();
  const withMinutes = all.map((d) => ({ ...d, minutes: Math.round((d.seconds || 0) / 60) }));
  const visible = (id) => !$(id).closest(".page").hidden;
  if (visible("chart-dash-visits")) {
    barChart($("chart-dash-visits"), all.slice(-14), "visits", "visits");
    barChart($("chart-dash-calls"), all.slice(-14), "calls", "AI tips");
  }
  if (visible("chart-minutes")) {
    barChart($("chart-minutes"), withMinutes, "minutes", "minutes");
    barChart($("chart-visits"), all, "visits", "visits");
    barChart($("chart-calls"), all, "calls", "AI tips");
    barChart($("chart-clips"), all, "clips", "videos");
  }
}

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => data && renderCharts(), 200);
});

const SVG_NS = "http://www.w3.org/2000/svg";

function barChart(container, list, key, noun) {
  const values = list.map((d) => d[key] || 0);
  const max = Math.max(...values, 0);
  container.replaceChildren();
  if (!max) {
    container.innerHTML = `<p class="chart-empty">No ${noun} in this period yet.</p>`;
    return;
  }
  const W = Math.max(260, Math.round(container.clientWidth || 560));
  const H = 190;
  const pad = { top: 10, right: 6, bottom: 24, left: 38 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const y = (v) => pad.top + plotH - (v / top) * plotH;
  const colW = plotW / values.length;
  const barW = Math.max(3, Math.min(26, colW - 4));
  const every = Math.max(1, Math.ceil(46 / colW));

  const el = (name, attrs) => {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const chart = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${noun} per day, last ${values.length} days. Today: ${values[values.length - 1]}.` });

  for (let v = 0; v <= top; v += step) {
    chart.append(el("line", { x1: pad.left, x2: W - pad.right, y1: y(v), y2: y(v), class: "gridline" }));
    const label = el("text", { x: pad.left - 6, y: y(v) + 4, "text-anchor": "end", class: "axis-label" });
    label.textContent = fmt(v);
    chart.append(label);
  }

  list.forEach((day, i) => {
    const v = values[i];
    const cx = pad.left + colW * i + colW / 2;
    const g = el("g", { class: "col" });
    const hit = el("rect", { x: pad.left + colW * i, y: pad.top, width: colW, height: plotH, class: "hit" });
    g.append(hit);
    if (v > 0) {
      const h = Math.max(2, y(0) - y(v));
      const x = cx - barW / 2;
      const r = Math.min(4, barW / 2, h);
      const topY = y(0) - h;
      g.append(
        el("path", {
          d: `M${x},${y(0)} V${topY + r} Q${x},${topY} ${x + r},${topY} H${x + barW - r} Q${x + barW},${topY} ${x + barW},${topY + r} V${y(0)} Z`,
          class: "bar",
        }),
      );
    }
    if ((values.length - 1 - i) % every === 0) {
      const label = el("text", { x: cx, y: H - 6, "text-anchor": "middle", class: "axis-label" });
      label.textContent = i === values.length - 1 ? "Today" : dayShort(day.date);
      g.append(label);
    }
    const show = (event) => {
      chart.querySelectorAll(".col.is-active").forEach((c) => c.classList.remove("is-active"));
      g.classList.add("is-active");
      showTooltip(event, dayLong(day.date), `${fmt(v)} ${noun}`);
    };
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerleave", () => {
      g.classList.remove("is-active");
      hideTooltip();
    });
    chart.append(g);
  });
  chart.append(el("line", { x1: pad.left, x2: W - pad.right, y1: y(0), y2: y(0), class: "gridline" }));
  container.append(chart);

  const details = document.createElement("details");
  details.innerHTML = `<summary>Show as table</summary><table><thead><tr><th>Day</th><th></th></tr></thead><tbody></tbody></table>`;
  details.querySelector("th:last-child").textContent = noun[0].toUpperCase() + noun.slice(1);
  const tbody = details.querySelector("tbody");
  [...list].reverse().forEach((day) => {
    const tr = document.createElement("tr");
    tr.innerHTML = "<td></td><td></td>";
    tr.children[0].textContent = dayLong(day.date);
    tr.children[1].textContent = fmt(day[key]);
    tbody.append(tr);
  });
  container.append(details);
}

function niceStep(max) {
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  for (const m of [1, 2, 5, 10]) if (raw <= m * pow) return Math.max(1, m * pow);
  return pow * 10;
}

const tooltip = $("tooltip");
function showTooltip(event, title, value) {
  tooltip.innerHTML = "<div></div><b></b>";
  tooltip.children[0].textContent = title;
  tooltip.children[1].textContent = value;
  tooltip.hidden = false;
  const rect = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.min(window.innerWidth - rect.width - 8, Math.max(8, event.clientX - rect.width / 2))}px`;
  tooltip.style.top = `${Math.max(8, event.clientY - rect.height - 14)}px`;
}
function hideTooltip() {
  tooltip.hidden = true;
}

function renderBarList(container, counts, names, emptyText, format = (v) => fmt(v)) {
  const entries = Object.entries(counts).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, v]) => sum + v, 0);
  container.replaceChildren();
  if (!total) {
    container.innerHTML = `<p class="empty"></p>`;
    container.firstChild.textContent = emptyText;
    return;
  }
  const max = entries[0][1];
  for (const [key, value] of entries) {
    const row = document.createElement("div");
    row.innerHTML = '<div class="bar-row-top"><span></span><span></span></div><div class="bar-track"><div class="bar-fill"></div></div>';
    row.querySelector(".bar-row-top span").textContent = names[key] || key;
    row.querySelector(".bar-row-top span:last-child").textContent = `${format(value)} · ${Math.round((value / total) * 100)}%`;
    row.querySelector(".bar-fill").style.width = `${(value / max) * 100}%`;
    container.append(row);
  }
}

// ---------------------------------------------------------------------------
// Modal + toast
// ---------------------------------------------------------------------------

let modalResolve = null;

function openModal({ title, text = "", body = null, okText = "OK", danger = false, hideCancel = false, validate = null }) {
  closeModal();
  $("modal-title").textContent = title;
  const holder = $("modal-body");
  holder.replaceChildren();
  if (text) {
    const p = document.createElement("p");
    p.textContent = text;
    holder.append(p);
  }
  if (body) holder.append(body);
  const error = document.createElement("p");
  error.className = "login-error";
  error.hidden = true;
  holder.append(error);
  $("modal-ok").textContent = okText;
  $("modal-ok").className = `btn ${danger ? "btn-danger" : "btn-primary"}`;
  $("modal-cancel").hidden = hideCancel;
  $("modal").hidden = false;
  $("modal-ok").focus();
  return new Promise((resolve) => {
    modalResolve = (value) => {
      if (value && validate) {
        const message = validate();
        if (message) {
          error.textContent = message;
          error.hidden = false;
          return;
        }
      }
      $("modal").hidden = true;
      modalResolve = null;
      resolve(value);
    };
  });
}

function closeModal() {
  if (modalResolve) modalResolve(false);
  $("modal").hidden = true;
}

$("modal-ok").addEventListener("click", () => modalResolve?.(true));
$("modal-cancel").addEventListener("click", () => modalResolve?.(false));
$("modal").addEventListener("click", (event) => {
  if (event.target === $("modal")) modalResolve?.(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!$("modal").hidden) modalResolve?.(false);
  else if (!$("drawer").hidden) closeDrawer();
  else closeSidebar();
});

let toastTimer = null;
function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3200);
}

// ---------------------------------------------------------------------------

drawIcons();
if (token) load();
else showLogin();
