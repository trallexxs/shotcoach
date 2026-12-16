/**
 * POST /api/event — small app events from the phone/browser, for the admin
 * page. No video, photo or camera data is ever sent.
 *
 *   { type: "visit" }                       someone entered the website
 *   { type: "heartbeat", seconds }          time spent on the website
 *   { type: "session_start", sessionId }    the camera screen was opened
 *   { type: "clip_saved", durationMs, auto } a video was recorded
 *
 * Who it is: signed-in email users send "Authorization: Bearer <token>";
 * everyone else is a guest, identified by the random device id the app keeps.
 */

import { recordEvent, cleanId, pipeline } from "./stats.js";
import { recordVisit, recordTime, recordUserClip } from "./users.js";
import { uidFromToken } from "./accounts.js";

const TYPES = new Set(["visit", "heartbeat", "session_start", "clip_saved"]);
const PER_MINUTE = 120;
const hits = new Map(); // ip -> timestamps

/** { uid, type, email } for whoever sent the event, or null. */
async function whoIsIt(body, authorization) {
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (token) {
    const uid = await uidFromToken(token);
    if (uid) {
      const result = await pipeline([["HGET", `user:${uid}`, "email"]]);
      return { uid, type: "email", email: result?.[0] || "" };
    }
  }
  const deviceId = cleanId(body.deviceId);
  return deviceId ? { uid: `g_${deviceId}`, type: "guest", email: "" } : null;
}

export async function handleEvent(body, { ip = "unknown", authorization = "" } = {}) {
  if (!body || typeof body !== "object" || !TYPES.has(body.type)) {
    return { status: 400, json: { error: { code: "bad_request", message: "Unknown event." } } };
  }

  // Best-effort per-IP limit so nobody can inflate the numbers.
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => t > now - 60_000);
  if (recent.length >= PER_MINUTE) return { status: 429, json: { error: { code: "rate_limited" } } };
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();

  if (body.type === "visit" || body.type === "heartbeat") {
    const who = await whoIsIt(body, authorization);
    if (who) {
      if (body.type === "visit") await recordVisit(who);
      else await recordTime({ ...who, seconds: body.seconds });
    }
    return { status: 204, json: null };
  }

  const durationMs = Number(body.durationMs);
  await recordEvent({
    type: body.type,
    deviceId: cleanId(body.deviceId),
    sessionId: cleanId(body.sessionId),
    durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.min(3_600_000, durationMs)) : undefined,
    auto: body.auto === true,
  });
  if (body.type === "clip_saved") {
    const who = await whoIsIt(body, authorization);
    if (who) await recordUserClip(who.uid);
  }
  return { status: 204, json: null };
}
