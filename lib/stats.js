/**
 * Anonymous usage stats for the admin page, stored in Upstash Redis
 * (Vercel → Storage → Upstash for Redis, free tier).
 *
 * What is stored — counts only, nothing personal:
 *   - per day: AI tips sent, successes, errors by type, languages, video
 *     types, total response time and score (for averages), sessions started,
 *     videos recorded (count, auto vs manual, total seconds)
 *   - per day: unique devices / sessions as HyperLogLog sketches of random
 *     anonymous ids (the ids themselves can't be read back)
 *   - the last 50 errors (time, type, short technical message)
 * No photos, videos, IP addresses or names are ever stored.
 *
 * If no Redis is connected, every function here quietly does nothing, so the
 * app works exactly the same.
 */

/** Finds the Redis REST credentials Vercel added (naming differs by integration). */
function findRedis() {
  const env = process.env;
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    return { url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN };
  }
  if (env.KV_REST_API_URL && env.KV_REST_API_TOKEN) {
    return { url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN };
  }
  // Custom prefix chosen when connecting the store, e.g. STORAGE_REST_API_URL.
  for (const key of Object.keys(env)) {
    const match = key.match(/^(.*)_REST_API_URL$/);
    const token = match && env[`${match[1]}_REST_API_TOKEN`];
    if (match && env[key] && token) return { url: env[key], token };
  }
  return null;
}

const redis = findRedis();
export const statsEnabled = Boolean(redis);

/** Day buckets for the admin page (change with SHOTCOACH_TIMEZONE). */
export const TIMEZONE = process.env.SHOTCOACH_TIMEZONE || "Asia/Tashkent";
/** Gemini's free daily quota resets at midnight Pacific time. */
const QUOTA_TIMEZONE = "America/Los_Angeles";

const KEEP_ERRORS = 50;
const WRITE_TIMEOUT_MS = 1200;

