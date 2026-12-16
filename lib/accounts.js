/**
 * Email accounts and sign-in sessions (stored in the same Upstash Redis as
 * the stats). Guests need no account: they're identified by the random
 * device id the app already keeps.
 *
 *   POST /api/auth { action: "signup", username, name?, email, password } → { token, user }
 *   POST /api/auth { action: "login",  login (email or username), password } → { token, user }
 *   POST /api/auth { action: "me" }      (Authorization: Bearer <token>)
 *   POST /api/auth { action: "logout" }  (Authorization: Bearer <token>)
 *
 * Passwords are never stored: only a salted scrypt hash (lib/passwords.js).
 * A session token is a random 256-bit value kept for 90 days.
 */

import crypto from "node:crypto";
import { pipeline, statsEnabled, loginBlocked, noteLoginFailure } from "./stats.js";
import { hashPassword, verifyPassword } from "./passwords.js";
import { ensureIdentity, addSession, logActivity, toObject, USERNAME_RE } from "./users.js";

const SESSION_SECONDS = 90 * 24 * 3600;
const SIGNUPS_PER_HOUR_PER_IP = 10;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const ipHashFor = (ip) => crypto.createHash("sha256").update(`shotcoach-auth:${ip}`).digest("hex").slice(0, 32);
const fail = (status, code, message) => ({ status, json: { error: { code, message } } });
const tokenFrom = (authorization = "") => (authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "");

/** The signed-in user's id for a session token (null if invalid or the account was trashed). */
export async function uidFromToken(token) {
  if (!statsEnabled || !token || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const result = await pipeline([["GET", `session:${token}`]]);
  const uid = result?.[0];
  if (!uid) return null;
  const status = await pipeline([["HGET", `user:${uid}`, "status"]]);
  return status?.[0] === "trashed" ? null : uid;
}

async function publicUser(uid) {
  const result = await pipeline([["HGETALL", `user:${uid}`]]);
  const h = toObject(result?.[0]);
  return { type: "email", email: h.email || "", username: h.username || "", name: h.name || "", num: Number(h.num) || null };
}

async function newSession(uid) {
  const token = crypto.randomBytes(32).toString("base64url");
  await addSession(uid, token, SESSION_SECONDS);
  return token;
}

export async function handleAuth(body, { ip = "unknown", authorization = "" } = {}) {
  if (!statsEnabled) {
    return fail(503, "accounts_unavailable", "Email sign-in isn't available right now. You can continue as a guest.");
  }
  const action = body?.action;

  if (action === "me" || action === "logout") {
    const token = tokenFrom(authorization);
    const uid = await uidFromToken(token);
    if (!uid) return fail(401, "signed_out", "Please sign in again.");
    if (action === "logout") {
      await pipeline([
        ["DEL", `session:${token}`],
        ["SREM", `sessions:${uid}`, token],
      ]);
      return { status: 200, json: { ok: true } };
    }
    return { status: 200, json: { user: await publicUser(uid) } };
  }

  if (action !== "signup" && action !== "login") return fail(400, "bad_request", "Unknown action.");

  const password = String(body?.password || "");
  const ipHash = ipHashFor(ip);
  if (await loginBlocked(`auth:${ipHash}`)) return fail(429, "locked", "Too many tries. Please wait 15 minutes.");

  // ---- Create account ------------------------------------------------------
  if (action === "signup") {
    const email = String(body?.email || "").trim().toLowerCase();
    const username = String(body?.username || "").trim().toLowerCase().replace(/^@/, "");
    const name = String(body?.name || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (!USERNAME_RE.test(username) || username.startsWith("guest")) {
      return fail(400, "bad_username", "Username: 3–20 letters, numbers, _ or . (and not starting with “guest”).");
    }
    if (!EMAIL_RE.test(email) || email.length > 254) return fail(400, "bad_email", "Enter a valid email address.");
    if (password.length < 8 || password.length > 200) return fail(400, "bad_password", "Password must be at least 8 characters.");

    const counter = await pipeline([
      ["INCR", `signups:${ipHash}`],
      ["EXPIRE", `signups:${ipHash}`, 3600],
    ]);
    if (Number(counter?.[0]) > SIGNUPS_PER_HOUR_PER_IP) return fail(429, "too_many_signups", "Too many new accounts. Try again later.");

    const uid = `u_${crypto.randomBytes(9).toString("base64url")}`;
    const accountKey = `account:${email}`;
    const claimedEmail = await pipeline([["HSETNX", accountKey, "uid", uid]]);
    if (claimedEmail == null) return fail(502, "server_error", "Couldn't create the account. Try again.");
    if (Number(claimedEmail[0]) !== 1) return fail(409, "email_taken", "This email already has an account. Sign in instead.");

    const claimedName = await pipeline([["SET", `username:${username}`, uid, "NX"]]);
    if (claimedName?.[0] !== "OK") {
      await pipeline([["DEL", accountKey]]); // undo the email claim
      return fail(409, "username_taken", "This username is taken. Try another one.");
    }

    const { hash, salt } = await hashPassword(password);
    const now = Date.now();
    await pipeline([
      ["HSET", accountKey, "hash", hash, "salt", salt, "createdAt", now],
      [
        "HSET",
        `user:${uid}`,
        "type", "email",
        "email", email,
        "username", username,
        "name", name,
        "status", "active",
        "createdAt", now,
        "firstSeen", now,
        "lastSeen", now,
      ],
      ["ZADD", "users", now, uid],
      ["ZADD", "users:email", now, uid],
    ]);
    const { num } = await ensureIdentity(uid, { type: "email", email });
    await logActivity("signup", { uid, label: `@${username}`, detail: `#${num} · ${email}` });
    const token = await newSession(uid);
    return { status: 200, json: { token, user: { type: "email", email, username, name, num } } };
  }

  // ---- Sign in (email or username) ------------------------------------------
  const login = String(body?.login ?? body?.email ?? "").trim().toLowerCase().replace(/^@/, "");
  if (!login || !password) return fail(400, "bad_request", "Enter your email or username and your password.");

  let email = login;
  if (!login.includes("@")) {
    const owner = await pipeline([["GET", `username:${login}`]]);
    const uid = owner?.[0];
    if (uid) {
      const found = await pipeline([["HGET", `user:${uid}`, "email"]]);
      email = found?.[0] || "";
    } else {
      email = "";
    }
  }

  const result = email ? await pipeline([["HGETALL", `account:${email}`]]) : null;
  const account = toObject(result?.[0]);
  const ok = await verifyPassword(password, account);
  if (!ok || !account.uid) {
    await noteLoginFailure(`auth:${ipHash}`);
    return fail(401, "wrong_login", "Wrong email/username or password.");
  }

  const status = await pipeline([["HGET", `user:${account.uid}`, "status"]]);
  if (status?.[0] === "trashed") return fail(403, "account_disabled", "This account has been disabled.");

  const user = await publicUser(account.uid);
  await logActivity("login", { uid: account.uid, label: user.username ? `@${user.username}` : email });
  const token = await newSession(account.uid);
  return { status: 200, json: { token, user } };
}
