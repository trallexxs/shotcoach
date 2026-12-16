/**
 * Users (guests and email accounts): identity, visits, time on site, admin
 * actions (trash / restore / delete forever / reset password) and the
 * activity log. Everything lives in the Upstash Redis database.
 *
 * Keys:
 *   user:<uid>          hash: type, num (ID), username, name, email, status,
 *                       firstSeen, lastSeen, visits, seconds, clips, trashedAt
 *   users               sorted set of active users by last activity
 *   users:guest|email   same, per type (for counts)
 *   users:trash         trashed users by trash time
 *   seq:user            counter for user IDs (#1001, #1002, …)
 *   username:<name>     → uid (usernames are unique)
 *   sessions:<uid>      set of that user's sign-in tokens (to sign them out)
 *   activity            last 300 events (sign-ups, logins, admin actions…)
 */

import { pipeline, statsEnabled, dayKey } from "./stats.js";
import { hashPassword, generatePassword } from "./passwords.js";

const MAX_HEARTBEAT_SECONDS = 300;
const ACTIVITY_KEEP = 300;
const ID_START = 1000;

/** Redis HGETALL reply (flat array or object) → plain object. */
export function toObject(raw) {
  const out = {};
  if (Array.isArray(raw)) for (let i = 0; i < raw.length; i += 2) out[raw[i]] = raw[i + 1];
  else if (raw && typeof raw === "object") Object.assign(out, raw);
  return out;
}

const sanitizeUsername = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, "")
    .slice(0, 20);

export const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;

/** Short label for logs: @username, else the email, else the id. */
export const labelOf = (u) => (u.username ? `@${u.username}` : u.email || u.uid || u.id || "user");

// ---------------------------------------------------------------------------
// Activity log
// ---------------------------------------------------------------------------

export async function logActivity(kind, { uid = "", label = "", detail = "" } = {}) {
  if (!statsEnabled) return;
  const entry = JSON.stringify({ t: Date.now(), kind, uid, label, detail: String(detail).slice(0, 160) });
  await pipeline([
    ["LPUSH", "activity", entry],
    ["LTRIM", "activity", 0, ACTIVITY_KEEP - 1],
  ]);
}

