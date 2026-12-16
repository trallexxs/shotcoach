/**
 * Admin API (shared by api/admin.js on Vercel and server.js locally).
 * All calls are POST /api/admin with { action, ... }.
 *
 *   login { email, password }        → { token, email }   (no token needed)
 *   overview                         → stats, users, trash, activity, settings
 *   trash | restore | purge { uid }  → move to trash / bring back / delete forever
 *   emptyTrash                       → delete everyone in the trash
 *   resetPassword { uid, password? } → { password } (shown once to the admin)
 *   setLimit { dailyLimit }          → saves the free-limit number for the gauge
 *
 * Who can sign in: the ADMIN_PASSWORD from Vercel, together with the admin
 * email. The admin email is ADMIN_EMAIL if set; otherwise the email used at
 * the very first successful admin sign-in is saved and only that one works.
 * Sessions are signed tokens valid for 12 hours. 10 wrong tries from one
 * connection lock sign-in for 15 minutes.
 */

import crypto from "node:crypto";
import {
  readStats,
  setDailyLimit,
  loginBlocked,
  noteLoginFailure,
  statsEnabled,
  getSetting,
  claimSetting,
  TIMEZONE,
} from "./stats.js";
import { readUsers, readActivity, trashUser, restoreUser, purgeUser, emptyTrash, resetUserPassword, logActivity } from "./users.js";
import { AI_LABEL } from "./director.js";

const SESSION_MS = 12 * 3600 * 1000;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const fail = (status, code, message) => ({ status, json: { error: { code, message } } });
const sha256 = (text) => crypto.createHash("sha256").update(String(text)).digest();
const equalText = (a, b) => crypto.timingSafeEqual(sha256(a), sha256(b));

/** { email, source } — who the admin is ("env", "claimed" or none yet). */
async function adminEmail() {
  const fromEnv = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (fromEnv) return { email: fromEnv, source: "env" };
  const claimed = statsEnabled ? await getSetting("adminEmail") : null;
  return claimed ? { email: String(claimed).toLowerCase(), source: "claimed" } : { email: "", source: "none" };
}

function sign(exp, email) {
  return crypto
    .createHmac("sha256", `${process.env.ADMIN_PASSWORD}|${email}`)
    .update(`shotcoach-admin:${exp}`)
    .digest("base64url");
}

function makeToken(email) {
  const exp = Date.now() + SESSION_MS;
  return `${exp}.${Buffer.from(email).toString("base64url")}.${sign(exp, email)}`;
}

async function verifyToken(token) {
  const [expText, emailB64, signature] = String(token || "").split(".");
  const exp = Number(expText);
  if (!exp || exp < Date.now() || !emailB64 || !signature) return null;
  const email = Buffer.from(emailB64, "base64url").toString();
  const admin = await adminEmail();
  if (admin.email && admin.email !== email) return null; // admin email changed
  return equalText(signature, sign(exp, email)) ? email : null;
}

export async function handleAdmin({ authorization = "", body = null, ip = "unknown" }) {
  if (!process.env.ADMIN_PASSWORD) {
    return fail(503, "admin_not_configured", "Set ADMIN_PASSWORD in Vercel → Settings → Environment Variables, then redeploy.");
  }
  const action = body?.action;
  const ipHash = crypto.createHash("sha256").update(`shotcoach-admin:${ip}`).digest("hex").slice(0, 32);

  // ---- Sign in ---------------------------------------------------------------
  if (action === "login") {
    if (await loginBlocked(ipHash)) return fail(429, "locked", "Too many wrong tries. Try again in 15 minutes.");
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    if (!EMAIL_RE.test(email)) return fail(400, "bad_email", "Enter your admin email.");

    const admin = await adminEmail();
    const passwordOk = equalText(password, process.env.ADMIN_PASSWORD);
    const emailOk = !admin.email || equalText(email, admin.email);
    if (!passwordOk || !emailOk) {
      await noteLoginFailure(ipHash);
      return fail(401, "wrong_login", "Wrong email or password.");
    }
    let finalEmail = email;
    if (!admin.email && statsEnabled) {
      // First admin sign-in: this email becomes the only admin email.
      finalEmail = String((await claimSetting("adminEmail", email)) || email).toLowerCase();
      if (finalEmail !== email) return fail(401, "wrong_login", "Wrong email or password.");
    }
    await logActivity("admin_login", { label: finalEmail });
    return { status: 200, json: { token: makeToken(finalEmail), email: finalEmail } };
  }

  // ---- Everything else needs a valid admin session ------------------------------
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const email = await verifyToken(token);
  if (!email) return fail(401, "signed_out", "Please sign in.");

  const uid = typeof body?.uid === "string" ? body.uid.slice(0, 120) : "";
  const result = (r) => (r.ok ? { status: 200, json: r } : fail(r.status || 400, "failed", r.message || "Failed."));

  switch (action) {
    case "overview": {
      const [stats, users, activity, admin] = await Promise.all([
        readStats({ days: 30 }),
        readUsers({ limit: 500 }),
        statsEnabled ? readActivity(150) : [],
        adminEmail(),
      ]);
      return {
        status: 200,
        json: {
          ai: AI_LABEL,
          ...stats,
          timezone: TIMEZONE,
          users,
          activity,
          admin: { email, emailSource: admin.source },
          serverTime: Date.now(),
        },
      };
    }
    case "trash":
      return result(await trashUser(uid));
    case "restore":
      return result(await restoreUser(uid));
    case "purge":
      return result(await purgeUser(uid));
    case "emptyTrash":
      return result(await emptyTrash());
    case "resetPassword":
      return result(await resetUserPassword(uid, body?.password ? String(body.password) : ""));
    case "setLimit": {
      if (!statsEnabled) return fail(409, "no_database", "Connect the stats database first.");
      const saved = await setDailyLimit(body?.dailyLimit);
      return saved == null ? fail(502, "save_failed", "Couldn't save the setting.") : { status: 200, json: { dailyLimit: saved } };
    }
    default:
      return fail(400, "bad_request", "Unknown action.");
  }
}