/** "2026-11-11" in the given time zone. */
export function dayKey(date = new Date(), timeZone = TIMEZONE) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** Runs several Redis commands in one HTTP request. Returns results (or null on failure). */
export async function pipeline(commands, { timeoutMs = WRITE_TIMEOUT_MS } = {}) {
  if (!redis || !commands.length) return null;
  try {
    const response = await fetch(`${redis.url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${redis.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      console.error("[shotcoach] stats: redis HTTP", response.status);
      return null;
    }
    const results = await response.json();
    return results.map((item) => (item && "result" in item ? item.result : null));
  } catch (error) {
    console.error("[shotcoach] stats:", error?.message || error);
    return null;
  }
}

/** Only short, simple ids are accepted from the phone. */
export function cleanId(value) {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value) ? value : null;
}

const cleanField = (value) => String(value || "unknown").replace(/[^a-z0-9_]/gi, "").slice(0, 32) || "unknown";

/**
 * Records one AI request (called by lib/director.js after each frame).
 * @param {{ ok: boolean, code?: string, detail?: string, language?: string,
 *           videoType?: string, ms?: number, score?: number, deviceId?: string }} info
 */
export async function recordAiCall(info) {
  if (!redis) return;
  const day = `d:${dayKey()}`;
  const commands = [
    ["HINCRBY", day, "calls", 1],
    ["HINCRBY", "total", "calls", 1],
    ["INCR", `q:${dayKey(new Date(), QUOTA_TIMEZONE)}`],
  ];
  if (info.language) commands.push(["HINCRBY", day, `lang:${cleanField(info.language)}`, 1]);
  if (info.videoType) commands.push(["HINCRBY", day, `type:${cleanField(info.videoType)}`, 1]);
  if (info.deviceId) commands.push(["PFADD", `${day}:devices`, info.deviceId]);

  if (info.ok) {
    commands.push(["HINCRBY", day, "ok", 1]);
    if (Number.isFinite(info.ms)) commands.push(["HINCRBY", day, "ms", Math.round(info.ms)]);
    if (Number.isFinite(info.score)) commands.push(["HINCRBY", day, "score", Math.round(info.score)]);
  } else {
    const code = cleanField(info.code || "error");
    commands.push(["HINCRBY", day, `err:${code}`, 1]);
    const entry = JSON.stringify({ t: Date.now(), code, detail: String(info.detail || "").slice(0, 200) });
    commands.push(["LPUSH", "errors", entry], ["LTRIM", "errors", 0, KEEP_ERRORS - 1]);
  }
  await pipeline(commands);
}

/**
 * Records an app event sent by the phone.
 * @param {{ type: "session_start"|"clip_saved", deviceId?: string, sessionId?: string,
 *           durationMs?: number, auto?: boolean }} event
 */
export async function recordEvent(event) {
  if (!redis) return;
  const day = `d:${dayKey()}`;
  const commands = [];
  if (event.deviceId) commands.push(["PFADD", `${day}:devices`, event.deviceId]);
  if (event.type === "session_start") {
    commands.push(["HINCRBY", day, "sessions", 1]);
    if (event.sessionId) commands.push(["PFADD", `${day}:sessionids`, event.sessionId]);
  }
  if (event.type === "clip_saved") {
    commands.push(["HINCRBY", day, "clips", 1], ["HINCRBY", "total", "clips", 1]);
    if (event.auto) commands.push(["HINCRBY", day, "clips_auto", 1]);
    if (Number.isFinite(event.durationMs)) commands.push(["HINCRBY", day, "clip_ms", Math.round(event.durationMs)]);
  }
  await pipeline(commands);
}

/** Admin setting: the daily free limit shown on the gauge. */
export async function setDailyLimit(limit) {
  const value = Math.max(0, Math.min(1_000_000, Math.round(Number(limit) || 0)));
  const result = await pipeline([["HSET", "settings", "dailyLimit", value]]);
  return result ? value : null;
}

/** Everything the admin page shows. */
export async function readStats({ days = 14 } = {}) {
  if (!redis) return { enabled: false };

  const now = new Date();
  const dayList = Array.from({ length: days }, (_, i) => dayKey(new Date(now.getTime() - (days - 1 - i) * 86_400_000)));
  // De-duplicate (DST edges can repeat a date) while keeping order.
  const dates = [...new Set(dayList)];

  const commands = [];
  for (const date of dates) commands.push(["HGETALL", `d:${date}`]);
  for (const date of dates) commands.push(["PFCOUNT", `d:${date}:devices`]);
  for (const date of dates) commands.push(["PFCOUNT", `d:${date}:visitors`]);
  const last7 = dates.slice(-7);
  commands.push(["PFCOUNT", ...last7.map((date) => `d:${date}:devices`)]);
  commands.push(["HGETALL", "total"]);
  commands.push(["GET", `q:${dayKey(now, QUOTA_TIMEZONE)}`]);
  commands.push(["HGET", "settings", "dailyLimit"]);
  commands.push(["LRANGE", "errors", 0, 19]);
  commands.push(["PFCOUNT", ...last7.map((date) => `d:${date}:visitors`)]);
  commands.push(["PFCOUNT", ...dates.map((date) => `d:${date}:visitors`)]);

  const results = await pipeline(commands, { timeoutMs: 5000 });
  if (!results) return { enabled: true, error: "Couldn't read the stats database." };

  const n = dates.length;
  const toObject = (flat) => {
    const out = {};
    if (Array.isArray(flat)) for (let i = 0; i < flat.length; i += 2) out[flat[i]] = Number(flat[i + 1]) || 0;
    else if (flat && typeof flat === "object") for (const [k, v] of Object.entries(flat)) out[k] = Number(v) || 0;
    return out;
  };

  const daily = dates.map((date, i) => {
    const h = toObject(results[i]);
    const errors = {};
    const languages = {};
    const types = {};
    for (const [key, value] of Object.entries(h)) {
      if (key.startsWith("err:")) errors[key.slice(4)] = value;
      else if (key.startsWith("lang:")) languages[key.slice(5)] = value;
      else if (key.startsWith("type:")) types[key.slice(5)] = value;
    }
    return {
      date,
      calls: h.calls || 0,
      ok: h.ok || 0,
      errors,
      errorCount: Object.values(errors).reduce((a, b) => a + b, 0),
      avgMs: h.ok ? Math.round((h.ms || 0) / h.ok) : null,
      avgScore: h.ok ? Math.round((h.score || 0) / h.ok) : null,
      sessions: h.sessions || 0,
      clips: h.clips || 0,
      clipsAuto: h.clips_auto || 0,
      clipSeconds: Math.round((h.clip_ms || 0) / 1000),
      devices: Number(results[n + i]) || 0,
      visitors: Number(results[2 * n + i]) || 0,
      visits: h.visits || 0,
      visitsGuest: h.visits_guest || 0,
      visitsEmail: h.visits_email || 0,
      seconds: h.seconds || 0,
      secondsGuest: h.seconds_guest || 0,
      secondsEmail: h.seconds_email || 0,
      languages,
      types,
    };
  });

  const base = 3 * n;
  const total = toObject(results[base + 1]);
  const errors = (results[base + 4] || [])
    .map((raw) => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  return {
    enabled: true,
    timezone: TIMEZONE,
    daily,
    devices7d: Number(results[base]) || 0,
    visitors7d: Number(results[base + 5]) || 0,
    visitorsInRange: Number(results[base + 6]) || 0,
    totals: { calls: total.calls || 0, clips: total.clips || 0, seconds: total.seconds || 0, visits: total.visits || 0 },
    quota: {
      usedToday: Number(results[base + 2]) || 0,
      dailyLimit: Number(results[base + 3]) || 0,
      resetsAt: nextMidnight(QUOTA_TIMEZONE).toISOString(),
    },
    recentErrors: errors,
  };
}

/** The next midnight in a time zone, as a Date. */
function nextMidnight(timeZone) {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const secondsIntoDay = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  return new Date(Math.ceil((now.getTime() + (86_400 - secondsIntoDay) * 1000) / 1000) * 1000);
}

/** Admin email claimed at the first admin sign-in (when ADMIN_EMAIL isn't set). */
export async function getSetting(field) {
  const result = await pipeline([["HGET", "settings", field]]);
  return result?.[0] ?? null;
}

export async function claimSetting(field, value) {
  const result = await pipeline([
    ["HSETNX", "settings", field, value],
    ["HGET", "settings", field],
  ]);
  return result?.[1] ?? null;
}

/** Login brute-force guard: max 10 wrong passwords per 15 minutes per IP. */
const memoryFails = new Map();
export async function loginBlocked(ipHash) {
  if (redis) {
    const result = await pipeline([["GET", `adminfail:${ipHash}`]]);
    return Number(result?.[0]) >= 10;
  }
  const entry = memoryFails.get(ipHash);
  return Boolean(entry && entry.until > Date.now() && entry.count >= 10);
}

export async function noteLoginFailure(ipHash) {
  if (redis) {
    await pipeline([
      ["INCR", `adminfail:${ipHash}`],
      ["EXPIRE", `adminfail:${ipHash}`, 900],
    ]);
    return;
  }
  const entry = memoryFails.get(ipHash);
  if (!entry || entry.until < Date.now()) memoryFails.set(ipHash, { count: 1, until: Date.now() + 900_000 });
  else entry.count += 1;
}