export async function readActivity(limit = 150) {
  const result = await pipeline([["LRANGE", "activity", 0, limit - 1]], { timeoutMs: 5000 });
  return (result?.[0] || [])
    .map((raw) => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Identity: user ID number + username
// ---------------------------------------------------------------------------

/** Gives a user an ID (#1001…) and a username if they don't have them yet. */
export async function ensureIdentity(uid, { type, email = "" } = {}) {
  const current = await pipeline([["HMGET", `user:${uid}`, "num", "username"]]);
  const [numRaw, usernameRaw] = Array.isArray(current?.[0]) ? current[0] : [null, null];
  let num = Number(numRaw) || null;
  let username = usernameRaw || null;

  if (!num) {
    const next = await pipeline([["INCR", "seq:user"]]);
    const candidate = ID_START + (Number(next?.[0]) || 0);
    const set = await pipeline([
      ["HSETNX", `user:${uid}`, "num", candidate],
      ["HGET", `user:${uid}`, "num"],
    ]);
    num = Number(set?.[1]) || candidate;
  }

  if (!username) {
    let base = type === "guest" ? "guest" : sanitizeUsername(email.split("@")[0]);
    if (base.length < 3) base = type === "guest" ? "guest" : "user";
    const candidates = type === "guest" ? [`guest${num}`, `guest${num}x`] : [base, `${base}${num}`, `${base}${num}x`];
    for (const name of candidates) {
      const claim = await pipeline([["SET", `username:${name}`, uid, "NX"]]);
      if (claim?.[0] === "OK") {
        username = name;
        break;
      }
    }
    if (username) await pipeline([["HSETNX", `user:${uid}`, "username", username]]);
  }
  return { num, username };
}

// ---------------------------------------------------------------------------
// Visits and time on the website
// ---------------------------------------------------------------------------

async function isTrashed(uid) {
  const result = await pipeline([["HGET", `user:${uid}`, "status"]]);
  return result?.[0] === "trashed";
}

/** One "entry" to the website. */
export async function recordVisit({ uid, type, email }) {
  if (!statsEnabled || !uid || (await isTrashed(uid))) return;
  const now = Date.now();
  const day = `d:${dayKey()}`;
  const fields = ["type", type, "lastSeen", now, "status", "active"];
  if (email) fields.push("email", email);
  const result = await pipeline([
    ["HSETNX", `user:${uid}`, "firstSeen", now],
    ["HSET", `user:${uid}`, ...fields],
    ["HINCRBY", `user:${uid}`, "visits", 1],
    ["ZADD", "users", now, uid],
    ["ZADD", `users:${type}`, now, uid],
    ["HINCRBY", day, "visits", 1],
    ["HINCRBY", day, `visits_${type}`, 1],
    ["PFADD", `${day}:visitors`, uid],
    ["HINCRBY", "total", "visits", 1],
  ]);
  if (Number(result?.[0]) === 1) {
    // Brand-new user: give them an ID and username.
    const { num, username } = await ensureIdentity(uid, { type, email });
    if (type === "guest") await logActivity("new_guest", { uid, label: `@${username}`, detail: `#${num}` });
  }
}

/** Time spent on the website (sent about once a minute while it's open). */
export async function recordTime({ uid, type, seconds }) {
  const s = Math.max(0, Math.min(MAX_HEARTBEAT_SECONDS, Math.round(Number(seconds) || 0)));
  if (!statsEnabled || !uid || !s || (await isTrashed(uid))) return;
  const now = Date.now();
  const day = `d:${dayKey()}`;
  await pipeline([
    ["HINCRBY", `user:${uid}`, "seconds", s],
    ["HSET", `user:${uid}`, "type", type, "lastSeen", now],
    ["ZADD", "users", now, uid],
    ["ZADD", `users:${type}`, now, uid],
    ["HINCRBY", day, "seconds", s],
    ["HINCRBY", day, `seconds_${type}`, s],
    ["HINCRBY", "total", "seconds", s],
  ]);
}

/** A recorded video, credited to the user. */
export async function recordUserClip(uid) {
  if (!statsEnabled || !uid) return;
  await pipeline([["HINCRBY", `user:${uid}`, "clips", 1]]);
}

// ---------------------------------------------------------------------------
// Reading users for the admin page
// ---------------------------------------------------------------------------

function shapeUser(id, h) {
  return {
    id,
    num: Number(h.num) || null,
    username: h.username || "",
    name: h.name || "",
    email: h.email || "",
    type: h.type === "email" ? "email" : "guest",
    status: h.status === "trashed" ? "trashed" : "active",
    visits: Number(h.visits) || 0,
    seconds: Number(h.seconds) || 0,
    clips: Number(h.clips) || 0,
    firstSeen: Number(h.firstSeen || h.createdAt) || null,
    lastSeen: Number(h.lastSeen) || null,
    trashedAt: Number(h.trashedAt) || null,
  };
}

/** Active users (most recent first), trashed users, and counts. */
export async function readUsers({ limit = 500 } = {}) {
  if (!statsEnabled) return null;
  const head = await pipeline(
    [
      ["ZREVRANGE", "users", 0, limit - 1],
      ["ZCARD", "users:guest"],
      ["ZCARD", "users:email"],
      ["ZREVRANGE", "users:trash", 0, 199],
    ],
    { timeoutMs: 5000 },
  );
  if (!head) return null;
  const activeIds = Array.isArray(head[0]) ? head[0] : [];
  const trashIds = Array.isArray(head[3]) ? head[3] : [];
  const all = [...activeIds, ...trashIds];
  const details = all.length ? await pipeline(all.map((id) => ["HGETALL", `user:${id}`]), { timeoutMs: 8000 }) : [];
  const shaped = all.map((id, i) => shapeUser(id, toObject(details?.[i])));

  // Users from before IDs existed: give them one now (a few per load).
  let fixed = 0;
  for (const u of shaped) {
    if ((!u.num || !u.username) && fixed < 40) {
      const { num, username } = await ensureIdentity(u.id, { type: u.type, email: u.email });
      u.num = num;
      u.username = username || u.username;
      fixed++;
    }
  }

  return {
    guests: Number(head[1]) || 0,
    emails: Number(head[2]) || 0,
    list: shaped.slice(0, activeIds.length),
    trash: shaped.slice(activeIds.length),
  };
}

async function readUser(uid) {
  const result = await pipeline([["HGETALL", `user:${uid}`]]);
  const h = toObject(result?.[0]);
  return h.type ? shapeUser(uid, h) : null;
}

// ---------------------------------------------------------------------------
// Sign-in sessions
// ---------------------------------------------------------------------------

export async function addSession(uid, token, seconds) {
  await pipeline([
    ["SET", `session:${token}`, uid, "EX", seconds],
    ["SADD", `sessions:${uid}`, token],
    ["EXPIRE", `sessions:${uid}`, seconds],
  ]);
}

/** Signs the user out everywhere. */
export async function revokeSessions(uid) {
  const result = await pipeline([["SMEMBERS", `sessions:${uid}`]]);
  const tokens = Array.isArray(result?.[0]) ? result[0] : [];
  await pipeline([...tokens.map((t) => ["DEL", `session:${t}`]), ["DEL", `sessions:${uid}`]]);
}

// ---------------------------------------------------------------------------
// Admin actions
// ---------------------------------------------------------------------------

const notFound = { ok: false, status: 404, message: "User not found." };

/** Moves a user to the trash: hidden from lists and stats, email account can't sign in. */
export async function trashUser(uid) {
  const user = await readUser(uid);
  if (!user) return notFound;
  if (user.status === "trashed") return { ok: true, user };
  const now = Date.now();
  await pipeline([
    ["HSET", `user:${uid}`, "status", "trashed", "trashedAt", now],
    ["ZREM", "users", uid],
    ["ZREM", `users:${user.type}`, uid],
    ["ZADD", "users:trash", now, uid],
  ]);
  await revokeSessions(uid);
  await logActivity("trash", { uid, label: labelOf(user), detail: user.num ? `#${user.num}` : "" });
  return { ok: true };
}

/** Brings a user back from the trash. */
export async function restoreUser(uid) {
  const user = await readUser(uid);
  if (!user) return notFound;
  const when = user.lastSeen || Date.now();
  await pipeline([
    ["HSET", `user:${uid}`, "status", "active"],
    ["HDEL", `user:${uid}`, "trashedAt"],
    ["ZREM", "users:trash", uid],
    ["ZADD", "users", when, uid],
    ["ZADD", `users:${user.type}`, when, uid],
  ]);
  await logActivity("restore", { uid, label: labelOf(user), detail: user.num ? `#${user.num}` : "" });
  return { ok: true };
}

/** Deletes a user completely (account, sign-ins, stats record). Can't be undone. */
export async function purgeUser(uid, { log = true } = {}) {
  const user = await readUser(uid);
  if (!user) {
    await pipeline([["ZREM", "users:trash", uid]]);
    return notFound;
  }
  await revokeSessions(uid);
  const commands = [
    ["DEL", `user:${uid}`],
    ["ZREM", "users:trash", uid],
    ["ZREM", "users", uid],
    ["ZREM", `users:${user.type}`, uid],
  ];
  if (user.type === "email" && user.email) commands.push(["DEL", `account:${user.email}`]);
  if (user.username) {
    const owner = await pipeline([["GET", `username:${user.username}`]]);
    if (owner?.[0] === uid) commands.push(["DEL", `username:${user.username}`]);
  }
  await pipeline(commands);
  if (log) await logActivity("delete", { uid, label: labelOf(user), detail: user.num ? `#${user.num}` : "" });
  return { ok: true };
}

/** Deletes everyone in the trash. */
export async function emptyTrash() {
  const result = await pipeline([["ZRANGE", "users:trash", 0, 199]]);
  const ids = Array.isArray(result?.[0]) ? result[0] : [];
  for (const id of ids) await purgeUser(id, { log: false });
  if (ids.length) await logActivity("empty_trash", { detail: `${ids.length} user${ids.length === 1 ? "" : "s"}` });
  return { ok: true, count: ids.length };
}

/**
 * Sets a new password for an email user (a random one if none is given),
 * signs them out everywhere, and returns it once so the admin can share it.
 */
export async function resetUserPassword(uid, newPassword) {
  const user = await readUser(uid);
  if (!user) return notFound;
  if (user.type !== "email" || !user.email) return { ok: false, status: 400, message: "Guests don't have a password." };
  const password = newPassword ? String(newPassword) : generatePassword();
  if (password.length < 8 || password.length > 200) {
    return { ok: false, status: 400, message: "Password must be at least 8 characters." };
  }
  const { hash, salt } = await hashPassword(password);
  await pipeline([["HSET", `account:${user.email}`, "hash", hash, "salt", salt, "passwordResetAt", Date.now()]]);
  await revokeSessions(uid);
  await logActivity("password_reset", { uid, label: labelOf(user), detail: user.num ? `#${user.num}` : "" });
  return { ok: true, password };
}
